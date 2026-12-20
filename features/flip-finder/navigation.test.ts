import { test } from "node:test";
import assert from "node:assert/strict";
import { finderDealHref, finderReturnHref, openFinderPreviewHistory } from "./navigation.ts";

test("return link retains exact filter and drops unrelated/deep-link parameters", () => {
 const link = new URL(finderDealHref("listing/1", "filter 2"), "https://manager.invalid");
 assert.equal(link.pathname, "/deals/listing%2F1");
 const back = finderReturnHref(link.searchParams.get("returnTo"));
 assert.equal(new URL(back, link).searchParams.get("activeFilter"), "filter 2");
 assert.equal(new URL(back, link).searchParams.get("restoreFinder"), "1");
 assert.equal(finderReturnHref("/flip-finder?listing=old&activeFilter=a"), "/flip-finder?restoreFinder=1&activeFilter=a");
 for (const value of ["https://evil.test/flip-finder", "//evil.test", "/rentals", "javascript:alert(1)", ["/flip-finder"], undefined]) assert.equal(finderReturnHref(value), "/flip-finder");
});

test("preview consumes a history step on close, preserves router state and disposes listener", () => {
 const target = new EventTarget();
 let backs = 0, closed = 0;
 const history = { state: { __NA: true, tree: "router-tree" } as Record<string, unknown>, pushState(state: Record<string, unknown>) { this.state = state; }, back() { backs++; this.state = { __NA: true, tree: "router-tree" }; target.dispatchEvent(new Event("popstate")); } };
 Object.assign(target, { history });
 const entry = openFinderPreviewHistory(() => closed++, target as unknown as Window);
 assert.equal(history.state.tree, "router-tree");
 assert.equal(history.state.__NA, true);
 entry.close();
 assert.equal(backs, 1);
 assert.equal(closed, 1);
 entry.dispose();
 target.dispatchEvent(new Event("popstate"));
 assert.equal(closed, 1);
});
