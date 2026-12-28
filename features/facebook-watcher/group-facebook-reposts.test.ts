import assert from "node:assert/strict";
import test from "node:test";
import { groupFacebookReposts, stackFacebookCards } from "./group-facebook-reposts.ts";
import type { FacebookWatcherListing } from "./types.ts";
const image=(post:string,hash="a".repeat(64))=>`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${post}/${hash}.jpg`;
const item=(id:string,patch:Partial<FacebookWatcherListing>={})=>({listingId:id,source:"facebook",price:300000,area:50,rooms:2,floor:2,city:"Łódź",district:null,neighborhood:null,street:null,workflowStatus:"review",status:"active",groupName:id,sourcePostUrl:`https://facebook.com/groups/${id}/posts/123456/`,originalUrl:null,images:[image(id)],...patch} as FacebookWatcherListing);

test("matching uploaded bytes and parameters group reposts without mutating records or combining post-bound photos",()=>{
  const first=item("123456"),second=item("234567",{images:[image("234567"),image("234567","b".repeat(64))]});
  const before=structuredClone([first,second]);const result=groupFacebookReposts([first,second]);
  assert.equal(result.length,1);assert.equal(result[0].relatedPosts?.length,2);
  assert.deepEqual(result[0].images,first.images);assert.deepEqual([first,second],before);
  assert.deepEqual(result[0].relatedPosts?.map(post=>post.listingId),[first.listingId,second.listingId]);
});
test("equal price and area alone never hide another post",()=>{
  assert.equal(groupFacebookReposts([item("123456"),item("234567",{images:[image("234567","b".repeat(64))]})]).length,2);
});
test("different property facts remain separate even with a reused photograph",()=>{
  for(const patch of [{price:310000},{area:51},{rooms:3},{street:"Inna"},{status:"removed"}]){
    const first=item("123456",{street:"Rojna"}),second=item("234567",{street:"Rojna",...patch});
    assert.equal(groupFacebookReposts([first,second]).length,2,JSON.stringify(patch));
  }
});
test("arbitrary image filenames, shared placeholders and wholly missing facts cannot group offers",()=>{
  for(const patch of [{images:["https://cdn.test/same.jpg"]},{images:[]},{price:null,area:null,rooms:null,street:null},{area:null,images:[]}]) assert.equal(groupFacebookReposts([item("123456",patch),item("234567",patch)]).length,2);
});

test("three groups with recompressed photos and identical detailed own text render once with all source links",()=>{
  const description="Sprzedam bezpośrednio mieszkanie na Bałutach przy ulicy Rojnej w Łodzi. Dwa ustawne pokoje, oddzielna kuchnia, balkon i piwnica. Lokal dostępny od zaraz, po generalnym remoncie instalacji, podłóg oraz ścian. Cena obejmuje całe wyposażenie widoczne na zdjęciach.";
  const posts=["123456","234567","345678"].map((id,i)=>item(id,{description:i===1?description.replaceAll(" ","  "):description,street:"Rojna",images:[image(id,String(i+1).repeat(64))]}));
  const before=structuredClone(posts);
  const grouped=groupFacebookReposts(posts);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].relatedPosts?.length,3);
  assert.deepEqual(grouped[0].relatedPosts?.map(p=>p.groupName),posts.map(p=>p.groupName));
  assert.deepEqual(posts,before,"source offers and group links remain unchanged");
  assert.deepEqual(grouped[0].images,posts[0].images,"photos remain bound to their own post");
  assert.equal(groupFacebookReposts([posts[0],{...posts[1],rooms:3}]).length,2);
  assert.equal(groupFacebookReposts([posts[0],{...posts[1],description:"Sprzedam inne mieszkanie przy Rojnej, dwa pokoje, inny rozkład i inne wyposażenie."}]).length,2);
});

test("every member's photograph participates in detecting another publication",()=>{
  const a=item("123456");
  const b=item("234567",{images:[image("234567"),image("234567","b".repeat(64))]});
  const c=item("345678",{images:[image("345678","b".repeat(64))]});
  assert.equal(groupFacebookReposts([a,b,c])[0].relatedPosts?.length,3);
});

