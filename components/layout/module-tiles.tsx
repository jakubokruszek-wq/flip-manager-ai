"use client";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getModuleById } from "@/config/modules";
import type { FeatureId } from "@/types";

const entries: Array<{id: FeatureId; title: string; description: string}> = [
  { id: "deals", title: "Flip Finder", description: "Oferty i okazje inwestycyjne" },
  { id: "facebookWatcher", title: "Facebook Watcher", description: "Skanowanie grup i profili" },
  { id: "properties", title: "Nieruchomości", description: "Twoje zapisane mieszkania" },
  { id: "dashboard", title: "Inwestycje", description: "Zakupy, remonty i wyniki" },
  { id: "rentals", title: "Wynajem mieszkań", description: "Najemcy, opłaty i zarobki" },
  { id: "calendar", title: "Kalendarz", description: "Spotkania i terminy" },
  { id: "priceRadar", title: "Radar transakcji", description: "Mapa i ceny mieszkań" },
  { id: "sms", title: "Rozmowy SMS", description: "Propozycje i kontakt ze sprzedającymi" },
  { id: "settings", title: "Ustawienia", description: "Powiadomienia i preferencje" },
];

export function ModuleTiles({ onNavigate, compact = false }: { onNavigate?: () => void; compact?: boolean }) {
  return <nav aria-label="Moduły Managera" className={`grid grid-cols-2 gap-3 ${compact ? "" : "sm:grid-cols-3 lg:grid-cols-4 sm:gap-4"}`}>
    {entries.map(entry => {
      const definition = getModuleById(entry.id)!;
      const Icon = definition.icon;
      return <Link key={entry.id} href={definition.href} onClick={onNavigate} aria-label={entry.title} className="group flex min-h-36 min-w-0 flex-col items-start rounded-2xl border border-border/80 bg-card p-4 shadow-sm outline-none transition hover:border-gold/50 hover:bg-gold/[0.04] focus-visible:ring-2 focus-visible:ring-gold active:scale-[0.98] sm:p-5">
        <div className="mb-5 flex w-full items-center justify-between"><span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-gold/10 text-gold"><Icon aria-hidden="true" className="size-7" strokeWidth={1.8}/></span><ArrowUpRight aria-hidden="true" className="size-4 text-muted-foreground transition group-hover:text-gold"/></div>
        <span className="break-words text-base font-semibold leading-snug tracking-tight">{entry.title}</span><span className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{entry.description}</span>
      </Link>;
    })}
  </nav>;
}
