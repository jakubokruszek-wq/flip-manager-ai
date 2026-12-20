import { ModuleTiles } from "@/components/layout/module-tiles";
export const metadata = { title: "Start · Flip Manager" };
export default function HomePage() {
  return <section className="space-y-6"><header className="space-y-2"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-gold">Flip Manager · MetrON</p><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Twój Manager</h1><p className="text-sm text-muted-foreground sm:text-base">Wybierz, czym chcesz się zająć.</p></header><ModuleTiles /></section>;
}
