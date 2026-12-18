import { supabase } from "./supabase";

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as
  | string
  | undefined;

function decodeBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const decoded = atob(
    `${value.replace(/-/g, "+").replace(/_/g, "/")}${padding}`,
  );
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

export async function isMarketingPushEnabled() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window))
    return false;
  const registration = await navigator.serviceWorker.ready;
  return Boolean(await registration.pushManager.getSubscription());
}

export async function enableMarketingPush() {
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    throw new Error("This browser does not support push notifications.");
  }
  if (!vapidPublicKey)
    throw new Error("Store notifications are not configured yet.");

  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
  if (permission !== "granted")
    throw new Error("Notification permission was not granted.");

  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(vapidPublicKey),
    }));
  const { error } = await supabase.functions.invoke(
    "customer-marketing-subscriptions",
    {
      body: {
        action: "subscribe",
        subscription: subscription.toJSON(),
        consentTextVersion: "daily-marketing-v1",
      },
    },
  );
  if (error) {
    await subscription.unsubscribe();
    throw new Error(
      error.message || "Could not save your notification choice.",
    );
  }
}

export async function disableMarketingPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const { error } = await supabase.functions.invoke(
    "customer-marketing-subscriptions",
    {
      body: {
        action: "unsubscribe",
        endpoint: subscription.endpoint,
      },
    },
  );
  if (error) throw new Error(error.message || "Could not update your choice.");
  await subscription.unsubscribe();
}