test("short shared boilerplate and unknown location cannot join distinct homes",()=>{
  const description="Sprzedam mieszkanie. Zapraszam do kontaktu.";
  assert.equal(groupFacebookReposts([item("123456",{description}),item("234567",{description,images:[]})]).length,2);
});

test("real Android snapshot shape: null descriptions/city/rooms and recompressed photos form a clearly possible group",()=>{
  const snapshots=["2391919654676416","29887029747566186","3001324956895261","1720514219592972"].map((id,i)=>item(id,{title:"Oferta z Facebooka",price:699000,area:75,description:null,city:null,rooms:null,floor:null,street:i===2?"Dębowej w ŁODZI Na sprzedaż przestronne":"Dębowej",images:[image(id,String(i+1).repeat(64))]}));
  const grouped=groupFacebookReposts(snapshots);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].relatedPosts?.length,4);
  assert.equal(grouped[0].relatedPostMatch,"possible","matching parameters are never presented as confirmed image identity");
  assert.deepEqual(snapshots.map(i=>i.relatedPosts),[undefined,undefined,undefined,undefined]);
});

test("precise fractional area, price and rooms group location-free Android snapshots as possible",()=>{
  const snapshots=["123456","234567","345678"].map((id,i)=>item(id,{price:337500,area:48.24,rooms:3,city:null,description:null,images:[image(id,String(i+1).repeat(64))]}));
  const grouped=groupFacebookReposts(snapshots);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].relatedPostMatch,"possible");
  assert.equal(grouped[0].relatedPosts?.length,3);
  assert.equal(grouped[0].city,null);assert.equal(grouped[0].street,null);
  const located=snapshots.map(p=>({...p,street:"Rojna"}));
  const possible=groupFacebookReposts(located);
  assert.equal(possible.length,1);
  assert.equal(possible[0].relatedPostMatch,"possible");
  assert.equal(groupFacebookReposts([located[0],{...located[1],rooms:2}]).length,2);
  assert.equal(groupFacebookReposts([located[0],{...located[1],workflowStatus:"crm"}]).length,2);
});


test("verified pair with integer area and no location forms one confirmed card without deleting sources",()=>{
 const posts=["123456","234567"].map((id,i)=>item(id,{price:299000,area:60,rooms:3,city:null,street:null,description:null,confirmedDuplicateGroupId:"verified-pair",images:[image(id,String(i+1).repeat(64))]}));
 const grouped=groupFacebookReposts(posts);assert.equal(grouped.length,1);assert.equal(grouped[0].relatedPosts?.length,2);assert.equal(grouped[0].relatedPostMatch,"confirmed");
 assert.equal(groupFacebookReposts([posts[0],{...posts[1],price:999000}]).length,2,"a key never overrides conflicting facts");
});

test("small description edits do not split a verified long repost",()=>{
  const description="Sprzedam bezpośrednio mieszkanie na Bałutach przy ulicy Rojnej w Łodzi. Dwa ustawne pokoje, oddzielna kuchnia, balkon i piwnica. Lokal dostępny od zaraz, po generalnym remoncie instalacji, podłóg oraz ścian. Cena obejmuje całe wyposażenie widoczne na zdjęciach.";
  const first=item("123456",{description,street:"Rojna",images:[image("123456","a".repeat(64))]});
  const second=item("234567",{description:description.replace("oddzielna kuchnia","osobna kuchnia"),street:"Rojna",images:[image("234567","b".repeat(64))]});
  const grouped=groupFacebookReposts([first,second]);
  assert.equal(grouped.length,1);assert.equal(grouped[0].relatedPostMatch,"confirmed");
});

test("integer area or absent rooms or conflicting price never create a location-free candidate",()=>{
  const first=item("123456",{price:337500,area:48.24,rooms:3,city:null,description:null,images:[]});
  for(const patch of [{area:48},{rooms:null},{price:337600},{street:"Other"}]){
    const second=item("234567",{...first,...patch,listingId:"234567"});
    assert.equal(groupFacebookReposts([first,second]).length,2,JSON.stringify(patch));
  }
});

