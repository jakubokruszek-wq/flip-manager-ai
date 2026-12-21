export type SmsConnection = { id: string; device_id: string; device_name: string; sim_number: number; enabled: boolean };
export type SmsThread = { id: string; listing_id: string | null; title: string; phone: string; created_at: string };
export type SmsMessage = { id: string; thread_id: string; direction: "out" | "in"; body: string; status: string; created_at: string };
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
  prepared: "Oczekuje na przekazanie", submitting: "Trwa przekazywanie", queued: "Przekazano do telefonu",
  sent: "Wysłano", delivered: "Doręczono", failed: "Nie wysłano", unknown: "Status wymaga sprawdzenia", received: "Odebrano",
};
