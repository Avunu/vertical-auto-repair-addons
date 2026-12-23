/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Whether the server answers. The device's own `navigator.onLine` only knows
 * about its network: it stays true while Odoo restarts or upgrades. Every
 * call says how it went here, so the app learns of both from the calls it
 * makes anyway.
 */
import {RpcError, type Transport} from "../api/client";

export class Connection {
  #reachable = true;
  readonly #listeners = new Set<() => void>();

  get reachable(): boolean {
    return this.#reachable;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  report(reachable: boolean): void {
    if (reachable !== this.#reachable) {
      this.#reachable = reachable;
      for (const listener of this.#listeners) {
        listener();
      }
    }
  }
}

export const connection = new Connection();

/** Given up by the app itself (a screen left while loading): says nothing
 * about the server. A timeout does. */
function cancelled(signal: AbortSignal): boolean {
  const reason: unknown = signal.reason;
  return (
    signal.aborted &&
    !(reason instanceof DOMException && reason.name === "TimeoutError")
  );
}

/** The transport, reporting to `connection`. */
export function watched(transport: Transport, to: Connection = connection): Transport {
  return {
    async call(model, method, params, signal) {
      try {
        const result = await transport.call(model, method, params, signal);
        to.report(true);
        return result;
      } catch (error) {
        if (!cancelled(signal)) {
          to.report(!(error instanceof RpcError && error.kind === "network"));
        }
        throw error;
      }
    },
  };
}
