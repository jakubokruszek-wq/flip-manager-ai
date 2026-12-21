import { House } from "lucide-react";
import { getModuleById, modules } from "./modules.ts";
import type { FeatureId } from "@/types";
import type { NavItem, NavSection } from "@/types/navigation";

export const workingNavigationIds = [
  "properties",
  "dashboard",
  "deals",
  "facebookWatcher",
  "priceRadar",
  "calendar",
  "rentals",
  "sms",
  "settings",
] as const satisfies readonly FeatureId[];

export const hiddenNavigationIds = modules
  .map((module) => module.id)
  .filter((id) => !workingNavigationIds.includes(id as (typeof workingNavigationIds)[number]));

export const homeNavigationItem: NavItem = { title: "Start", href: "/dashboard", icon: House };
export const workingNavigationItems: NavItem[] = [homeNavigationItem, ...workingNavigationIds.map(toNavigationItem)];
export const mobileShortcutItems = [homeNavigationItem, { ...toNavigationItem("deals"), title: "Finder" }, { ...toNavigationItem("facebookWatcher"), title: "Watcher" }];

export const mobileNavigationItems = workingNavigationItems.filter(item => item.href !== "/settings");
export const navigationSections: NavSection[] = [
  { label: "Praca", items: mobileNavigationItems },
  { label: "System", items: [toNavigationItem("settings")] },
];

export function isNavigationItemActive(pathname: string, href: string | undefined): boolean {
  return Boolean(href && (pathname === href || pathname.startsWith(`${href}/`) || (href === "/flip-finder" && pathname.startsWith("/deals/"))));
}

function toNavigationItem(id: (typeof workingNavigationIds)[number]): NavItem {
  const definition = getModuleById(id);
  if (!definition) throw new Error(`Brak konfiguracji modułu nawigacji: ${id}`);
  return { title: definition.title, href: definition.href, icon: definition.icon };
}