test("same uploaded photo with matching price and missing area groups safely",()=>{
 const first=item("123456",{price:408000,area:null,rooms:null,city:null,street:"Retkinia"});
 const second=item("234567",{price:408000,area:null,rooms:null,city:null,street:"Retkinia",images:[image("234567")]});
 const grouped=groupFacebookReposts([first,second]);
 assert.equal(grouped.length,1);assert.equal(grouped[0].relatedPosts?.length,2);
 assert.equal(grouped[0].relatedPostMatch,"confirmed");
 assert.equal(groupFacebookReposts([first,{...second,price:409000}]).length,2);
 assert.equal(groupFacebookReposts([first,{...second,images:[image("234567","b".repeat(64))]}]).length,2);
});

test("verified identical uploaded photo groups across review and CRM while preserving original statuses",()=>{
 const a=item("123456",{workflowStatus:"review",street:"Rojna"});
 const b=item("234567",{workflowStatus:"crm",street:"Rojna"});
 const grouped=groupFacebookReposts([a,b]);
 assert.equal(grouped.length,1);
 assert.equal(grouped[0].relatedPostMatch,"confirmed");
 assert.equal(grouped[0].relatedPosts?.length,2);
 assert.equal(a.workflowStatus,"review");assert.equal(b.workflowStatus,"crm");
});

test("third repost discovered by photo belonging only to second publication despite different OCR area",()=>{
 const a=item("111111",{price:408000,area:null,rooms:null,street:"Retkinia",images:[image("111111","a".repeat(64))]});
 const b=item("222222",{price:408000,area:null,rooms:null,street:"Retkinia",images:[image("222222","a".repeat(64)),image("222222","b".repeat(64))]});
 const c=item("333333",{price:408000,area:null,rooms:null,street:"Retkinia",images:[image("333333","b".repeat(64))]});
 const grouped=groupFacebookReposts([a,b,c]);
 assert.equal(grouped.length,1);assert.equal(grouped[0].relatedPosts?.length,3);
});

test("a photo chain cannot override conflicting city, district, neighborhood or floor", () => {
  for (const conflict of [{ city: "Warszawa" }, { district: "Widzew" }, { neighborhood: "Stoki" }, { floor: 7 }]) {
    const a = item("111111", { area: null, price: 408000, street: "Rojna", city: "Łódź", district: "Bałuty", neighborhood: "Teofilów", floor: 2, images: [image("111111", "a".repeat(64))] });
    const missing = Object.fromEntries(Object.keys(conflict).map(key => [key, null]));
    const b = item("222222", { ...a, ...missing, listingId: "222222", images: [image("222222", "a".repeat(64)), image("222222", "b".repeat(64))] });
    const c = item("333333", { ...b, ...conflict, listingId: "333333", images: [image("333333", "b".repeat(64))] });
    assert.equal(groupFacebookReposts([a, b, c]).length, 2, JSON.stringify(conflict));
  }
});

test("photo-only Android bathroom pair stays one possible group without inventing price or area", () => {
 const first=item("2341358629602565",{price:null,area:null,rooms:2,city:null,floor:null,description:null,images:[image("2341358629602565","0".repeat(64))]});
 const second=item("2246154092973037",{...first,listingId:"second",images:[image("2246154092973037","7".repeat(64)),image("2246154092973037","0".repeat(64))]});
 const before=structuredClone([first,second]); const grouped=groupFacebookReposts([first,second]);
 assert.equal(grouped.length,1); assert.equal(grouped[0].relatedPostMatch,"possible");
 assert.equal(grouped[0].relatedPosts?.length,2);assert.equal(grouped[0].price,null);assert.equal(grouped[0].area,null);
 assert.deepEqual(grouped[0].images,first.images);assert.deepEqual([first,second],before);
});
test("photo-only candidates reject missing corroboration, contradictions, generic CDN images and independent decisions", () => {
 const first=item("111111",{price:null,area:null,rooms:2,city:null,floor:null,description:null});
 for(const patch of [{rooms:null},{rooms:3},{workflowStatus:"crm" as const},{status:"removed"},{lifecycleStatus:"ARCHIVED"},{description:"Inne mieszkanie"},{images:["https://cdn.example/same.jpg"]}]) {
  const other=item("222222",{...first,listingId:"second",images:[image("222222")],...patch});
  assert.equal(groupFacebookReposts([first,other]).length,2,JSON.stringify(patch));
 }
 assert.equal(groupFacebookReposts([{...first,street:"Rojna"},item("222222",{...first,listingId:"other",street:"Inna"})]).length,2);
 const noRooms={...first,rooms:null};assert.equal(groupFacebookReposts([noRooms,{...noRooms,listingId:"other"}]).length,2);
});
test("sparse photo chains cannot hide an offer that shares no photograph with the first member", () => {
 const first=item("111111",{price:null,area:null,rooms:2,city:null,description:null,images:[image("111111","a".repeat(64))]});
 const bridge=item("222222",{...first,listingId:"bridge",images:[image("222222","a".repeat(64)),image("222222","b".repeat(64))]});
 const last=item("333333",{...first,listingId:"last",images:[image("333333","b".repeat(64))]});
 assert.equal(groupFacebookReposts([first,bridge,last]).length,2);
});

