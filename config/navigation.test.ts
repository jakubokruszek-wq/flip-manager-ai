import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { getModuleTitle } from "./modules.ts";
import {
  hiddenNavigationIds,
  isNavigationItemActive,
  navigationSections,
  workingNavigationItems,
  mobileShortcutItems,
} from "./navigation.ts";

const routeFiles = new Map([
  ["/dashboard", "app/(app)/dashboard/page.tsx"],
  ["/rentals", "app/(app)/rentals/page.tsx"],
  ["/investments", "app/(app)/investments/page.tsx"],
  ["/properties", "app/(app)/properties/page.tsx"],
  ["/flip-finder", "app/(app)/flip-finder/page.tsx"],
  ["/facebook-watcher", "app/(app)/facebook-watcher/page.tsx"],
  ["/price-radar", "app/(app)/price-radar/page.tsx"],
  ["/calendar", "app/(app)/calendar/page.tsx"],
  ["/sms", "app/(app)/sms/page.tsx"],
  ["/settings", "app/(app)/settings/page.tsx"],
]);

test("every active navigation item points to an existing App Router page", () => {
  for (const item of workingNavigationItems) {
    assert.ok(item.href, `${item.title} has no href`);
    const routeFile = routeFiles.get(item.href);
    assert.ok(routeFile, `${item.href} is missing from the audited route registry`);
    assert.equal(existsSync(routeFile), true, `${item.href} would render as 404`);
  }
});

test("placeholder modules are hidden from active navigation", () => {
  assert.deepEqual(hiddenNavigationIds.sort(), ["ai", "crm", "documents", "market", "renovations"]);
  const activeTitles = new Set(workingNavigationItems.map((item) => item.title));
  for (const title of ["Analiza AI", "CRM", "Dokumenty", "Rynek", "Remonty"]) {
    assert.equal(activeTitles.has(title), false);
  }
  assert.ok(activeTitles.has("Radar transakcji RCN"));
  assert.ok(activeTitles.has("Kalendarz"));
});

test("all modules stay in navigation while the phone uses three clear shortcuts", () => {
  const desktopItems = navigationSections.flatMap((section) => section.items);
  assert.deepEqual(desktopItems.map((item) => item.href), workingNavigationItems.map((item) => item.href));
  const mobileSource = readFileSync("components/layout/mobile-bottom-nav.tsx", "utf8");
  assert.match(mobileSource, /mobileShortcutItems\.map/);
  assert.deepEqual(mobileShortcutItems.map(item => item.title), ["Start", "Finder", "Watcher"]);
});

test("active state matches exact and nested routes without activating Dashboard globally", () => {
  assert.equal(isNavigationItemActive("/flip-finder", "/flip-finder"), true);
  assert.equal(isNavigationItemActive("/properties/new", "/properties"), true);
  assert.equal(isNavigationItemActive("/facebook-watcher/groups", "/facebook-watcher"), true);
  assert.equal(isNavigationItemActive("/price-radar", "/price-radar"), true);
  assert.equal(isNavigationItemActive("/calendar", "/calendar"), true);
  assert.equal(isNavigationItemActive("/settings/alerts", "/settings"), true);
  assert.equal(isNavigationItemActive("/properties", "/dashboard"), false);
});

test("nested pages receive the correct top navigation title", () => {
  assert.equal(getModuleTitle("/dashboard"), "Start");
  assert.equal(getModuleTitle("/unknown"), "Inwestycje");
  assert.equal(getModuleTitle("/properties/new"), "Nieruchomości");
  assert.equal(getModuleTitle("/facebook-watcher/groups"), "Facebook Watcher");
  assert.equal(getModuleTitle("/flip-finder/filters/new"), "Flip Finder");
  assert.equal(getModuleTitle("/price-radar"), "Radar transakcji RCN");
  assert.equal(getModuleTitle("/calendar"), "Kalendarz");
});
