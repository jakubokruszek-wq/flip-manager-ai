import assert from "node:assert/strict";
import test, { mock } from "node:test";

type QueryResult = { data: unknown; error: null | { message: string } };

const state = {
  listingUpsertCalls: 0,
  mobile: false,
  priorDescription: null as string | null,
  priorPrice: 439000 as number | null,
  priorArea: 50,
  priorImages: ["https://storage.test/original.jpg"],
  listingUpdates: [] as Array<Record<string, unknown>>,
  metadataUpsertPayloads: [] as Array<Record<string, unknown>>,
  reconciliationInputs: [] as Array<Record<string, unknown>>,
};

class Query {
  private readonly table: string;
  private operation: "select" | "insert" | "update" | "upsert" = "select";
  private filters: Array<[string, unknown]> = [];
  private payload: Record<string, unknown> | null = null;

  constructor(table: string) {
    this.table = table;
  }

  select() { return this; }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this; }
  filter(column: string, _operator: string, value: unknown) { this.filters.push([column, value]); return this; }
  order() { return this; }
  limit() { return this; }
  maybeSingle() { return Promise.resolve(this.result("maybeSingle")); }
  single() { return Promise.resolve(this.result("single")); }
  insert(payload: Record<string, unknown>) { this.operation = "insert"; this.payload = payload; return this; }
  update(payload: Record<string, unknown>) { this.operation = "update"; this.payload = payload; if(this.table === "listings") state.listingUpdates.push(payload); return this; }
  upsert(payload: Record<string, unknown>) {
    this.operation = "upsert";
    this.payload = payload;
    if (this.table === "listings") state.listingUpsertCalls += 1;
    if (this.table === "listing_source_metadata") state.metadataUpsertPayloads.push(payload);
    return this;
  }

  then(resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) {
    return Promise.resolve(this.result("then")).then(resolve, reject);
  }

  private result(terminal: string): QueryResult {
    if (state.mobile && this.table === "listings" && this.operation === "select") return { data: { id: "legacy-listing", price: state.priorPrice, area: state.priorArea, rooms: 2, address: "Existing address", description: state.priorDescription, images: state.priorImages }, error: null };
    if (state.mobile && this.table === "listings" && this.operation === "update") return { data: { id: "legacy-listing" }, error: null };
    if (this.table === "collector_imports" && this.operation === "select") return { data: null, error: null };
    if (this.table === "collector_imports" && this.operation === "insert" && terminal === "single") return { data: { id: "import-1", listing_id: null, status: "received" }, error: null };
    if (this.table === "listings" && this.operation === "select") return { data: null, error: null };
    if (this.table === "listing_source_metadata" && this.operation === "select") {
      const hasPostIdFilter = this.filters.some(([column, value]) => column === "metadata->>postId" && value === "4486483384955652");
      return { data: hasPostIdFilter ? [{ listing_id: "legacy-listing" }] : terminal === "maybeSingle" ? null : [], error: null };
    }
    return { data: null, error: null };
  }
}

const adminClient = { from: (table: string) => new Query(table) };

mock.module("@/lib/supabase/admin", { namedExports: { createAdminClient: () => adminClient } });
mock.module("@/features/flip-finder/filter-evaluation", { namedExports: { evaluateCanonicalListingDecision: () => ({ bucket: "REJECTED", reasons: [], missingFields: [], hardRejectReasons: [] }) } });
mock.module("@/features/flip-finder/server/canonical-reconciliation", { namedExports: { reconcileCanonicalListingDecision: async (input: Record<string, unknown>) => { state.reconciliationInputs.push(input); } } });
mock.module("@/features/flip-finder/server/search-filters", { namedExports: { getActiveSearchFiltersForSource: async () => [{ id: "filter-1" }] } });
mock.module("@/features/facebook-watcher/facebook-intent", { namedExports: { resolveFacebookListingIntent: () => ({ intent: "SELL_PROPERTY" }) } });
mock.module("@/features/facebook-watcher/search-quality", { namedExports: { classifyFacebookAvailability: () => "ACTIVE", classifyFacebookPropertyType: () => "APARTMENT" } });

const { importFacebookCollectorPayload, expandedMobilePostText } = await import("./facebook-import.ts");

