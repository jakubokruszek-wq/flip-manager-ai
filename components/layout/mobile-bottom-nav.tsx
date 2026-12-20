"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Grid2X2 } from "lucide-react";
import { isNavigationItemActive, mobileShortcutItems } from "@/config/navigation";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ModuleTiles } from "./module-tiles";
import { openModalHistory } from "@/lib/modal-history";
import { cn } from "@/lib/utils";

export function MobileBottomNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const history = useRef<ReturnType<typeof openModalHistory> | null>(null);
  useEffect(() => {
    if (!open) return;
    const entry = openModalHistory(() => setOpen(false));
    history.current = entry;
    return () => { entry.dispose(); history.current = null; };
  }, [open]);
  const changeOpen = (next: boolean) => { if (!next && history.current) history.current.close(); else setOpen(next); };
  const moreActive = !mobileShortcutItems.some(item => isNavigationItemActive(pathname, item.href));
  const itemClass = (active: boolean) => cn("flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-2 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary", active ? "bg-primary/10 text-primary" : "text-muted-foreground active:bg-muted");
  return <>
    <nav aria-label="Nawigacja mobilna" className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t bg-surface-elevated/95 px-2 pt-1.5 backdrop-blur-xl lg:hidden">
      <div className="mx-auto grid h-16 max-w-lg grid-cols-4 items-center gap-1">
        {mobileShortcutItems.map(item => { const Icon = item.icon; const active = isNavigationItemActive(pathname,item.href); return <Link aria-current={active ? "page" : undefined} className={itemClass(active)} href={item.href!} key={item.href}><Icon aria-hidden="true" className="size-6"/><span>{item.title}</span></Link>; })}
        <button type="button" className={itemClass(moreActive || open)} aria-expanded={open} aria-haspopup="dialog" onClick={() => changeOpen(true)}><Grid2X2 aria-hidden="true" className="size-6"/><span>Więcej</span></button>
      </div>
    </nav>
    <Dialog open={open} onOpenChange={changeOpen}><DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-lg"><DialogTitle>Twój Manager</DialogTitle><DialogDescription>Wybierz moduł</DialogDescription><ModuleTiles compact onNavigate={() => setOpen(false)}/></DialogContent></Dialog>
  </>;
}
