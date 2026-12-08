"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-fetch";
import { localToUtc, utcToLocal, type CalendarEvent } from "./model";

const ZONE = "Europe/Warsaw";
const kinds = { viewing: "Wizyta / oglądanie", notary: "Notariusz", call: "Telefon", meeting: "Spotkanie", other: "Inne" } as const;
type Kind = keyof typeof kinds;
type PropertyOption = { id: string; title: string | null; address: string | null };
type CalendarData = { events: CalendarEvent[]; properties?: PropertyOption[] };
type Connection = { configured: boolean; connected: boolean; calendarName?: string | null; lastSyncedAt?: string | null; lastError?: string | null; authorizationRequired?: boolean };
type Draft = { title: string; description: string; location: string; kind: Kind; start: string; end: string; propertyId: string };
const input = "mt-2 block min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm";
const button = "min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium transition hover:bg-muted disabled:cursor-wait disabled:opacity-50";
const primary = "min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50";
const localDay = (iso = new Date().toISOString()) => utcToLocal(iso, ZONE).slice(0, 10);
function shiftMonth(month: string, delta: number): string { const [year, number] = month.split("-").map(Number); return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7); }
function monthLabel(month: string): string { return new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric", timeZone: ZONE }).format(new Date(`${month}-15T12:00:00Z`)); }
function dateTime(iso: string): string { return new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short", timeZone: ZONE }).format(new Date(iso)); }
function emptyDraft(day: string): Draft { return { title: "", description: "", location: "", kind: "meeting", start: `${day}T17:00`, end: `${day}T18:00`, propertyId: "" }; }
async function bodyOf(response: Response) { const payload = await response.json(); if (!response.ok) throw new Error(payload.message || (response.status === 409 ? "Wydarzenie ma nowszą wersję. Odśwież kalendarz i otwórz je ponownie, aby zachować aktualne zmiany." : "Nie udało się wykonać operacji.")); return payload; }

const connectionResults: Record<string,string> = {
 connected: "Google zapisało zgodę. Sprawdzamy połączenie i pierwszą synchronizację poniżej.",
 invalid: "Próba połączenia wygasła lub była już użyta. Kliknij ponownie Połącz z Google.",
 cancelled: "Google nie udzieliło zgody. Połączenie nie zostało zapisane.",
 scope: "Nie udzielono dostępu do kalendarza Managera. Połącz ponownie i zaznacz zgodę na tworzenie kalendarzy.",
 refresh: "Google nie zwróciło zgody na synchronizację w tle. Połącz konto ponownie i zaakceptuj dostęp.",
 failed: "Nie udało się dokończyć połączenia z Google. Połączenie nie zostało zapisane. Spróbuj ponownie.",
 client: "Google odrzuciło dane klienta OAuth. Administrator musi sprawdzić identyfikator i tajny klucz klienta.",
 token: "Nie udało się wymienić kodu Google na zgodę. Kliknij ponownie Połącz z Google.",
 profile: "Nie udało się potwierdzić konta Google. Połącz ponownie i zaakceptuj dostęp do adresu e-mail.",
 storage: "Nie udało się zapisać połączenia. Terminy w Managerze pozostają bez zmian."
};
export function CalendarPage({connectionResult}:{connectionResult?:string} = {}) {
  const [month, setMonth] = useState(() => localDay().slice(0, 7));
  const [day, setDay] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [showCancelled, setShowCancelled] = useState(false);
  const [data, setData] = useState<{ key: string; data?: CalendarData; error?: string } | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [editor, setEditor] = useState<{ event: CalendarEvent | null; draft: Draft; requestId: string } | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  const editorId = editor?.requestId;
  useEffect(() => {
    if (!editorId || !editorRef.current) return;
    editorRef.current.focus({preventScroll:true});
    editorRef.current.scrollIntoView({block:"start",behavior:"instant"});
  }, [editorId]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const from = localToUtc(`${month}-01T00:00`, ZONE);
  const to = localToUtc(`${shiftMonth(month, 1)}-01T00:00`, ZONE);
  const key = `${month}:${reload}`;
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void apiFetch(`/api/calendar/events?${new URLSearchParams({ from, to })}`, { signal: controller.signal, cache: "no-store" }).then(bodyOf).then(payload => { if (active) setData({ key, data: payload }); }).catch((error: unknown) => { if (active && !controller.signal.aborted) setData({ key, error: error instanceof Error ? error.message : "Nie udało się pobrać kalendarza." }); });
    return () => { active = false; controller.abort(); };
  }, [from, to, key]);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void apiFetch("/api/calendar/connection", { signal: controller.signal, cache: "no-store" }).then(bodyOf).then(payload => { if (active) { setConnection(payload); setConnectionError(null); } }).catch((error: unknown) => { if (active && !controller.signal.aborted) setConnectionError(error instanceof Error ? error.message : "Nie udało się sprawdzić połączenia Google."); });
    return () => { active = false; controller.abort(); };
  }, [reload]);
  useEffect(() => { const refresh = () => { if (document.visibilityState === "visible") setReload(value => value + 1); }; const timer = setInterval(refresh, 30000); window.addEventListener("focus", refresh); return () => { clearInterval(timer); window.removeEventListener("focus", refresh); }; }, []);
  const today = localDay();
  const current = data?.key === key ? data : null;
  const events = current?.data?.events ?? [];
  const visible = events.filter(event => (showCancelled || event.status !== "cancelled") && (!day || localDay(event.startsAt) === day)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const properties = current?.data?.properties ?? [];
  const firstWeekday = (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7;
  const dayCount = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  function newEvent() { setEditor({ event: null, requestId: crypto.randomUUID(), draft: emptyDraft(day ?? (localDay().startsWith(month) ? localDay() : `${month}-01`)) }); setSaveError(null); setMessage(null); setCancelId(null); }
  function editEvent(event: CalendarEvent) { setEditor({ event, requestId: crypto.randomUUID(), draft: { title: event.title, description: event.description, location: event.location, kind: event.kind as Kind, start: utcToLocal(event.startsAt, ZONE), end: utcToLocal(event.endsAt, ZONE), propertyId: event.propertyId ?? "" } }); setSaveError(null); setMessage(null); setCancelId(null); }
  function patchDraft(patch: Partial<Draft>) { setEditor(value => value ? { ...value, draft: { ...value.draft, ...patch } } : null); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editor || saving) return; setSaving(true); setSaveError(null); setMessage(null);
    try {
      const { draft, event: original } = editor;
      const startsAt = localToUtc(draft.start, ZONE); const endsAt = localToUtc(draft.end, ZONE);
      if (endsAt <= startsAt) throw new Error("Koniec spotkania musi wypadać po jego rozpoczęciu.");
      const payload = { ...(original ? { version: original.version } : { id: editor.requestId }), title: draft.title.trim(), description: draft.description.trim(), location: draft.location.trim(), kind: draft.kind, startsAt, endsAt, timeZone: ZONE, propertyId: draft.propertyId || null };
      await bodyOf(await apiFetch(original ? `/api/calendar/events/${encodeURIComponent(original.id)}` : "/api/calendar/events", { method: original ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }));
      setEditor(null); setMonth(draft.start.slice(0, 7)); setDay(draft.start.slice(0, 10)); setMessage("Zapisano wydarzenie w Managerze."); setReload(value => value + 1);
    } catch (error: unknown) { setSaveError(error instanceof Error ? error.message : "Nie udało się zapisać wydarzenia."); } finally { setSaving(false); }
  }
  async function cancel(event: CalendarEvent) {
    if (saving) return; setSaving(true); setSaveError(null); setMessage(null);
    try { await bodyOf(await apiFetch(`/api/calendar/events/${encodeURIComponent(event.id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: event.version }) })); setCancelId(null); setMessage("Odwołano wydarzenie w Managerze."); setReload(value => value + 1); }
    catch (error: unknown) { setSaveError(error instanceof Error ? error.message : "Nie udało się odwołać wydarzenia."); } finally { setSaving(false); }
  }
  async function google(action: "connect" | "sync" | "disconnect") {
    if (connectionBusy) return; setConnectionBusy(true); setConnectionError(null); setMessage(null);
    try {
      const response = await apiFetch(action === "sync" ? "/api/calendar/sync" : "/api/calendar/connection", { method: action === "disconnect" ? "DELETE" : "POST", headers: { "Content-Type": "application/json" }, ...(action === "connect" ? { body: JSON.stringify({ action: "connect" }) } : {}) });
      const payload = await bodyOf(response);
      if (action === "connect") {
        const url = new URL(payload.authorizationUrl);
        if (url.protocol !== "https:" || !["accounts.google.com", "vercel.com", "connect.vercel.com"].includes(url.hostname)) throw new Error("Nie udało się otworzyć bezpiecznego połączenia Google.");
        window.location.assign(url.href); return;
      }
      setReload(value => value + 1); setMessage(action === "disconnect" ? "Rozłączono synchronizację Google. Wydarzenia w Managerze pozostają zapisane." : "Zlecono synchronizację kalendarza.");
    } catch (error: unknown) { setConnectionError(error instanceof Error ? error.message : "Nie udało się połączyć kalendarza."); } finally { setConnectionBusy(false); }
  }
  async function resolveConflict(event: CalendarEvent, resolution: "app" | "google") {
    if (connectionBusy) return; setConnectionBusy(true); setConnectionError(null);
    try {
      await bodyOf(await apiFetch("/api/calendar/sync", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({eventId:event.id,version:event.version,resolution}) }));
      setReload(value => value+1); setMessage("Zapisano wybraną wersję terminu.");
    } catch (error) { setConnectionError(error instanceof Error ? error.message : "Nie udało się rozstrzygnąć zmiany."); }
    finally { setConnectionBusy(false); }
  }
  return <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-4 pb-24 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold">Kalendarz</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Twoje wizyty, notariusz, telefony i pozostałe terminy. Godziny według czasu w Polsce.</p></div><button type="button" className={primary} disabled={saving} onClick={newEvent}>Dodaj wydarzenie</button></header>
    {connectionResult && connectionResults[connectionResult] ? <p role={connectionResult === "connected" ? "status" : "alert"} className="rounded-xl border border-primary/40 p-3 text-sm">{connectionResults[connectionResult]}</p> : null}
    <section aria-label="Połączenie z kalendarzem telefonu" className="space-y-3 rounded-2xl border bg-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Kalendarz w telefonie</h2><p className="mt-1 text-sm text-muted-foreground">Nowe spotkania możesz dodawać tutaj lub w kalendarzu Google „Flip Manager”, widocznym także w Kalendarzu Samsung. Synchronizujemy pojedyncze terminy z datą i godziną w obu kierunkach. Zmiany z Google pobieramy automatycznie co 5 minut.</p></div>{connection?.configured ? <div className="flex flex-wrap gap-2">{connection.connected ? <><button className={button} type="button" disabled={connectionBusy} onClick={() => void google("sync")}>Synchronizuj teraz</button><button className={button} type="button" disabled={connectionBusy} onClick={() => void google("disconnect")}>Rozłącz Google</button></> : <button className={primary} type="button" disabled={connectionBusy} onClick={() => void google("connect")}>Połącz z Google</button>}</div> : null}</div>
      {connection?.connected ? <p className="text-sm text-emerald-500">Połączono{connection.calendarName ? `: ${connection.calendarName}` : " z Google"}.{connection.lastSyncedAt ? ` Ostatnia synchronizacja: ${dateTime(connection.lastSyncedAt)}.` : " Oczekiwanie na pierwszą synchronizację."}</p> : connection && !connection.configured ? <p className="text-sm text-muted-foreground">Połączenie Google jest jeszcze niedostępne. Możesz już zapisywać i zmieniać terminy w Managerze.</p> : connection ? <p className="text-sm text-muted-foreground">Aby wysyłać terminy do telefonu, połącz konto Google i włącz kalendarz Managera w aplikacji Samsung.</p> : !connectionError ? <p className="text-sm text-muted-foreground">Sprawdzanie połączenia…</p> : null}
      {connectionError || connection?.lastError ? <p role="alert" className="text-sm text-amber-500">{connectionError ?? connection?.lastError}</p> : null}
    </section>
    {message ? <p role="status" className="rounded-xl border border-emerald-500/30 p-3 text-sm text-emerald-500">{message}</p> : null}
    {saveError ? <p role="alert" className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">{saveError}</p> : null}
    {editor ? <section ref={editorRef} tabIndex={-1} style={{scrollMarginTop:"6rem"}} aria-label={editor.event ? "Edytuj wydarzenie" : "Nowe wydarzenie"} className="rounded-2xl border bg-card p-4 sm:p-5"><h2 className="font-semibold">{editor.event ? "Edytuj wydarzenie" : "Nowe wydarzenie"}</h2><form onSubmit={event => void save(event)} className="mt-4 space-y-4"><div className="grid min-w-0 gap-4 sm:grid-cols-2"><label className="min-w-0 text-sm font-medium">Tytuł<input className={input} value={editor.draft.title} onChange={event => patchDraft({ title: event.target.value })} required maxLength={200} placeholder="np. Oglądanie — Tatrzańska 66" /></label><label className="text-sm font-medium">Rodzaj<select aria-label="Rodzaj" className={input} value={editor.draft.kind} onChange={event => patchDraft({ kind: event.target.value as Kind })}>{Object.entries(kinds).map(([key,label]) => <option value={key} key={key}>{label}</option>)}</select></label><label className="min-w-0 text-sm font-medium">Początek<input className={input} type="datetime-local" value={editor.draft.start} onChange={event => patchDraft({ start: event.target.value })} required /></label><label className="min-w-0 text-sm font-medium">Koniec<input className={input} type="datetime-local" value={editor.draft.end} onChange={event => patchDraft({ end: event.target.value })} required /></label><label className="min-w-0 text-sm font-medium">Miejsce<input className={input} value={editor.draft.location} onChange={event => patchDraft({ location: event.target.value })} maxLength={300} placeholder="Adres lub nazwa miejsca" /></label>{properties.length ? <label className="min-w-0 text-sm font-medium">Nieruchomość (opcjonalnie)<select aria-label="Nieruchomość (opcjonalnie)" className={input} value={editor.draft.propertyId} onChange={event => patchDraft({ propertyId: event.target.value })}><option value="">Bez powiązania</option>{properties.map(property => <option key={property.id} value={property.id}>{property.title || property.address || "Nieruchomość"}</option>)}</select></label> : null}</div><label className="block text-sm font-medium">Notatka<textarea className={input} rows={3} value={editor.draft.description} onChange={event => patchDraft({ description: event.target.value })} maxLength={2000} /></label><p className="text-xs text-muted-foreground">Strefa czasowa: Polska (Europe/Warsaw).</p><div className="flex flex-wrap gap-2"><button className={primary} type="submit" disabled={saving}>{saving ? "Zapisywanie…" : "Zapisz wydarzenie"}</button><button className={button} type="button" disabled={saving} onClick={() => { setEditor(null); setSaveError(null); }}>Anuluj edycję</button></div></form></section> : null}
    <section aria-label="Widok miesiąca" className="space-y-4 rounded-2xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><button className={button} aria-label="Poprzedni miesiąc" type="button" onClick={() => { setMonth(value => shiftMonth(value,-1)); setDay(null); }}>‹</button><h2 className="min-w-0 text-base font-semibold capitalize">{monthLabel(month)}</h2><button className={button} aria-label="Następny miesiąc" type="button" onClick={() => { setMonth(value => shiftMonth(value,1)); setDay(null); }}>›</button></div><div className="flex flex-wrap gap-2"><button className={button} type="button" onClick={() => { setMonth(localDay().slice(0,7)); setDay(localDay()); }}>Dzisiaj</button><button className={button} type="button" onClick={() => setReload(value => value+1)}>Odśwież kalendarz</button></div></div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">{["Pon","Wt","Śr","Czw","Pt","Sob","Niedz"].map(name => <span className="py-2" key={name}>{name}</span>)}</div><div className="grid grid-cols-7 gap-1">{Array.from({length:firstWeekday},(_,i) => <span key={`empty-${i}`} />)}{Array.from({length:dayCount},(_,i) => { const date = `${month}-${String(i+1).padStart(2,"0")}`; const count = events.filter(event => event.status !== "cancelled" && localDay(event.startsAt)===date).length; return <button key={date} type="button" aria-label={`${date}${count ? `, wydarzenia: ${count}` : ""}`} aria-current={date===today ? "date" : undefined} aria-pressed={day===date} onClick={() => setDay(value => value===date ? null : date)} className={`flex min-h-12 min-w-0 flex-col items-center justify-center rounded-lg border px-1 py-2 text-sm ${date===today ? "border-primary bg-primary font-semibold text-primary-foreground hover:bg-primary/90" : day===date ? "border-primary bg-primary/15 text-primary" : "border-transparent hover:bg-muted"}`}><span>{i+1}</span>{count ? <span className="mt-1 text-[10px] font-semibold">{count} term.</span> : <span className="mt-1 h-3" />}</button>; })}</div>
    </section>
    <section aria-label="Lista wydarzeń" className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{day ? `Terminy na ${day.split("-").reverse().join(".")}` : "Terminy w miesiącu"}</h2>{day ? <button className={button} type="button" onClick={() => setDay(null)}>Cały miesiąc</button> : null}<label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={showCancelled} onChange={event => setShowCancelled(event.target.checked)} />Pokaż odwołane</label></div>
      {!current ? <p className="text-sm text-muted-foreground" role="status">Pobieranie wydarzeń…</p> : current.error ? <p role="alert" className="rounded-xl border p-4 text-sm">{current.error}</p> : !visible.length ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">Brak zapisanych wydarzeń w tym terminie.</p> : visible.map(event => <article key={event.id} className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-medium text-primary">{kinds[event.kind as Kind] ?? "Wydarzenie"}{event.status === "cancelled" ? " · odwołane" : ""}</p><h3 className="mt-1 break-words font-semibold">{event.title}</h3><p className="mt-2 text-sm">{dateTime(event.startsAt)} – {localDay(event.endsAt)!==localDay(event.startsAt)?dateTime(event.endsAt):new Intl.DateTimeFormat("pl-PL",{hour:"2-digit",minute:"2-digit",timeZone:ZONE}).format(new Date(event.endsAt))}</p>{event.location ? <p className="mt-1 break-words text-sm text-muted-foreground">{event.location}</p> : null}</div>{event.status !== "cancelled" ? <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={saving} onClick={() => editEvent(event)}>Edytuj</button><button type="button" className={button} disabled={saving} onClick={() => setCancelId(event.id)}>Odwołaj</button></div> : null}</div>{event.description ? <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{event.description}</p> : null}{event.propertyId ? <Link href={`/properties/${event.propertyId}`} className="inline-flex min-h-11 items-center text-sm text-primary underline">Otwórz nieruchomość</Link> : null}{event.googleConflict ? <div className="flex flex-wrap gap-2"><button className={button} type="button" disabled={connectionBusy} onClick={() => void resolveConflict(event,"app")}>Zachowaj wersję Managera</button><button className={button} type="button" disabled={connectionBusy} onClick={() => void resolveConflict(event,"google")}>Zachowaj wersję Google</button></div> : null}<p className={`text-xs ${event.googleLastError ? "text-amber-500" : "text-muted-foreground"}`}>{event.googleLastError ? "Synchronizacja wymaga ponowienia." : !connection?.connected ? "Zapisane w Managerze · Google nie jest połączone." : event.syncPending ? "Zapisane w Managerze · oczekuje na synchronizację Google." : "Zsynchronizowano z Google."}</p>{cancelId===event.id ? <div className="rounded-xl border border-amber-500/40 p-3"><p className="text-sm">Odwołać to wydarzenie? Zmiana zostanie przekazana do połączonego kalendarza.</p><div className="mt-3 flex flex-wrap gap-2"><button className={primary} disabled={saving} type="button" onClick={() => void cancel(event)}>Potwierdź odwołanie</button><button className={button} disabled={saving} type="button" onClick={() => setCancelId(null)}>Zachowaj wydarzenie</button></div></div> : null}</article>)}
    </section>
  </main>;
}
