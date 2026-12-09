/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Push notifications for messages from the office. The device subscribes
 * with the server's own VAPID key and registers as one of the user's
 * mail.push.device records, so Odoo pushes every message sent to them to it;
 * the service worker shows it and opens the job's conversation on a tap.
 *
 * iOS allows asking only from a tap, and only in the app on the Home Screen
 * (iPadOS 16.4+): `enable()` is for a button. Once on, every start
 * registers the subscription again, so the server always has the device's
 * current endpoint, and a key the server replaced is followed.
 */
import {useEffect, useState} from "react";
import {MODEL, odoo} from "../data/odoo";

export type PushState = "unsupported" | "denied" | "off" | "on";

function supported(): boolean {
  return (
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
  );
}

/** A base64url VAPID key as the bytes `pushManager.subscribe` takes. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = (key + "=".repeat((4 - (key.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (!current) {
    return false;
  }
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
}

/** Subscribe (or keep the subscription) and tell the server about it. */
async function subscribe(): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  const key = await odoo.call(MODEL, "push_key", {});
  const bytes = keyBytes(key);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription, bytes)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes,
  });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.["p256dh"] || !json.keys["auth"]) {
    throw new Error("The browser gave an incomplete push subscription.");
  }
  await odoo.call(MODEL, "register_push", {
    endpoint: json.endpoint,
    keys: {p256dh: json.keys["p256dh"], auth: json.keys["auth"]},
    vapid_public_key: key,
  });
}

export function usePush(): {state: PushState; enable: () => Promise<void>} {
  const [state, setState] = useState<PushState>(() =>
    !supported()
      ? "unsupported"
      : Notification.permission === "denied"
        ? "denied"
        : "off"
  );
  useEffect(() => {
    if (!supported() || Notification.permission !== "granted") {
      return;
    }
    let alive = true;
    void (async () => {
      const registration = await navigator.serviceWorker.ready;
      if (!(await registration.pushManager.getSubscription())) {
        return;
      }
      await subscribe();
      if (alive) {
        setState("on");
      }
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const enable = async (): Promise<void> => {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setState(permission === "denied" ? "denied" : "off");
      return;
    }
    await subscribe();
    setState("on");
  };
  return {state, enable};
}
