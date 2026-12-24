"use client";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolveListingUrl } from "@/features/listing-url";
import type { FilterResult } from "../results";

export function ListingAvailability({ result, onChanged }: { result: FilterResult; onChanged?: () => void }) {
  const sourceUrl = resolveListingUrl({ source: result.source, originalUrl: result.originalUrl, sourcePostUrl: result.sourcePostUrl });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const check = async () => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/flip-finder/listings/${encodeURIComponent(result.id)}/availability`, { method: "POST", credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "Nie udało się sprawdzić aktualności.");
      setMessage(data.result === "available" ? "Ogłoszenie jest dostępne w źródle." : data.result === "explicit_removed" ? "Ogłoszenie usunięto w źródle. Znika z aktywnych dopasowań." : data.reason === "browser_verification" ? "Źródło zwróciło weryfikację przeglądarki zamiast ogłoszenia. Otwórz źródło i sprawdź ofertę na stronie." : data.reason === "catalog_unconfirmed" ? "Nie udało się potwierdzić tego lokalu i aktualnego terminu przetargu w katalogu UMŁ. Otwórz źródło i sprawdź pozycję." : "Nie udało się potwierdzić aktualności. Portal może wymagać logowania albo blokować odczyt.");
      onChanged?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Nie udało się sprawdzić aktualności."); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2"><Button variant="outline" disabled={busy} type="button" className="min-h-11" onClick={() => void check()}><RefreshCw aria-hidden className={`size-4 ${busy ? "animate-spin" : ""}`} />{busy ? "Sprawdzam…" : "Sprawdź aktualność"}</Button>{sourceUrl ? <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-medium text-gold">Otwórz źródło</a> : null}{message ? <p role="status" className="text-xs leading-5 text-muted-foreground">{message}</p> : null}</div>;
}
