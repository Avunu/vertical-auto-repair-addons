/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * The outbox: what the technician did, kept on the device until the server
 * has it. Messages, photos, timers and the time clock all go through it,
 * online or not, so there is one path and it is always in use.
 *
 * - An action is stored before it is sent, with when it happened. They go one
 *   at a time, in the order they were done: a pause can't overtake its start.
 * - No answer (no network, the server restarting) keeps it, to try again. An
 *   answer that says no (a rule, a deleted job) can't be cured by trying
 *   again: it stays, marked refused with the reason, for the technician to
 *   retry or discard. Nothing they did disappears by itself.
 * - Each carries a key the server remembers, so one that landed although its
 *   answer was lost isn't done twice.
 * - Each belongs to who did it: on a shared tablet it waits until they are
 *   signed in again.
 */
import {RpcError} from "../api/client";
import type {Facade, FacadeParams, FacadeResult} from "./odoo";

export type SavedMethod = Extract<
  Facade,
  | "add_note"
  | "add_photo"
  | "clock_toggle"
  | "post_message"
  | "timer_pause"
  | "timer_start"
  | "timer_stop"
>;

/** What the timer tray shows of a service, so it can before the server does. */
export interface TimerSubject {
  job_name: string;
  job_label: string;
  service_name: string;
  logged_hours: number;
  estimated_hours: number;
}

interface Saved<F extends SavedMethod> {
  key: string;
  uid: number;
  /** Their order, across reloads. */
  seq: number;
  /** When it happened, epoch milliseconds. */
  at: number;
  method: F;
  params: FacadeParams<F>;
  /** What it is, for the technician: "Message on Ford/F-150". */
  label: string;
  timer?: TimerSubject;
  /** `landed`: the server has it, and the screens don't show that yet. */
  state: "waiting" | "refused" | "landed";
  /** It outlasted its first attempt. */
  late: boolean;
  /** Why it was refused. */
  reason?: string;
  /** Times the server failed on it (not: couldn't be reached). */
  failures: number;
}

/** One type per method, so `method` tells what `params` are. */
export type SavedAction = {[F in SavedMethod]: Saved<F>}[SavedMethod];

export type NewAction<F extends SavedMethod> = Pick<
  Saved<F>,
  "method" | "params" | "label" | "timer"
>;

export type Performed =
  | {status: "done"; result: unknown}
  | {status: "repeated" | "other_user"};

/** What a technician's tap came to, as far as the screen can wait for it. */
export type Outcome<F extends SavedMethod> =
  | {sent: true; result: FacadeResult<F> | null}
  | {sent: false};

export interface OutboxStorage {
  all(): Promise<SavedAction[]>;
  put(action: SavedAction): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface OutboxOptions {
  storage: OutboxStorage;
  send(action: SavedAction, secondsAgo: number): Promise<Performed>;
  /** Put an action's result in the cache. */
  onLanded?(action: SavedAction, result: unknown): void;
  /** Read what is on screen again, once everything has been sent. */
  refresh?(): Promise<unknown>;
  /** Somebody else is signed in than the app thought. */
  onOtherUser?(): void;
  describe?(error: unknown): string;
  /** One sender at a time across the app's tabs. */
  exclusively?<T>(run: () => Promise<T>): Promise<T>;
  now?(): number;
  /** Between attempts while the server doesn't answer. */
  retryMs?: number;
  /** How long a tap waits for the server before the technician moves on. */
  patienceMs?: number;
}

/** After this many failures of the server's own on one action, it is set
 * aside, so that it doesn't hold up the ones behind it. */
const MAX_FAILURES = 5;

type Verdict = "unreachable" | "failed" | "refused";

/** What a failed attempt means for the action. */
export function verdict(error: unknown): Verdict {
  if (!(error instanceof RpcError)) {
    return "failed";
  }
  switch (error.kind) {
    case "network":
    // The app is on its way to the sign-in page; it is sent after.
    case "session":
      return "unreachable";
    case "user":
    case "access":
      return "refused";
    case "missing":
    case "server":
      if (error.exceptionName) {
        return error.kind === "missing" ? "refused" : "failed";
      }
      // No exception, so not from Odoo's facade: what stands before it.
      return [404, 408, 425, 429, 500].includes(error.status ?? 500)
        ? "unreachable"
        : "refused";
    default:
      return "failed";
  }
}

interface Waiter {
  resolve(outcome: {sent: true; result: unknown} | {sent: false}): void;
  reject(error: unknown): void;
}

export class Outbox {
  #actions: readonly SavedAction[] = [];
  #uid: number | null = null;
  #sending: Promise<void> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #stored = new Set<string>();
  readonly #unstorable = new Set<string>();
  readonly #waiters = new Map<string, Waiter>();
  readonly #listeners = new Set<() => void>();

