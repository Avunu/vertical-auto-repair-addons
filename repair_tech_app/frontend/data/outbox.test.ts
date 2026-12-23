/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 */
import {beforeEach, describe, expect, it, vi} from "vitest";
import {RpcError} from "../api/client";
import {
  Outbox,
  verdict,
  type OutboxOptions,
  type Performed,
  type SavedAction,
} from "./outbox";

const down = () => new RpcError("503 Service Unavailable", "network", null, 503);
const refusal = () => new RpcError("No.", "user", "odoo.exceptions.UserError", 200);

const TINA = 7;
const message = (body: string) =>
  ({method: "post_message", params: {repair_id: 1, body}, label: body}) as const;

/** The attempt that failed has wound up: the next flush is a new one. */
const woundUp = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("the outbox", () => {
  let disk: Map<string, SavedAction>;
  let now: number;
  let up: boolean;
  let sent: {body: unknown; key: string; secondsAgo: number}[];
  let send: OutboxOptions["send"];

  const make = (options: Partial<OutboxOptions> = {}): Outbox =>
    new Outbox({
      storage: {
        all: async () => [...disk.values()],
        put: async (action) => void disk.set(action.key, structuredClone(action)),
        remove: async (key) => void disk.delete(key),
      },
      send: (action, secondsAgo) => send(action, secondsAgo),
      now: () => now,
      describe: (error) => (error as Error).message,
      retryMs: 1_000_000,
      ...options,
    });

  beforeEach(() => {
    disk = new Map();
    now = 1_000_000;
    up = true;
    sent = [];
    send = async (action, secondsAgo): Promise<Performed> => {
      if (!up) {
        throw down();
      }
      sent.push({
        body: (action.params as {body?: string}).body,
        key: action.key,
        secondsAgo,
      });
      return {status: "done", result: "thread"};
    };
  });

  it("sends at once while the server answers, and keeps nothing", async () => {
    const onLanded = vi.fn<(action: SavedAction, result: unknown) => void>();
    const outbox = make({onLanded});
    await outbox.setUser(TINA);
    const outcome = await outbox.perform(message("hello"));
    expect(outcome).toEqual({sent: true, result: "thread"});
    expect(onLanded).toHaveBeenCalledOnce();
    await outbox.flush();
    expect(disk.size).toBe(0);
    expect(outbox.snapshot()).toEqual([]);
  });

  it("keeps what it can't send, and sends it in order with its age", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    up = false;
    expect(await outbox.perform(message("first"))).toEqual({sent: false});
    now += 60_000;
    expect(await outbox.perform(message("second"))).toEqual({sent: false});
    expect(outbox.snapshot().map((action) => action.label)).toEqual([
      "first",
      "second",
    ]);
    up = true;
    now += 30_000;
    await woundUp();
    await outbox.flush();
    expect(sent.map(({body, secondsAgo}) => [body, secondsAgo])).toEqual([
      ["first", 90],
      ["second", 30],
    ]);
    expect(disk.size).toBe(0);
  });

  it("doesn't make a second tap wait for the first one's failure", async () => {
    const outbox = make({patienceMs: 60_000});
    await outbox.setUser(TINA);
    up = false;
    const outcomes = await Promise.all([
      outbox.perform(message("first")),
      outbox.perform(message("second")),
    ]);
    expect(outcomes).toEqual([{sent: false}, {sent: false}]);
    expect(disk.size).toBe(2);
  });

  it("still has it after the app was closed", async () => {
    const before = make();
    await before.setUser(TINA);
    up = false;
    await before.perform(message("kept"));
    up = true;
    const after = make();
    await after.setUser(TINA);
    expect(sent.map(({body}) => body)).toEqual(["kept"]);
  });

  it("sends the same key again when the answer was lost", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    const keys: string[] = [];
    send = async (action) => {
      keys.push(action.key);
      if (keys.length === 1) {
        throw down();
      }
      return {status: "repeated"};
    };
    await outbox.perform(message("once"));
    await woundUp();
    await outbox.flush();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(outbox.snapshot()).toEqual([]);
  });

  it("tells a technician who is still there, and keeps nothing", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    send = async () => {
      throw refusal();
    };
    await expect(outbox.perform(message("bad"))).rejects.toThrow("No.");
    expect(disk.size).toBe(0);
    expect(outbox.snapshot()).toEqual([]);
  });

  it("sets aside what is refused later, and goes on with the rest", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    up = false;
    await outbox.perform(message("bad"));
    await outbox.perform(message("good"));
    await woundUp();
    const landed: unknown[] = [];
    send = async (action) => {
      if (action.label === "bad") {
        throw refusal();
      }
      landed.push(action.label);
      return {status: "done", result: null};
    };
    await outbox.flush();
    expect(landed).toEqual(["good"]);
    const [bad, ...others] = outbox.snapshot();
    expect(others).toEqual([]);
    expect(bad).toMatchObject({label: "bad", state: "refused", reason: "No."});
    // It survives a reload, and is only sent again when asked.
    expect(disk.size).toBe(1);
    send = async () => ({status: "done", result: null});
    await outbox.flush();
    expect(outbox.snapshot()).toHaveLength(1);
    await outbox.retry(bad?.key ?? "");
    expect(outbox.snapshot()).toEqual([]);
  });

  it("discards a refused one", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    up = false;
    await outbox.perform(message("bad"));
    await woundUp();
    send = async () => {
      throw refusal();
    };
    await outbox.flush();
    await outbox.discard(outbox.snapshot()[0]?.key ?? "");
    expect(disk.size).toBe(0);
    expect(outbox.snapshot()).toEqual([]);
  });

  it("doesn't let one the server breaks on hold up the others", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    up = false;
    await outbox.perform(message("breaks"));
    await outbox.perform(message("good"));
    await woundUp();
    send = async (action) => {
      if (action.label === "breaks") {
        throw new RpcError("boom", "server", "builtins.KeyError", 200);
      }
      return {status: "done", result: null};
    };
    for (let attempt = 0; attempt < 5; attempt++) {
      // oxlint-disable-next-line no-await-in-loop
      await outbox.flush();
    }
    expect(outbox.snapshot().map(({label, state}) => [label, state])).toEqual([
      ["breaks", "refused"],
    ]);
  });

  it("doesn't make the technician wait on a server that hangs", async () => {
    const outbox = make({patienceMs: 10});
    await outbox.setUser(TINA);
    const answer = Promise.withResolvers<Performed>();
    send = () => answer.promise;
    expect(await outbox.perform(message("slow"))).toEqual({sent: false});
    expect(outbox.snapshot()).toMatchObject([{late: true, state: "waiting"}]);
    answer.resolve({status: "done", result: null});
    await outbox.flush();
    expect(outbox.snapshot()).toEqual([]);
  });

  it("leaves another technician's alone until they are back", async () => {
    const outbox = make();
    await outbox.setUser(TINA);
    up = false;
    await outbox.perform(message("tina's"));
    await woundUp();
    up = true;
    await outbox.setUser(8);
    expect(outbox.snapshot()).toEqual([]);
    expect(sent).toEqual([]);
    expect(disk.size).toBe(1);
    await outbox.setUser(TINA);
    expect(sent.map(({body}) => body)).toEqual(["tina's"]);
  });

  it("keeps it when somebody else turns out to be signed in", async () => {
    const onOtherUser = vi.fn<() => void>();
    const outbox = make({onOtherUser});
    await outbox.setUser(TINA);
    send = async () => ({status: "other_user"});
    expect(await outbox.perform(message("tina's"))).toEqual({sent: false});
    expect(onOtherUser).toHaveBeenCalledOnce();
    expect(disk.size).toBe(1);
  });

  it("says so when it can neither send nor store", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const outbox = make({
      storage: {
        all: async () => [],
        put: () => Promise.reject(new Error("QuotaExceededError")),
        remove: async () => undefined,
      },
    });
    await outbox.setUser(TINA);
    expect(await outbox.perform(message("sent"))).toMatchObject({sent: true});
    up = false;
    await expect(outbox.perform(message("lost"))).rejects.toThrow("503");
    expect(outbox.snapshot()).toEqual([]);
  });

  it("shows it as done until the screens have been read again", async () => {
    const refreshed = Promise.withResolvers<void>();
    const outbox = make({refresh: () => refreshed.promise});
    await outbox.setUser(TINA);
    await outbox.perform(message("hello"));
    expect(outbox.snapshot()).toMatchObject([{state: "landed"}]);
    refreshed.resolve();
    await outbox.flush();
    expect(outbox.snapshot()).toEqual([]);
  });
});

const of = (kind: RpcError["kind"], name: string | null, status: number | null) =>
  verdict(new RpcError("x", kind, name, status));

describe("verdict", () => {
  it("tells no answer from a no", () => {
    expect(of("network", null, null)).toBe("unreachable");
    expect(of("network", null, 502)).toBe("unreachable");
    expect(of("session", "odoo.http.SessionExpiredException", 200)).toBe("unreachable");
    // A proxy without a backend, not a deleted record.
    expect(of("missing", null, 404)).toBe("unreachable");
    expect(of("server", null, 500)).toBe("unreachable");
    expect(of("missing", "odoo.exceptions.MissingError", 200)).toBe("refused");
    expect(of("user", "odoo.exceptions.UserError", 200)).toBe("refused");
    // Too large for the proxy: it won't get smaller.
    expect(of("server", null, 413)).toBe("refused");
    expect(of("server", "psycopg2.OperationalError", 200)).toBe("failed");
  });
});
