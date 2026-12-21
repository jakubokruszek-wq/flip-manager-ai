import type { BrowserPushSubscription } from "@/features/push/types";
const hosts = ["fcm.googleapis.com", "android.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "wns.windows.com"];
export function parseSmsSubscription(value: unknown): BrowserPushSubscription {
  if (!value || typeof value !== "object") throw new Error("Brak subskrypcji telefonu.");
  const v = value as BrowserPushSubscription;
  let url: URL;
  try { url = new URL(v.endpoint); } catch { throw new Error("Nieprawidłowy adres subskrypcji."); }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || v.endpoint.length > 4096
    || !hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    || !v.keys || !key(v.keys.p256dh, 65) || !key(v.keys.auth, 16)) throw new Error("Nieprawidłowa subskrypcja Web Push.");
  return { endpoint: v.endpoint, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } };
}
function key(value: unknown, length: number) { return typeof value === "string" && /^[A-Za-z0-9_-]+={0,2}$/.test(value) && value.length < 200 && Buffer.from(value, "base64url").length === length; }