  constructor(private readonly options: OutboxOptions) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The signed-in technician's actions, oldest first; the same array until
   * something changes. */
  readonly snapshot = (): readonly SavedAction[] => this.#actions;

  /** Who is signed in: only their actions show, and only those are sent. */
  async setUser(uid: number): Promise<void> {
    if (uid !== this.#uid) {
      this.#uid = uid;
      this.#set(this.#actions.filter((action) => action.uid === uid));
    }
    await this.flush();
  }

  /** Do something: store it, send it, and say what came of it - or that it
   * is saved for later, once the server clearly isn't answering. Rejects if
   * the server refuses it while the technician is still waiting; then it is
   * theirs to correct on the spot, and isn't kept. */
  async perform<F extends SavedMethod>(action: NewAction<F>): Promise<Outcome<F>> {
    if (this.#uid === null) {
      throw new Error("Nobody is signed in");
    }
    const saved = {
      ...action,
      key: crypto.randomUUID(),
      uid: this.#uid,
      seq: Math.max(0, ...this.#actions.map((other) => other.seq)) + 1,
      at: this.#now(),
      state: "waiting",
      late: false,
      failures: 0,
    } as unknown as SavedAction;
    const outcome = new Promise<{sent: true; result: unknown} | {sent: false}>(
      (resolve, reject) => {
        this.#waiters.set(saved.key, {resolve, reject});
      }
    );
    this.#set([...this.#actions, saved]);
    try {
      await this.options.storage.put(saved);
      this.#stored.add(saved.key);
    } catch (error) {
      // No room, or no storage (a private window). Still worth sending; it
      // just can't wait.
      this.#unstorable.add(saved.key);
      console.warn("Couldn't store an action", error);
    }
    const patience = setTimeout(() => {
      if (this.#stored.has(saved.key)) {
        void this.#keepForLater(saved.key);
      }
    }, this.options.patienceMs ?? 5_000);
    void this.flush();
    try {
      return (await outcome) as Outcome<F>;
    } finally {
      clearTimeout(patience);
      this.#unstorable.delete(saved.key);
    }
  }

  /** Send what is waiting. Safe to call at any time, as often as you like. */
  async flush(): Promise<void> {
    if (this.#sending) {
      return this.#sending;
    }
    clearTimeout(this.#timer);
    this.#sending = this.#run();
    let answered = true;
    try {
      await this.#sending;
    } catch (error) {
      answered = false;
      console.warn("Couldn't send what was saved", error);
    } finally {
      this.#sending = null;
    }
    if (!this.#next()) {
      return undefined;
    }
    if (answered && !this.#held) {
      // Added while the last one was finishing.
      return this.flush();
    }
    await this.#stopWaiting();
    this.#timer = setTimeout(() => void this.flush(), this.options.retryMs ?? 15_000);
    return undefined;
  }

  /** Try a refused action again, as of when it was done. */
  async retry(key: string): Promise<void> {
    await this.#update(key, {state: "waiting", failures: 0});
    await this.flush();
  }

  /** The technician gives up on a refused action. */
  async discard(key: string): Promise<void> {
    await this.#drop(key);
  }

  /** The last run stopped at an action it couldn't deliver. */
  #held = false;

  async #run(): Promise<void> {
    const exclusively = this.options.exclusively ?? ((run) => run());
    this.#held = false;
    await exclusively(async () => {
      await this.#load();
      let landed = false;
      for (;;) {
        const action = this.#next();
        if (!action) {
          break;
        }
        // Strictly one after the other, in order.
        // oxlint-disable-next-line no-await-in-loop
        const went = await this.#deliver(action);
        if (!went) {
          this.#held = true;
          break;
        }
        landed = true;
      }
      if (landed) {
        await this.options.refresh?.();
      }
      this.#set(this.#actions.filter((action) => action.state !== "landed"));
    });
  }

  /** `false` if it, and so everything behind it, has to wait. */
  async #deliver(action: SavedAction): Promise<boolean> {
    let performed: Performed;
    try {
      const secondsAgo = Math.max(0, Math.floor((this.#now() - action.at) / 1000));
      performed = await this.options.send(action, secondsAgo);
    } catch (error) {
      return this.#failed(action, error);
    }
    if (performed.status === "other_user") {
      await this.#keepForLater(action.key);
      this.options.onOtherUser?.();
      return false;
    }
    const result = performed.status === "done" ? performed.result : null;
    if (result !== null) {
      this.options.onLanded?.(action, result);
    }
    await this.#forget(action.key);
    this.#replace(action.key, {state: "landed"});
    this.#answer(action.key)?.resolve({sent: true, result});
    return true;
  }

  async #failed(action: SavedAction, error: unknown): Promise<boolean> {
    const {key} = action;
    const why = verdict(error);
    if (why === "unreachable" && this.#stored.has(key)) {
      await this.#keepForLater(key);
      return false;
    }
    const waiter = this.#answer(key);
    if (waiter) {
      // They are looking at the screen: tell them, and let them try again.
      await this.#drop(key);
      waiter.reject(error);
      return why !== "unreachable";
    }
    const failures = action.failures + 1;
    if (why === "refused" || failures >= MAX_FAILURES) {
      await this.#update(key, {
        state: "refused",
        failures,
        reason: this.options.describe?.(error) ?? String(error),
      });
      return true;
    }
    await this.#update(key, {failures});
    return false;
  }