test("collector reuses a legacy listing found by canonical Facebook post metadata", async () => {
  state.listingUpsertCalls = 0;
  state.metadataUpsertPayloads = [];
  state.reconciliationInputs = [];

  const result = await importFacebookCollectorPayload("device-1", "import-1", {
    sourcePostUrl: "https://www.facebook.com/groups/new-route/posts/4486483384955652?utm_source=feed",
    title: "Mieszkanie na sprzedaż",
    content: "Pełny opis oferty",
    price: 439000,
    area: 50,
    rooms: 2,
    location: "Łódź",
    imageUrls: [],
    collectedAt: "2026-09-27T20:00:00.000Z",
  });

  assert.equal(result.status, "updated");
  assert.equal(result.listingId, "legacy-listing");
  assert.equal(state.listingUpsertCalls, 0, "a canonical post match must not create another listings row");
  assert.equal(state.metadataUpsertPayloads[0]?.listing_id, "legacy-listing");
  assert.equal(state.reconciliationInputs.length, 1);
  assert.equal(state.reconciliationInputs[0]?.matchOrigin, "collector_import");
  assert.equal(state.reconciliationInputs[0]?.matchedAt, "2026-09-27T20:00:00.000Z", "canonical reconciliation must use the time the post was collected, not import processing time");
});

test("mobile snapshot adds bound photos without replacing authoritative fields or filter decisions", async () => {
  state.mobile = true; state.listingUpdates = []; state.reconciliationInputs = [];
  try {
    const result = await importFacebookCollectorPayload("device-1", "mobile-1", {
      sourcePostUrl: "https://www.facebook.com/groups/new-route/posts/4486483384955652/",
      title: "Oferta z Facebooka", content: null, price: 1, area: 1, rooms: 1, location: null,
      imageUrls: ["https://storage.test/crop.jpg"],
    }, { mobileSnapshot: true });
    assert.equal(result.listingId, "legacy-listing");
    const saved = state.listingUpdates[0];
    assert.equal(saved.price, 439000);assert.equal(saved.area, 50);assert.equal(saved.address, "Existing address");
    assert.equal("title" in saved, false);assert.equal("description" in saved, false);
    assert.deepEqual(saved.images,["https://storage.test/original.jpg","https://storage.test/crop.jpg"]);
    assert.equal(state.reconciliationInputs.length,0,"a typed snapshot cannot reject a richer existing listing");
  } finally { state.mobile = false; }
});

test("recovered property photo precedes a previously saved text preview", async () => {
  const preview = 'https://storage.test/storage/v1/object/public/facebook-watcher-images/android-text/device/post/preview.jpg';
  state.mobile = true; state.priorImages = [preview]; state.listingUpdates = [];
  try {
    await importFacebookCollectorPayload('device-1', 'recovered-photo', {
      sourcePostUrl: 'https://www.facebook.com/groups/new-route/posts/4486483384955652/',
      title: 'Oferta z Facebooka', content: null, imageUrls: ['https://storage.test/room.jpg'],
    }, { mobileSnapshot: true });
    assert.deepEqual(state.listingUpdates[0].images, ['https://storage.test/room.jpg', preview]);
    assert.equal(state.listingUpdates[0].price, 439000);
  } finally { state.mobile = false; state.priorImages = ['https://storage.test/original.jpg']; }
});

test("validated Android sale evidence is stored as a classifier sidecar, without fabricated post content",async()=>{
 state.mobile=true;state.metadataUpsertPayloads=[];
 try{
  await importFacebookCollectorPayload("device-1","sale-confirmed",{
   sourcePostUrl:"https://www.facebook.com/groups/new-route/posts/4486483384955652/",title:"Oferta z Facebooka",content:null,
   price:439000,area:50,rooms:2,imageUrls:["https://storage.test/text-poster.jpg"],
  },{mobileSnapshot:true,mobileSaleConfirmed:true});
  const metadata=state.metadataUpsertPayloads[0].metadata as Record<string,unknown>;
  assert.equal(metadata.androidSaleConfirmed,true);assert.equal(metadata.listingIntent,"SELL_PROPERTY");
  assert.equal(metadata.intentSource,"ANDROID_TYPED_CLASSIFIER");assert.equal("postText" in metadata,false);
 }finally{state.mobile=false;}
});