test("real incomplete reposts with integer area or missing room count share a single candidate card", () => {
 for(const patch of [{price:null,area:64,rooms:3,street:"Polesie, Maczka 6A"},{price:null,area:31.56,rooms:null,street:null},{price:null,area:30,rooms:null,street:null}]){
  const a=item("123456",{...patch,description:null}), b=item("234567",{...patch,description:null});
  const before=structuredClone([a,b]), grouped=groupFacebookReposts([a,b]); assert.equal(grouped.length,1);assert.equal(grouped[0].relatedPostMatch,"possible");assert.deepEqual([a,b],before);
 }
});
test("incomplete photo grouping rejects contradictory facts, workflow and unsupported photos",()=>{
 const a=item("123456",{price:null,area:64,rooms:3,street:"Polesie, Maczka 6A",description:null});
 for(const patch of [{area:65},{rooms:2},{floor:1},{street:"Maczka 9"},{workflowStatus:"crm" as const},{images:[image("234567","b".repeat(64))]},{lifecycleStatus:"ARCHIVED"}])assert.equal(groupFacebookReposts([a,item("234567",{...a,listingId:"234567",...patch})]).length,2,JSON.stringify(patch));
 const sparse={price:null,area:null,rooms:null,street:null,description:null};assert.equal(groupFacebookReposts([item("123456",sparse),item("234567",sparse)]).length,2);
});

test("photo URL parsing is bounded per grouping pass and never stays stale across edited inputs",context=>{
 const NativeURL=globalThis.URL;let parses=0;
 context.mock.method(globalThis,"URL",class extends NativeURL{constructor(input:string|URL,base?:string|URL){parses++;super(input,base);}});
 const records=Array.from({length:120},(_,i)=>({...item(String(900000+i)),price:215000,area:33.5,rooms:null,street:null,description:null,images:[`https://p.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${900000+i}/${i.toString(16).padStart(64,"0")}.jpg`]}));
 assert.equal(groupFacebookReposts(records).length,120);assert.ok(parses<=records.length*3,`${parses} URL parses`);
 const pair=[records[0],{...records[1],images:[records[0].images[0]]}];assert.equal(groupFacebookReposts(pair).length,1);
 pair[1].images[0]=records[2].images[0];assert.equal(groupFacebookReposts(pair).length,2);
});

test("similar sparse cards stay individually accessible, including deep links",()=>{
  const cards=Array.from({length:11},(_,i)=>item(String(i),{price:380000,area:57,rooms:null}));
  const {leaders,more}=stackFacebookCards(cards);
  assert.deepEqual(leaders,[cards[0]]);
  assert.deepEqual(more.get("0"),cards.slice(1));
  assert.ok(stackFacebookCards(cards,"8").leaders.includes(cards[8]));
  assert.equal(cards[0].relatedPosts,undefined);
});
test("unknown facts cannot bridge conflicting homes or decisions",()=>{
  const cards=[item("a",{floor:null}),item("b"),item("c",{floor:3}),item("d",{workflowStatus:"rejected"})];
  assert.deepEqual(stackFacebookCards(cards).leaders.map(x=>x.listingId),["a","c","d"]);
  const sparse=["x","y"].map(id=>item(id,{price:null,area:51.41,district:"Bałuty"}));
  assert.equal(stackFacebookCards(sparse).leaders.length,1);
  assert.equal(stackFacebookCards(sparse.map(x=>({...x,district:null}))).leaders.length,2);
});
