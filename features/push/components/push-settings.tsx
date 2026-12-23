"use client";
import { useEffect, useState } from "react";
import { Bell, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_FINDER_PUSH, type FinderPushPreferences } from "../finder-top";

type Status = { filters: Array<{id: string; name: string}>; subscription: null | {enabled: boolean; preferences: FinderPushPreferences; lastCheckedAt: string | null} };
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function request(path: string, value: unknown, method = "POST") {
  const response = await fetch(`/api/push/finder${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || body.message || "Nie udało się zapisać ustawień TOP.");
  return body;
}
async function deviceSubscription() {
  const registration = await navigator.serviceWorker.ready;
  return { registration, subscription: await registration.pushManager.getSubscription() };
}
export function PushSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [preferences, setPreferences] = useState<FinderPushPreferences>({ filterIds: [], ...DEFAULT_FINDER_PUSH });
  const [available, setAvailable] = useState(true);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!supported()) { if (active) setAvailable(false); return; }
      if (active) setDenied(Notification.permission === "denied");
      const { subscription } = await deviceSubscription();
      const next: Status = await request("/status", { endpoint: subscription?.endpoint ?? null });
      if (!active) return;
      setStatus(next);
      setPreferences(next.subscription?.preferences ?? { filterIds: next.filters.slice(0, 1).map(f => f.id), ...DEFAULT_FINDER_PUSH });
    }).catch(() => { if (active) setMessage("Nie udało się odczytać ustawień TOP. Odśwież stronę i spróbuj ponownie."); });
    return () => { active = false; };
  }, []);
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      if (!preferences.filterIds.length) throw new Error("Najpierw wybierz filtr Findera.");
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") { setDenied(permission === "denied"); throw new Error("Zezwól na powiadomienia dla Managera w ustawieniach przeglądarki."); }
      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!publicKey) throw new Error("Powiadomienia nie są jeszcze skonfigurowane.");
      const current = await deviceSubscription();
      const subscription = current.subscription ?? await current.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(publicKey) });
      await request("", { subscription: subscription.toJSON(), preferences });
      setStatus(old => old ? { ...old, subscription: { enabled: true, preferences, lastCheckedAt: old.subscription?.lastCheckedAt ?? null } } : old);
      setMessage("TOP włączone na tym urządzeniu. Możesz zamknąć Managera. Sprawdzamy także aktualne okazje.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Nie udało się włączyć TOP."); }
    finally { setBusy(false); }
  };
  const action = async (test: boolean) => {
    setBusy(true); setMessage(null);
    try {
      const { subscription } = await deviceSubscription();
      if (!subscription) throw new Error("Najpierw włącz TOP na tym urządzeniu.");
      await request(test ? "/test" : "", { endpoint: subscription.endpoint }, test ? "POST" : "DELETE");
      if (!test) setStatus(old => old?.subscription ? { ...old, subscription: { ...old.subscription, enabled: false } } : old);
      setMessage(test ? "Wysłano test na to urządzenie. Sprawdź powiadomienia telefonu." : "TOP wyłączone na tym urządzeniu.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Nie udało się wykonać operacji."); }
    finally { setBusy(false); }
  };
  const enabled = status?.subscription?.enabled === true;
  return <section className="ui-section space-y-4" aria-labelledby="finder-top-settings">
    <div className="flex items-center gap-3"><Bell className="text-gold"/><div><h2 className="text-xl font-bold" id="finder-top-settings">Finder TOP — powiadomienia na telefon</h2><p className="text-sm text-muted-foreground">{!available ? "Ta przeglądarka nie obsługuje Web Push." : denied ? "Zgoda na powiadomienia jest zablokowana." : status ? enabled ? "Włączone na tym urządzeniu" : "Wyłączone na tym urządzeniu" : "Sprawdzam ustawienia…"}</p></div></div>
    <p className="text-sm text-muted-foreground">Tylko oferty TOP spełniające wybrane filtry, z potwierdzonymi danymi do wyceny. Jedno powiadomienie na mieszkanie; kolejne po istotnej obniżce ceny. Kliknięcie otwiera tę ofertę w Finderze. Ocena i ROI są szacunkami.</p>
    {!available ? <p className="text-sm">Na iPhonie dodaj Managera do ekranu głównego i otwórz jako aplikację.</p> : null}
    {status ? <fieldset disabled={busy || !available} className="space-y-4">
      <legend className="font-semibold">Filtry Findera (maksymalnie 5)</legend>
      {status.filters.length ? status.filters.map(filter => <label key={filter.id} className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={preferences.filterIds.includes(filter.id)} disabled={!preferences.filterIds.includes(filter.id) && preferences.filterIds.length >= 5} onChange={event => setPreferences(p => ({ ...p, filterIds: event.target.checked ? [...p.filterIds, filter.id] : p.filterIds.filter(id => id !== filter.id) }))}/>{filter.name}</label>) : <p className="text-sm">Najpierw utwórz aktywny filtr w Finderze.</p>}
      <label className="flex flex-wrap items-center gap-3">Maksymalnie powiadomień dziennie<input className="h-11 w-20 rounded-lg border bg-background px-3" type="number" min="1" max="10" value={preferences.dailyLimit} onChange={event => setPreferences(p => ({ ...p, dailyLimit: Number(event.target.value) }))}/></label>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={preferences.priceDrops} onChange={event => setPreferences(p => ({ ...p, priceDrops: event.target.checked }))}/>Powiadamiaj ponownie po obniżce ceny</label>
      {preferences.priceDrops ? <label className="flex flex-wrap items-center gap-3">Obniżka co najmniej (%)<input className="h-11 w-20 rounded-lg border bg-background px-3" type="number" min="1" max="50" value={preferences.dropPercent} onChange={event => setPreferences(p => ({ ...p, dropPercent: Number(event.target.value) }))}/></label> : null}
      <p className="text-xs text-muted-foreground">Limit według czasu w Polsce. Kontrola co około 5 minut. Między powiadomieniami TOP zachowujemy minimum 2 minuty odstępu; dostarczenie zależy od połączenia i ustawień telefonu.</p>
    </fieldset> : null}
    <div className="flex flex-wrap gap-3"><Button disabled={busy || !available || denied || !status || !preferences.filterIds.length} onClick={() => void save()}>{busy ? "Zapisuję…" : enabled ? "Zapisz ustawienia TOP" : "Włącz TOP na tym urządzeniu"}</Button>{enabled ? <><Button disabled={busy} variant="outline" onClick={() => void action(true)}><Send className="size-4"/>Test na tym urządzeniu</Button><Button disabled={busy} variant="outline" onClick={() => void action(false)}>Wyłącz TOP</Button></> : null}</div>
    {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
  </section>;
}
function decode(value: string) { const padding = "=".repeat((4 - value.length % 4) % 4); const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(base64), character => character.charCodeAt(0)); }