test("Android source text fills an empty description while old packets and later short text preserve existing data",async()=>{
 state.mobile=true;
 try{
  const payload={sourcePostUrl:"https://www.facebook.com/groups/new-route/posts/4486483384955652/",title:"Oferta z Facebooka",price:339000,area:42.42,rooms:2,imageUrls:["https://storage.test/new.jpg"]};
  for(const [previous,incoming,expected] of [[null,"NA SPRZEDAŻ: 339.000 do negocjacji","NA SPRZEDAŻ: 339.000 do negocjacji"],["Pełny zachowany opis",null,"Pełny zachowany opis"],["Pełny zachowany opis","krótki opis","Pełny zachowany opis"]]){
   state.priorDescription=previous;state.listingUpdates=[];
   await importFacebookCollectorPayload("device-1","text-test-"+String(previous)+String(incoming),{...payload,content:incoming},{mobileSnapshot:true,mobileSaleConfirmed:true});
   assert.equal(state.listingUpdates.at(-1)?.description ?? previous,expected);
   assert.equal(state.listingUpdates.at(-1)?.price,439000);
  }
 }finally{state.mobile=false;state.priorDescription=null;}
});

test("late Android price fills both asking price and unit price without losing description",async()=>{
 state.mobile=true;state.priorPrice=null;state.priorArea=42.42;state.priorDescription="Zachowany opis";state.listingUpdates=[];
 try{
  await importFacebookCollectorPayload("device-1","retkinia-price",{sourcePostUrl:"https://www.facebook.com/groups/new-route/posts/4486483384955652/",title:"Oferta z Facebooka",content:null,price:339000,area:42.42,rooms:2,imageUrls:["https://storage.test/new.jpg"]},{mobileSnapshot:true,mobileSaleConfirmed:true});
  assert.equal(state.listingUpdates.at(-1)?.price,339000);assert.equal(state.listingUpdates.at(-1)?.price_per_sqm,7991.51);assert.equal("description" in state.listingUpdates.at(-1)!,false);
 }finally{state.mobile=false;state.priorPrice=439000;state.priorArea=50;state.priorDescription=null;}
});

test("expanded mobile text preserves richer and conflicting descriptions", () => {
  const opening = "Na sprzedaż mieszkanie w Łodzi przy ulicy Olsztyńskiej, 57 m².";
  const full = opening + " Trzy pokoje, pierwsze piętro w bloku. Cena 380000 zł.";
  assert.equal(expandedMobilePostText(opening + "… Zobacz więcej", full), full);
  assert.equal(expandedMobilePostText(opening + "...", full), full);
  assert.equal(expandedMobilePostText(full, opening), null);
  assert.equal(expandedMobilePostText(full, null), null);
  assert.equal(expandedMobilePostText(opening, "Inne mieszkanie w innej lokalizacji i zupełnie inny autor. ".repeat(3)), null);
  assert.equal(expandedMobilePostText("Na sprzedaż…", full), null);
  assert.equal(expandedMobilePostText(null, full), full);
  assert.equal(expandedMobilePostText(full, full), null);
});

test("same-post expanded text upgrades a truncated mobile description without changing price or decisions", async () => {
  const opening = "Na sprzedaż mieszkanie w Łodzi przy ulicy Olsztyńskiej, 57 m².";
  const full = opening + " Trzy pokoje, pierwsze piętro w bloku. Cena 380000 zł.";
  state.mobile = true; state.priorDescription = opening + "…"; state.listingUpdates = []; state.reconciliationInputs = [];
  try {
    await importFacebookCollectorPayload("device-1", "expanded-post", {
      sourcePostUrl: "https://www.facebook.com/groups/new-route/posts/4486483384955652/",
      title: "Oferta z Facebooka", content: full, price: 380000, area: 57, imageUrls: [],
    }, { mobileSnapshot: true });
    assert.equal(state.listingUpdates[0].description, full);
    assert.equal(state.listingUpdates[0].price, state.priorPrice);
    assert.equal(state.listingUpdates[0].area, state.priorArea);
    assert.equal(state.reconciliationInputs.length, 0);
  } finally { state.mobile = false; state.priorDescription = null; }
});
