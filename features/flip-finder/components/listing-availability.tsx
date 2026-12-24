"use client";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FilterResult } from "../results";

export function ListingAvailability({ result, onChanged }: { result: FilterResult; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const check = async () => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/flip-finder/listings/${encodeURIComponent(result.id)}/availability`, { method: "POST", credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "Nie udało się sprawdzić aktualności.");
      setMessage(data.result === "available" ? "Ogłoszenie jest dostępne w źródle." : data.result === "explicit_removed" ? "Ogłoszenie usunięto w źródle. Znika z aktywnych dopasowań." : "Nie udało się potwierdzić aktualności. Portal może wymagać logowania albo blokować odczyt.");
      onChanged?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Nie udało się sprawdzić aktualności."); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2"><Button variant="outline" disabled={busy} type="button" className="min-h-11" onClick={() => void check()}><RefreshCw aria-hidden className={`size-4 ${busy ? "animate-spin" : ""}`} />{busy ? "Sprawdzam…" : "Sprawdź aktualność"}</Button>{message ? <p role="status" className="text-xs leading-5 text-muted-foreground">{message}</p> : null}</div>;
}
