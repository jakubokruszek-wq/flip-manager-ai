export type SmsConnection = { id: string; device_id: string; device_name: string; sim_number: number; enabled: boolean; last_webhook_at?: string | null; last_webhook_attempt_at?: string | null; last_webhook_error?: string | null; signing_key_updated_at?: string | null; sending_verified?: boolean };
export type SmsThread = { id: string; listing_id: string | null; title: string; phone: string; created_at: string; stage?: keyof typeof stageLabel; is_inbox?: boolean };
export type SmsMessage = { id: string; thread_id: string; direction: "out" | "in"; body: string; status: string; created_at: string; failure_code?: string | null; status_checked_at?: string | null; read_at?: string | null };
export type SmsListing = { id: string; title: string | null; address: string | null; description: string | null; original_url: string };
export type SmsSnapshot = { connection: SmsConnection | null; threads: SmsThread[]; messages: SmsMessage[]; listing: SmsListing | null };

export function normalizePhone(value: string): string {
  let phone = value.trim().replace(/[\s().-]/g, "");
  if (phone.startsWith("00")) phone = `+${phone.slice(2)}`;
  if (/^\d{9}$/.test(phone)) phone = `+48${phone}`;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error("Podaj prawidłowy numer telefonu z prefiksem kraju.");
  return phone;
}

export function phoneCandidates(text: string): string[] {
  const matches = text.match(/(?<![\d.,])(?:\+48[\s.-]?|0048[\s.-]?)?(?:\d{3}[\s.-]?){2}\d{3}(?!\d)/g) ?? [];
  return [...new Set(matches.flatMap(value => { try { return [normalizePhone(value)]; } catch { return []; } }))].slice(0, 5);
}

export function proposal(title: string, price?: number): string {
  const amount = price && Number.isFinite(price) && price > 0 ? ` Wstępnie rozważam cenę ${Math.round(price).toLocaleString("pl-PL")} zł, po obejrzeniu i weryfikacji dokumentów.` : "";
  return `Dzień dobry, piszę w sprawie ogłoszenia: ${title.slice(0, 140)}. Czy oferta jest aktualna?${amount} Kiedy można obejrzeć mieszkanie?`;
}

export const statusLabel: Record<string, string> = {
  prepared: "Oczekuje na przekazanie", submitting: "Trwa przekazywanie", queued: "Oczekuje na wysyłkę z telefonu",
  sent: "Wysłano", delivered: "Doręczono", failed: "Nie wysłano", unknown: "Status wymaga sprawdzenia", received: "Odebrano",
};

export const failureAdvice: Record<string,string> = {
 SMS_PERMISSION: "Przy tej próbie Android odmówił zgody na wysyłanie SMS-ów. Sprawdź: Ustawienia telefonu → Aplikacje → SMSGate → Uprawnienia → SMS. Po nadaniu zgody uruchom usługę ponownie. Zmiana uprawnień nie ponawia starej wiadomości.",
 EXPIRED: "Wiadomość wygasła, zanim telefon ją wysłał. Ważność wynosi 5 minut. Sprawdź Cloud Server i usługę SMSGate; w razie oczekiwania wybierz Settings → Cloud server → Notification channel → SSE Only i uruchom usługę ponownie.",
 SIM_UNAVAILABLE: "Telefon zgłosił niedostępną kartę SIM. Sprawdź wybraną kartę i możliwość ręcznej wysyłki SMS z tej karty.",
 NO_SERVICE: "Telefon zgłosił brak usługi lub wyłączony moduł komórkowy. Sprawdź zasięg i kartę SIM.",
 DEVICE_FAILURE: "Telefon zgłosił błąd wysyłki. Szczegóły tej próby są w SMSGate → Messages. Przed kolejną próbą sprawdź kartę SIM i uprawnienia.",
 GATEWAY_REJECTED: "Usługa SMSGate odrzuciła zlecenie. Sprawdź dane połączenia i ustawienia telefonu.",
};

export const stageLabel = {new:"Nowa sprawa",waiting:"Czeka na odpowiedź",negotiating:"Negocjacja",viewing:"Umówione oglądanie",closed:"Zakończona"} as const;
