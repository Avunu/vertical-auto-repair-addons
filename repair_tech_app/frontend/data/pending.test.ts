/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 */
import {describe, expect, it} from "vitest";
import type {IsoDateTime, JobDetail, JobSummary, Shift} from "../api/api";
import type {SavedAction, SavedMethod} from "./outbox";
import {
  pendingMessages,
  withPendingJob,
  withPendingJobs,
  withPendingShift,
} from "./pending";

const NINE = Date.UTC(2026, 0, 5, 9);
const hour = (n: number): number => NINE + n * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString() as IsoDateTime;

const TIMER = {
  job_name: "RO/1",
  job_label: "Ford",
  service_name: "Brakes",
  logged_hours: 0,
  estimated_hours: 2,
};

function action(
  method: SavedMethod,
  at: number,
  params: object,
  extra: Partial<SavedAction> = {}
): SavedAction {
  return {
    key: `${method}-${at}`,
    uid: 7,
    seq: at,
    at,
    method,
    params,
    label: method,
    timer: TIMER,
    state: "waiting",
    late: true,
    failures: 0,
    ...extra,
  } as SavedAction;
}
const start = (service_id: number, at: number, extra?: Partial<SavedAction>) =>
  action("timer_start", at, {repair_id: 1, service_id}, extra);
const pause = (service_id: number, at: number) =>
  action("timer_pause", at, {repair_id: 1, service_id});
const stop = (service_id: number, at: number) =>
  action("timer_stop", at, {repair_id: 1, service_id});
const clock = (clock_in: boolean, at: number) => action("clock_toggle", at, {clock_in});

const SHIFT: Shift = {
  clocked_in: false,
  since: null,
  hours_today: 0,
  running: null,
  timers: [],
};

describe("withPendingShift", () => {
  it("leaves the server's answer alone when nothing is pending", () => {
    expect(withPendingShift(SHIFT, [])).toBe(SHIFT);
  });

  it("runs a timer from when it was started, and clocks in", () => {
    const shift = withPendingShift(SHIFT, [start(10, NINE)]);
    expect(shift.clocked_in).toBe(true);
    expect(shift.running).toMatchObject({service_id: 10, started_at: iso(NINE)});
    expect(shift.timers).toMatchObject([
      {service_id: 10, running: true, service_name: "Brakes"},
    ]);
  });

  it("switches, pauses, resumes and stops", () => {
    const switched = [start(10, hour(0)), start(11, hour(1))];
    expect(withPendingShift(SHIFT, switched).timers).toMatchObject([
      {service_id: 11, running: true, started_at: iso(hour(1))},
      {service_id: 10, running: false, logged_hours: 1},
    ]);
    const back = [...switched, pause(11, hour(1.5)), start(10, hour(2))];
    expect(withPendingShift(SHIFT, back).timers).toMatchObject([
      {service_id: 10, running: true, started_at: iso(hour(2)), logged_hours: 1},
      {service_id: 11, running: false, logged_hours: 0.5},
    ]);
    const done = withPendingShift(SHIFT, [...back, stop(10, hour(3))]);
    expect(done.running).toBeNull();
    expect(done.timers).toMatchObject([{service_id: 11}]);
  });

  it("pauses the timer on clocking out", () => {
    const shift = withPendingShift(SHIFT, [start(10, hour(0)), clock(false, hour(2))]);
    expect(shift).toMatchObject({
      clocked_in: false,
      running: null,
      timers: [{running: false, logged_hours: 2}],
    });
  });

  it("changes nothing the server already knows", () => {
    const known = withPendingShift(SHIFT, [start(10, NINE)]);
    expect(withPendingShift(known, [start(10, NINE)])).toEqual(known);
  });

  it("doesn't count a refused start", () => {
    expect(withPendingShift(SHIFT, [start(10, NINE, {state: "refused"})])).toBe(SHIFT);
  });
});

const service = (id: number) => ({
  id,
  my_hours: 1,
  actual_hours: 3,
  timer: {running: false, started_at: null, paused: false},
});

describe("a job", () => {
  const job = {
    id: 1,
    timer_running: false,
    services: [service(10), service(11)],
  } as unknown as JobDetail;

  it("shows its services' timers", () => {
    const next = withPendingJob(job, [start(10, hour(0)), start(11, hour(1))]);
    expect(next.timer_running).toBe(true);
    expect(next.services).toMatchObject([
      {my_hours: 2, actual_hours: 4, timer: {running: false, paused: true}},
      {my_hours: 1, timer: {running: true, started_at: iso(hour(1))}},
    ]);
    const done = withPendingJob(next, [stop(11, hour(2))]);
    expect(done.timer_running).toBe(false);
    expect(done.services[1]).toMatchObject({my_hours: 2, timer: {paused: false}});
  });

  it("pauses its timer when one starts on another job", () => {
    const running = withPendingJob(job, [start(10, hour(0))]);
    const next = withPendingJob(running, [
      action("timer_start", hour(1), {repair_id: 2, service_id: 99}),
    ]);
    expect(next.timer_running).toBe(false);
  });

  it("is marked in My Jobs", () => {
    const jobs = [
      {id: 1, timer_running: false},
      {id: 2, timer_running: true},
    ] as JobSummary[];
    expect(withPendingJobs(jobs, [])).toBe(jobs);
    expect(
      withPendingJobs(jobs, [start(10, NINE)]).map((j) => j.timer_running)
    ).toEqual([true, false]);
    expect(
      withPendingJobs(jobs, [clock(false, NINE)]).some((j) => j.timer_running)
    ).toBe(false);
  });

  it("lists the messages the office doesn't have", () => {
    const actions = [
      action("post_message", NINE, {repair_id: 1, body: "Scored", photos: ["abc"]}),
      action("add_note", NINE, {repair_id: 1, note: "Note"}, {state: "refused"}),
      action("post_message", NINE, {repair_id: 2, body: "Other job"}),
      action("post_message", NINE, {repair_id: 1, body: "Sent"}, {state: "landed"}),
    ];
    expect(pendingMessages(1, actions)).toMatchObject([
      {body: "Scored", photos: ["data:image/jpeg;base64,abc"], refused: false},
      {body: "Note", photos: [], refused: true},
    ]);
  });
});
