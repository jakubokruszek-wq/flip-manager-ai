import assert from "node:assert/strict";
import test from "node:test";
import { finderTopCandidates, finderTopPayload, parseFinderPushPreferences } from "./finder-top.ts";
import type { FilterResult } from "../flip-finder/results.ts";
const filterId = "11111111-1111-4111-8111-111111111111";
const row = { id: "22222222-2222-4222-8222-222222222222", isActive: true, decisionBucket: "MATCHED", lifecycleStatus: "ACTIVE", opportunityPriority: "TOP", opportunityScore: 90, price: 250000, area: 40, estimatedProfit: 55000, estimatedRoi: 20, marketDiscountPct: 20, economicsConfidence: "MEDIUM", dataConfidence: "HIGH", arvConfidence: "MEDIUM", compCount: 6, city: "Łódź" } as FilterResult;
test("TOP uses current Finder eligibility; incomplete, rejected and unverified offers cannot notify", () => {
 assert.equal(finderTopCandidates([row], filterId).length, 1);
 for (const change of [{ isActive: false }, {decisionBucket:"REVIEW"}, {manualDecision:"REJECTED"}, {lifecycleStatus:"STALE"}, {price:null}, {price:0}, {sourceConflict:true}, {verificationStale:true}, {arvConfidence:"LOW"}, {dataConfidence:"LOW"}, {economicsConfidence:"LOW"}, {estimatedProfit:-1}, {estimatedRoi:9}, {marketDiscountPct:0}, {compCount:2}, {opportunityPriority:"GOOD"}]) assert.equal(finderTopCandidates([{...row,...change} as FilterResult],filterId).length,0, JSON.stringify(change));
});
test("canonical aliases deduplicate linked publications; push opens the correct Finder and stable tag", () => {
 const [candidate] = finderTopCandidates([{...row, identityGroupId:"group1", linkedListings:[{id:row.id},{id:"member"}]} as FilterResult],filterId);
 assert.deepEqual(candidate.aliases,["group:group1",`listing:${row.id}`,"listing:member"]);
 const payload = finderTopPayload(candidate,"event1","drop");
 const url = new URL(payload.data.url,"https://manager.invalid");
 assert.equal(url.searchParams.get("activeFilter"),filterId); assert.equal(url.searchParams.get("listing"),row.id);
 assert.equal(payload.tag,"finder-top:event1"); assert.match(payload.body,/Szac. ROI/); assert.match(payload.title,/Obniżka TOP/);
});
test("preferences require real filters and bounded per-device settings", () => {
 assert.deepEqual(parseFinderPushPreferences({filterIds:[filterId]}),{filterIds:[filterId],dailyLimit:3,priceDrops:true,dropPercent:5,notificationRule:"top"});
 for(const value of [{filterIds:[]},{filterIds:[filterId,filterId]},{filterIds:["bad"]},{filterIds:[filterId],dailyLimit:0},{filterIds:[filterId],dailyLimit:11},{filterIds:[filterId],dropPercent:0},{filterIds:[filterId],priceDrops:"yes"}]) assert.throws(()=>parseFinderPushPreferences(value));
});
