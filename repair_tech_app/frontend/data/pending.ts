/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * What the server last said, with what the technician has done since on top:
 * the outbox's actions applied to the cached answers, so a timer started
 * while the server is down runs on screen from the moment it was started.
 *
 * The cache itself stays what the server said. Applying an action to an
 * answer that already includes it changes nothing, so it doesn't matter
 * which of the two arrives first.
 */
import type {
  InspectionLineDetail,
  JobDetail,
  JobSummary,
  Photo,
  Shift,
  TrayTimer,
} from "../api/api";
import {epochMs, isoDateTime} from "../lib/time";
import type {SavedAction} from "./outbox";

type Actions = readonly SavedAction[];

/** Refused ones didn't happen, as far as the timers go. */
const counts = (action: SavedAction): boolean => action.state !== "refused";

function hoursSince(startedAt: string | null, at: number): number {
  if (startedAt === null) {
    return 0;
  }
  return (
    Math.max(0, at - epochMs(startedAt as NonNullable<TrayTimer["started_at"]>)) /
    3_600_000
  );
}

function paused(timer: TrayTimer, at: number): TrayTimer {
  return timer.running
    ? {
        ...timer,
        running: false,
        started_at: null,
        logged_hours: timer.logged_hours + hoursSince(timer.started_at, at),
      }
    : timer;
}

/** The time clock and the timer tray. */
export function withPendingShift(shift: Shift, actions: Actions): Shift {
  let {clocked_in: clockedIn, timers} = shift;
  let changed = false;
  for (const action of actions) {
    if (!counts(action)) {
      continue;
    }
    if (action.method === "clock_toggle") {
      changed = true;
      clockedIn = action.params.clock_in ?? !clockedIn;
      if (!clockedIn) {
        timers = timers.map((timer) => paused(timer, action.at));
      }
      continue;
    }
    if (
      action.method !== "timer_start" &&
      action.method !== "timer_pause" &&
      action.method !== "timer_stop"
    ) {
      continue;
    }
    changed = true;
    const {repair_id, service_id} = action.params;
    const known = timers.find((timer) => timer.service_id === service_id);
    const others = timers.filter((timer) => timer.service_id !== service_id);
    if (action.method === "timer_stop") {
      timers = others;
      continue;
    }
    const timer: TrayTimer | undefined =
      known ??
      (action.timer && {
        ...action.timer,
        repair_id,
        service_id,
        running: false,
        started_at: null,
      });
    if (!timer) {
      continue;
    }
    if (action.method === "timer_pause") {
      timers = known
        ? timers.map((other) => (other === known ? paused(other, action.at) : other))
        : [...timers, timer];
      continue;
    }
    // Starting one pauses the rest, and clocks in.
    clockedIn = true;
    timers = [
      timer.running
        ? timer
        : {...timer, running: true, started_at: isoDateTime(new Date(action.at))},
      ...others.map((other) => paused(other, action.at)),
    ];
  }
  if (!changed) {
    return shift;
  }
  const running = timers.find((timer) => timer.running);
  return {
    ...shift,
    clocked_in: clockedIn,
    timers,
    running: running?.started_at
      ? {
          repair_id: running.repair_id,
          service_id: running.service_id,
          job_label: running.job_label,
          service_name: running.service_name,
          started_at: running.started_at,
        }
      : null,
  };
}

/** A job's services with their timers. */
export function withPendingJob(job: JobDetail, actions: Actions): JobDetail {
  let {services} = job;
  const pause = (at: number, keep: (id: number) => boolean): void => {
    services = services.map((service) => {
      if (!service.timer.running || keep(service.id)) {
        return service;
      }
      const hours = hoursSince(service.timer.started_at, at);
      return {
        ...service,
        my_hours: service.my_hours + hours,
        actual_hours: service.actual_hours + hours,
        timer: {running: false, started_at: null, paused: true},
      };
    });
  };
  for (const action of actions) {
    if (!counts(action)) {
      continue;
    }
    if (action.method === "clock_toggle") {
      if (action.params.clock_in === false) {
        pause(action.at, () => false);
      }
    } else if (action.method === "timer_start") {
      const {service_id} = action.params;
      pause(action.at, (id) => id === service_id);
      services = services.map((service) =>
        service.id === service_id && !service.timer.running
          ? {
              ...service,
              timer: {
                running: true,
                started_at: isoDateTime(new Date(action.at)),
                paused: false,
              },
            }
          : service
      );
    } else if (action.method === "timer_pause" || action.method === "timer_stop") {
      const {service_id} = action.params;
      const stays = action.method === "timer_pause";
      pause(action.at, (id) => id !== service_id);
      services = services.map((service) =>
        service.id === service_id
          ? {...service, timer: {...service.timer, paused: stays}}
          : service
      );
    }
  }
  if (services === job.services) {
    return job;
  }
  return {
    ...job,
    services,
    timer_running: services.some((service) => service.timer.running),
  };
}

/** Which of My Jobs has the running timer. */
export function withPendingJobs(jobs: JobSummary[], actions: Actions): JobSummary[] {
  let running = jobs.find((job) => job.timer_running)?.id ?? null;
  const before = running;
  for (const action of actions) {
    if (!counts(action)) {
      continue;
    }
    if (action.method === "timer_start") {
      running = action.params.repair_id;
    } else if (
      (action.method === "timer_pause" || action.method === "timer_stop") &&
      action.params.repair_id === running
    ) {
      running = null;
    } else if (action.method === "clock_toggle" && action.params.clock_in === false) {
      running = null;
    }
  }
  return running === before
    ? jobs
    : jobs.map((job) => ({...job, timer_running: job.id === running}));
}

export interface PendingMessage {
  key: string;
  at: number;
  body: string;
  photos: string[];
  refused: boolean;
}

/** The job's messages the office doesn't have yet. */
export function pendingMessages(jobId: number, actions: Actions): PendingMessage[] {
  return actions.flatMap((action) => {
    if (
      (action.method !== "post_message" && action.method !== "add_note") ||
      action.params.repair_id !== jobId ||
      // The conversation has it: its answer is that conversation, or it is read
      // again at once.
      action.state === "landed"
    ) {
      return [];
    }
    return [
      {
        key: action.key,
        at: action.at,
        body:
          action.method === "add_note"
            ? action.params.note
            : (action.params.body ?? ""),
        photos:
          action.method === "add_note"
            ? []
            : (action.params.photos ?? []).map(photoUrl),
        refused: action.state === "refused",
      },
    ];
  });
}

/** The checklist item's photos that aren't on the server yet. */
export function pendingPhotos(
  detail: InspectionLineDetail,
  actions: Actions
): (Photo & {key: string})[] {
  return actions.flatMap((action, index) =>
    action.method === "add_photo" &&
    action.params.line_id === detail.line.id &&
    action.state !== "landed"
      ? [
          {
            key: action.key,
            id: -1 - index,
            name: action.params.filename ?? "photo.jpg",
            url: photoUrl(action.params.image),
            full_url: photoUrl(action.params.image),
          },
        ]
      : []
  );
}

/** A photo as the camera button gives it, for an <img>. */
export function photoUrl(image: string): string {
  return image.startsWith("data:") ? image : `data:image/jpeg;base64,${image}`;
}
