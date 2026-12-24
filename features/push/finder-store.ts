import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFinderPushPreferences, type FinderPushPreferences } from "./finder-top";
import { sendDevicePush } from "./server";
import { pushFailure, pushFailureMessage } from "./device-health";
import type { BrowserPushSubscription } from "./types";

export class FinderPushError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const columns = "id,enabled,filter_ids,daily_limit,price_drops,drop_percent,last_checked_at,notification_rule";
const hosts = ["fcm.googleapis.com", "android.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "wns.windows.com"];
export function parseFinderSubscription(value: unknown): BrowserPushSubscription {
  if (!value || typeof value !== "object") throw new FinderPushError(400, "Brak subskrypcji telefonu.");
  const v = value as BrowserPushSubscription;
  let url: URL;
  try { url = new URL(v.endpoint); } catch { throw new FinderPushError(400, "Nieprawidłowy adres subskrypcji."); }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || v.endpoint.length > 4096
    || !hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    || !v.keys || !key(v.keys.p256dh, 65) || !key(v.keys.auth, 16)) throw new FinderPushError(400, "Nieprawidłowa subskrypcja Web Push.");
  return { endpoint: v.endpoint, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } };
}
function key(value: unknown, length: number) { return typeof value === "string" && /^[A-Za-z0-9_-]+={0,2}$/.test(value) && value.length < 200 && Buffer.from(value, "base64url").length === length; }
export function finderPreferencesFromRow(row: Record<string, unknown>): FinderPushPreferences {
  return parseFinderPushPreferences({ filterIds: row.filter_ids, dailyLimit: row.daily_limit, priceDrops: row.price_drops, dropPercent: Number(row.drop_percent),notificationRule:row.notification_rule??"top" });
}

export async function finderPushStatus(userId: string, endpoint: unknown) {
  if (endpoint != null && (typeof endpoint !== "string" || endpoint.length > 4096)) throw new FinderPushError(400, "Nieprawidłowa subskrypcja.");
  const db = createAdminClient();
  const [filters, saved] = await Promise.all([
    db.from("search_filters").select("id,name").eq("is_active", true).order("name").limit(200),
    typeof endpoint === "string" ? db.from("finder_push_subscriptions").select(columns).eq("user_id", userId).eq("endpoint", endpoint).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (filters.error || saved.error) throw new FinderPushError(503, "Nie udało się odczytać ustawień powiadomień.");
  return {
    filters: filters.data ?? [],
    subscription: saved.data ? { enabled: saved.data.enabled === true, preferences: finderPreferencesFromRow(saved.data), lastCheckedAt: saved.data.last_checked_at } : null,
  };
}

export async function saveFinderPush(userId: string, value: Record<string, unknown>) {
  const sub = parseFinderSubscription(value.subscription);
  const prefs = parseFinderPushPreferences(value.preferences);
  const { error } = await createAdminClient().rpc("save_finder_push_subscription_rule", {
    p_user: userId, p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth,
    p_rule:prefs.notificationRule, p_filters: prefs.filterIds, p_limit: prefs.dailyLimit, p_drops: prefs.priceDrops, p_percent: prefs.dropPercent,
  });
  if (error?.message.includes("FINDER_PUSH_OWNER_MISMATCH")) throw new FinderPushError(403, "Ta subskrypcja należy do innego konta.");
  if (error?.message.includes("FINDER_PUSH_FILTERS_INVALID")) throw new FinderPushError(400, "Wybierz aktywny filtr Findera.");
  if (error) throw new FinderPushError(503, "Nie udało się zapisać ustawień TOP.");
  return { ok: true, preferences: prefs };
}

export async function disableFinderPush(userId: string, endpoint: unknown) {
  if (typeof endpoint !== "string" || endpoint.length > 4096) throw new FinderPushError(400, "Brak subskrypcji.");
  const r = await createAdminClient().from("finder_push_subscriptions").update({ enabled: false, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("endpoint", endpoint).select("id").maybeSingle();
  if (r.error) throw new FinderPushError(503, "Nie udało się wyłączyć powiadomień.");
  if (!r.data) throw new FinderPushError(404, "Brak subskrypcji na tym koncie.");
  return { ok: true };
}

export async function testFinderPush(userId: string, endpoint: unknown) {
  if (typeof endpoint !== "string" || endpoint.length > 4096) throw new FinderPushError(400, "Brak subskrypcji.");
  const db = createAdminClient();
  const r = await db.from("finder_push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", userId).eq("endpoint", endpoint).eq("enabled", true).maybeSingle();
  if (r.error) throw new FinderPushError(503, "Nie udało się odczytać subskrypcji.");
  if (!r.data) throw new FinderPushError(404, "Najpierw włącz TOP na tym urządzeniu.");
  try {
    await sendDevicePush({ endpoint: r.data.endpoint, keys: { p256dh: r.data.p256dh, auth: r.data.auth } }, {
      title: "🔔 Finder TOP — test", body: "Powiadomienia TOP działają na tym urządzeniu.", tag: "finder-top-test",
      icon: "/icons/flip-manager-192.png", badge: "/icons/notification-badge.png", data: { url: "/flip-finder", eventType: "finder_top_test" },
    });
  } catch (error) {
    const failure = pushFailure(error);
    if (failure.code === "SUBSCRIPTION_EXPIRED") await disableFinderPush(userId, endpoint);
    throw new FinderPushError(failure.code === "SUBSCRIPTION_EXPIRED" ? 410 : 503, pushFailureMessage(failure.code));
  }
  return { sent: 1 };
}
