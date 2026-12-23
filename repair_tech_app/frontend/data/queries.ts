/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Reads and writes, over TanStack Query.
 *
 * Reads are `facade(method, params)`: a query keyed by the facade and its
 * arguments, typed end to end from the Python signature. The cache persists
 * to IndexedDB, so the app opens offline on what it last knew; reads run
 * offline-first and refetch when the network or the screen comes back.
 *
 * Writes come in two kinds. Messages, photos, timers and the time clock are
 * `useSavedMutation(method)`: they go through the outbox (outbox.ts), which
 * keeps them on the device, with their time, until the server has them. The
 * rest are `useFacadeMutation(method)`: a part's quantity or a grade depends
 * on what the server says about it, so without a server they fail at once
 * and say so. Every write returns the fresh state of what it changed; that
 * goes straight into the cache, and whatever else is on screen refetches.
 */
import {createAsyncStoragePersister} from "@tanstack/query-async-storage-persister";
import {
  MutationCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {createStore, del, get, set, values} from "idb-keyval";
import {useSyncExternalStore} from "react";
import {errorMessage, RpcError} from "../api/client";
import {connection} from "./connection";
import {
  Outbox,
  type NewAction,
  type Outcome,
  type SavedAction,
  type SavedMethod,
} from "./outbox";
import {MODEL, odoo, type Facade, type FacadeParams, type FacadeResult} from "./odoo";

export function facade<F extends Facade>(method: F, params: FacadeParams<F>) {
  return queryOptions({
    queryKey: [MODEL, method, params] as const,
    queryFn: ({signal}): Promise<FacadeResult<F>> =>
      odoo.with({signal}).invoke(MODEL, method, params),
  });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "offlineFirst",
      staleTime: 15_000,
      gcTime: 7 * 24 * 3_600_000,
      // A refused call (a rule, access) won't change by asking again.
      retry: (count, error) =>
        !(error instanceof RpcError && error.isUserFacing) && count < 2,
    },
    mutations: {networkMode: "always", retry: false},
  },
  mutationCache: new MutationCache({
    // The outbox refreshes by itself, once it has sent everything.
    onSettled: (_result, _error, _params, _context, mutation) =>
      mutation.meta?.["saved"] ? undefined : refresh(),
  }),
});

function refresh(): Promise<void> {
  return queryClient.invalidateQueries({queryKey: [MODEL], refetchType: "active"});
}

/** A photo or two over the shop's Wi-Fi. */
const SEND_TIMEOUT_MS = 120_000;

function keep<F extends Facade>(
  method: F,
  params: FacadeParams<F>,
  value: FacadeResult<F>
): void {
  queryClient.setQueryData(facade(method, params).queryKey, value);
}

/** An action's result, where it belongs in the cache. */
function keepResult({method, params}: SavedAction, result: unknown): void {
  switch (method) {
    case "post_message":
      keep(
        "messages",
        {repair_id: params.repair_id},
        result as FacadeResult<typeof method>
      );
      break;
    case "add_photo":
      keep(
        "inspection_line",
        {line_id: params.line_id},
        result as FacadeResult<typeof method>
      );
      break;
    case "timer_start":
      keep(
        "job",
        {repair_id: params.repair_id},
        (result as FacadeResult<typeof method>).job
      );
      break;
    case "add_note":
    case "timer_pause":
    case "timer_stop":
      keep("job", {repair_id: params.repair_id}, result as FacadeResult<typeof method>);
      break;
    case "clock_toggle":
      keep("shift", {}, result as FacadeResult<typeof method>);
  }
}

// Its own store, one entry per action: photos are large, and the query
// cache is rewritten every few seconds and dropped with a new build.
const saved = createStore("repair-tech-outbox", "actions");

export const outbox = new Outbox({
  storage: {
    all: () => values<SavedAction>(saved),
    put: (action) => set(action.key, action, saved),
    remove: (key) => del(key, saved),
  },
  send: async ({key, uid, method, params}, secondsAgo) => {
    const {status, result} = await odoo
      .with({timeout: SEND_TIMEOUT_MS})
      .invoke(MODEL, "perform", {
        key,
        uid,
        method,
        params: {...params},
        seconds_ago: secondsAgo,
      });
    return status === "done" ? {status, result} : {status};
  },
  onLanded: keepResult,
  refresh,
  onOtherUser: () =>
    void queryClient.invalidateQueries({queryKey: facade("session", {}).queryKey}),
  describe: errorMessage,
  exclusively: (run) =>
    "locks" in navigator ? navigator.locks.request("repair-tech-outbox", run) : run(),
});