  /** Stop waiting for the server: it goes when it goes. */
  async #keepForLater(key: string): Promise<void> {
    const waiter = this.#answer(key);
    await this.#update(key, {late: true});
    waiter?.resolve({sent: false});
  }

  /** The server isn't answering: nobody behind the one that found out needs
   * to wait for the same. */
  async #stopWaiting(): Promise<void> {
    for (const key of this.#waiters.keys()) {
      if (this.#stored.has(key)) {
        // oxlint-disable-next-line no-await-in-loop
        await this.#keepForLater(key);
      } else if (this.#unstorable.has(key)) {
        const waiter = this.#answer(key);
        // oxlint-disable-next-line no-await-in-loop
        await this.#drop(key);
        waiter?.reject(new RpcError("The server isn't answering", "network"));
      }
    }
  }

  #answer(key: string): Waiter | undefined {
    const waiter = this.#waiters.get(key);
    this.#waiters.delete(key);
    return waiter;
  }

  #next(): SavedAction | undefined {
    return this.#actions.find(
      (action) => action.state === "waiting" && action.uid === this.#uid
    );
  }

  /** What is stored, which another tab may have added to or sent, and what
   * this one couldn't store. */
  async #load(): Promise<void> {
    let stored: SavedAction[];
    try {
      stored = await this.options.storage.all();
    } catch {
      return;
    }
    const mine = stored.filter((action) => action.uid === this.#uid);
    const known = new Set(mine.map((action) => action.key));
    // Known to be stored once, and gone: another tab sent it.
    const kept = this.#actions.filter(
      (action) => !known.has(action.key) && !this.#stored.has(action.key)
    );
    for (const action of this.#actions) {
      if (!known.has(action.key) && this.#stored.has(action.key)) {
        this.#answer(action.key)?.resolve({sent: true, result: null});
      }
    }
    for (const key of known) {
      this.#stored.add(key);
    }
    this.#set([...mine, ...kept].toSorted((a, b) => a.seq - b.seq || a.at - b.at));
  }

  async #update(key: string, change: Partial<SavedAction>): Promise<void> {
    const action = this.#replace(key, change);
    if (action && this.#stored.has(key)) {
      await this.options.storage.put(action);
    }
  }

  #replace(key: string, change: Partial<SavedAction>): SavedAction | undefined {
    this.#set(
      this.#actions.map((action) =>
        action.key === key ? ({...action, ...change} as SavedAction) : action
      )
    );
    return this.#actions.find((action) => action.key === key);
  }

  async #forget(key: string): Promise<void> {
    if (this.#stored.has(key)) {
      await this.options.storage.remove(key);
      this.#stored.delete(key);
    }
  }

  async #drop(key: string): Promise<void> {
    await this.#forget(key);
    this.#set(this.#actions.filter((action) => action.key !== key));
  }

  #set(actions: readonly SavedAction[]): void {
    this.#actions = actions;
    for (const listener of this.#listeners) {
      listener();
    }
  }

  #now(): number {
    return this.options.now?.() ?? Date.now();
  }
}