/** The signed-in technician's actions the server doesn't have, or refused. */
export function useSavedActions(): readonly SavedAction[] {
  return useSyncExternalStore(outbox.subscribe, outbox.snapshot);
}

/** How many jobs to keep ready. */
const READ_AHEAD_JOBS = 20;

/** Read the technician's jobs and their conversations, their own first, so they open while
 * the server is down though nobody opened them before. One at a time, and
 * only what isn't fresh: it must not slow down what is on screen. */
export async function readAhead(signal: AbortSignal): Promise<void> {
  const staleTime = 10 * 60_000;
  try {
    const jobs = await queryClient.fetchQuery({...facade("jobs", {}), staleTime});
    const nearest = jobs.toSorted((a, b) => Number(b.is_mine) - Number(a.is_mine));
    for (const {id} of nearest.slice(0, READ_AHEAD_JOBS)) {
      if (signal.aborted || !connection.reachable) {
        return;
      }
      // oxlint-disable-next-line no-await-in-loop
      await queryClient.prefetchQuery({...facade("job", {repair_id: id}), staleTime});
      // oxlint-disable-next-line no-await-in-loop
      await queryClient.prefetchQuery({
        ...facade("messages", {repair_id: id}),
        staleTime,
      });
    }
  } catch {
    // The server went away: what is there is there.
  }
}

/** Whether the server answered last time. */
export function useReachable(): boolean {
  return useSyncExternalStore(connection.subscribe, () => connection.reachable);
}

export const persister = createAsyncStoragePersister({
  storage: {
    getItem: (key: string) => get<string>(key),
    setItem: (key: string, value: string) => set(key, value),
    removeItem: (key: string) => del(key),
  },
  key: "repair-tech-app",
  throttleTime: 2_000,
});

/** The cache is dropped when a new build may read it differently. */
export const CACHE_BUSTER = import.meta.env.MODE + "-1";

export interface FacadeMutationOptions<F extends Facade> {
  /** Put the result where it belongs in the cache, before the refetches. */
  onSuccess?: (result: FacadeResult<F>, params: FacadeParams<F>) => void;
}

export function useFacadeMutation<F extends Facade>(
  method: F,
  options: FacadeMutationOptions<F> = {}
) {
  return useMutation<FacadeResult<F>, unknown, FacadeParams<F>>({
    mutationKey: [MODEL, method],
    mutationFn: (params) => odoo.invoke(MODEL, method, params),
    ...(options.onSuccess
      ? {onSuccess: (result, params) => options.onSuccess?.(result, params)}
      : {}),
  });
}

export interface SavedMutationOptions<F extends SavedMethod> {
  onSuccess?: (outcome: Outcome<F>, action: Omit<NewAction<F>, "method">) => void;
  onError: (error: unknown) => void;
}

/** A write that outlives an outage: `mutate({params, label})` resolves with the
 * server's answer, or with `{sent: false}` once it is saved for later.
 *
 * What to say about it goes here, not to `mutate`: the screen shows the change
 * at once, which can take the button that was tapped off it (a stopped timer
 * leaves the tray), and `mutate`'s own callbacks go with their component. */
export function useSavedMutation<F extends SavedMethod>(
  method: F,
  {onSuccess, onError}: SavedMutationOptions<F>
) {
  return useMutation<Outcome<F>, unknown, Omit<NewAction<F>, "method">>({
    mutationKey: [MODEL, method],
    meta: {saved: true},
    mutationFn: (action) => outbox.perform<F>({...action, method}),
    onSuccess: (outcome, action) => onSuccess?.(outcome, action),
    onError: (error) => onError(error),
  });
}

/** Put a facade's answer in the cache as if `method(params)` had been read. */
export function useCacheWriter() {
  const client = useQueryClient();
  return <F extends Facade>(
    method: F,
    params: FacadeParams<F>,
    value: FacadeResult<F>
  ): void => {
    client.setQueryData(facade(method, params).queryKey, value);
  };
}
