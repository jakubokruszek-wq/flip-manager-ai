const test=require('node:test'),assert=require('node:assert/strict');
require('../../../../../../extensions/facebook-collector/collector-core.js');const core=globalThis.FlipFacebookCollectorCore,preview=require('../../main/extension/desktop-preview.js'),exact=require('../../main/extension/review-post.js').exact,api=require('../../main/extension/review-images.js');
const group='lodzsprzedazzakupwynajem',id='550000000000091',link=`https://www.facebook.com/groups/${group}/posts/${id}/`,nonce='12345678-1234-1234-1234-123456789012';
function env(){const doc={title:'Post',readyState:'complete',visibilityState:'visible',hidden:false,hasFocus:()=>true},w={document:doc,location:{href:link},innerWidth:980,innerHeight:1600,setTimeout:f=>{f();return 0},getComputedStyle:()=>({pointerEvents:'auto'})};const m={consent:true,ocrConsent:true,nonce,groupId:group,postId:id,expectedUrl:link};
 const card={ownerDocument:doc,isConnected:true,parentElement:null,closest:()=>null,contains:n=>n===image},anchor={href:link,closest:s=>s==='[role="article"],article'?card:null};
 const image={ownerDocument:doc,isConnected:true,complete:true,naturalWidth:800,naturalHeight:400,alt:'Text',closest:s=>s==='[role="article"],article'?card:null,checkVisibility:()=>true,scrollIntoView(){},getBoundingClientRect:()=>({left:100,top:200,right:900,bottom:600,width:800,height:400}),contains:()=>false};
 card.querySelectorAll=s=>s==='a[href]'?[anchor]:s==='img'?[image]:[];doc.querySelector=()=>null;doc.querySelectorAll=()=>[card];doc.elementFromPoint=()=>image;
 const calls=[];let beforeAck=()=>{};const request=async q=>{calls.push(q);if(q.action==='photos')beforeAck();return{accepted:true,count:1,requestId:nonce}};
 return{w,doc,m,card,image,anchor,calls,setBeforeAck:f=>beforeAck=f,run:(reader=api.create())=>reader.read(w,m,core,preview,exact,request)};
}
test('fresh exact opened post captures one photo in two phases without exporting URL or text',async()=>{const h=env(),r=await h.run();assert.deepEqual({status:r.status,count:r.count,reason:r.reason},{status:'OK',count:1,reason:'CAPTURED'});assert.equal(r.details.qualified,1);assert.equal(r.details.ownerAccepted,1);assert.deepEqual(h.calls.map(x=>x.action),['photos','commit']);assert.equal(h.calls[0].tiles[0].postId,id);assert(!JSON.stringify(h.calls).includes(link));assert(!JSON.stringify(r).includes(id));});
test('no new OCR consent or invalid context never even selects media',async()=>{for(const kind of ['consent','ocr','foreign','hidden','focus','title','login']){const h=env();if(kind==='consent')h.m.consent=false;if(kind==='ocr')h.m.ocrConsent=false;if(kind==='foreign')h.w.location.href=link.replace(group,'foreign');if(kind==='hidden')h.doc.hidden=true;if(kind==='focus')h.doc.hasFocus=()=>false;if(kind==='title')h.doc.title='Checkpoint';if(kind==='login')h.doc.querySelector=()=>({});h.doc.querySelectorAll=()=>{throw Error('must not read')};assert.equal((await h.run()).status,'STOP',kind);assert.equal(h.calls.length,0);}});
test('exact URL alone cannot select a suggested post or a comment permalink',async()=>{for(const suffix of ['foreign','comment']){const h=env();h.anchor.href=suffix==='foreign'?link.replace(id,'550000000000092'):link+'?comment_id=777777';assert.equal((await h.run()).count,0);assert.equal(h.calls.length,0);}});
test('comment or shared image and unloaded images are not cropped',async()=>{for(const kind of ['comment','unloaded']){const h=env();if(kind==='comment')h.image.closest=s=>s==='[role="article"],article'?h.card:{};else h.image.complete=false;assert.equal((await h.run()).count,0);assert.equal(h.calls.length,0);}});
test('occlusion prevents capture and context loss after pixels drops pending crop',async()=>{const h=env();h.doc.elementFromPoint=()=>({});assert.equal((await h.run()).count,0);assert.equal(h.calls.length,0);const b=env();b.setBeforeAck(()=>b.w.location.href=link.replace(group,'foreign'));assert.equal((await b.run()).status,'STOP');assert.deepEqual(b.calls.map(x=>x.action),['photos','drop']);});
test('one grant is single use even when no image exists',async()=>{const h=env(),reader=api.create();h.image.complete=false;assert.equal((await h.run(reader)).status,'OK');assert.equal((await h.run(reader)).status,'STOP');});
test('sibling image needs a unique same-post region, never the whole document',async()=>{const h=env();const zone={querySelectorAll:s=>s==='a[href]'?[h.anchor]:s==='img'?[h.image]:[h.card],contains:n=>n===h.image};h.card.closest=s=>s==='main,[role="main"]'?zone:null;h.card.querySelectorAll=s=>s==='a[href]'?[h.anchor]:[];h.image.closest=()=>null;assert.equal((await h.run()).count,1);const b=env();b.card.querySelectorAll=s=>s==='a[href]'?[b.anchor]:[];b.image.closest=()=>null;assert.equal((await b.run()).count,0);});

test('interactive DOM still requires a loaded image and loading documents never capture',async()=>{const h=env();h.doc.readyState='interactive';assert.equal((await h.run()).count,1);const b=env();b.doc.readyState='loading';assert.equal((await b.run()).status,'STOP');assert.equal(b.calls.length,0);});

test('photo without alt or any message/caption is still offered to pixel OCR',async()=>{const h=env();delete h.image.alt;assert.equal((await h.run()).count,1);assert.deepEqual(h.calls.map(x=>x.action),['photos','commit']);});

test('a nested exact card can supply its own image without accepting a foreign parent',async()=>{const h=env();const wrapper={ownerDocument:h.doc,parentElement:null,closest:()=>null,querySelectorAll:()=>[]};h.card.parentElement={closest:()=>wrapper};assert.equal((await h.run()).count,1);const b=env();const outer={ownerDocument:b.doc,parentElement:null,closest:()=>null};const a={href:link.replace(id,'550000000000092'),closest:()=>outer};outer.querySelectorAll=()=>[a];b.card.parentElement={closest:()=>outer};assert.equal((await b.run()).count,0);assert.equal(b.calls.length,0);});

test('an exact interactive data-url binds a photo through the same strict identity helper',async()=>{const h=env();delete h.anchor.href;h.anchor.getAttribute=k=>k==='data-url'?link:null;const prior=h.card.querySelectorAll;h.card.querySelectorAll=s=>s==='a[href]'?[]:s.startsWith('a[data-href]')?[h.anchor]:prior(s);assert.equal((await h.run()).count,1);});

function canonicalImageEnv(){const h=env(),prior=h.doc.querySelectorAll,meta={tagName:'LINK',url:link,getAttribute:()=>meta.url};h.doc.head={querySelectorAll:()=>[meta]};const main={ownerDocument:h.doc,isConnected:true,closest:()=>null,checkVisibility:()=>true,querySelectorAll:()=>[h.card]};h.doc.querySelectorAll=s=>s==='main,[role="main"]'?[main]:prior(s);h.anchor.href=link+'?comment_id=999999';return{...h,meta};}
test('canonical primary proof permits only its own loaded photo without a header permalink',async()=>{const h=canonicalImageEnv();assert.equal((await h.run()).count,1);assert.deepEqual(h.calls.map(x=>x.action),['photos','commit']);});
test('changing canonical proof after pixels drops the pending crop',async()=>{const h=canonicalImageEnv();h.setBeforeAck(()=>h.meta.url=link.replace(id,'550000000000092'));assert.equal((await h.run()).status,'STOP');assert.deepEqual(h.calls.map(x=>x.action),['photos','drop']);});

test('numeric report gets one explicit image-selection outcome without source URLs',async()=>{
 for(const kind of ['CAPTURED','NO_PROOF','NO_IMAGE','UNLOADED','OCCLUDED','NO_ACK']){
  const h=env();if(kind==='NO_PROOF')h.anchor.href=link+'?comment_id=777';if(kind==='NO_IMAGE')h.image.getBoundingClientRect=()=>({width:20,height:20});if(kind==='UNLOADED')h.image.complete=false;if(kind==='OCCLUDED')h.doc.elementFromPoint=()=>({});
  const r=kind==='NO_ACK'?await api.create().read(h.w,h.m,core,preview,exact,async()=>({accepted:false})):await h.run();
  assert.equal(r.reason,kind);assert.equal(r.count,kind==='CAPTURED'?1:0);assert(!JSON.stringify(r).includes(link));
 }
});

test('single-photo counters distinguish owner rejection from small geometry without exporting sources',async()=>{
 const foreign=env();foreign.image.closest=()=>({});const a=await foreign.run();assert.equal(a.reason,'NO_IMAGE');assert.equal(a.details.rawImg,1);assert.equal(a.details.ownerRejected,1);assert.equal(a.details.qualified,0);
 const small=env();small.image.getBoundingClientRect=()=>({left:1,top:1,right:81,bottom:81,width:80,height:80});const b=await small.run();assert.equal(b.reason,'NO_IMAGE');assert.equal(b.details.ownerAccepted,1);assert.equal(b.details.sizeRejected,1);assert.equal(b.details.qualified,0);
 for(const result of [a,b]){assert(Object.values(result.details).every(Number.isInteger));assert(!JSON.stringify(result).includes('facebook.com'));assert(!JSON.stringify(result).includes(id));}
});

test('missing own-card proof still reports bounded image inventory without choosing a foreign photo',async()=>{
 const h=env(),old=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='img'?[h.image]:old(s);h.anchor.href=link.replace(id,'550000000000092');const r=await h.run();
 assert.equal(r.count,0);assert.equal(r.details.documentImg,1);assert.equal(r.details.ownerAccepted,0);assert.equal(r.details.qualified,0);assert.equal(h.calls.length,0);assert(!JSON.stringify(r).includes('facebook.com'));
});

const assetPath='/v/t39.30808-6/123456789_987654321_555555555_n.jpg';
const knownAsset='https://scontent-waw2-1.xx.fbcdn.net'+assetPath+'?oh=old&oe=123&_nc_cat=1';
const variantAsset='https://scontent-fra3-2.xx.fbcdn.net'+assetPath+'?stp=dst-jpg_s960x960&oh=new&oe=456&_nc_cat=2';
function ownAssetEnv(noArticle=false){
 const h=env(),fields=require('../../main/extension/desktop-fields.js'),reader=require('../../main/extension/review-post.js');
 h.anchor.href='https://www.facebook.com/';h.image.currentSrc=variantAsset;h.w.performance={now:()=>0};
 const model=preview.createModel(core,fields,group);model.add({postId:id,permalink:link,text:'',media:[]},'DOM');
 h.m.previousRow=model.rows()[0];h.m.reviewConsent=true;
 const story={__typename:'Story',post_id:id,permalink_url:link,message:{text:'Sprzedam mieszkanie 45,8 m2 za 260000 zł'},attachments:[{media:{__typename:'Photo',id:'880000000000001',image:{uri:knownAsset,width:800,height:400}}}]};
 const script={getAttribute:()=> 'application/json',textContent:JSON.stringify(story)};
 h.doc.querySelectorAll=s=>s==='script:not([src])'?[script]:s==='img'?[h.image]:s==='[role="article"],article'&&!noArticle?[h.card]:[];
 assert.equal(reader.create().read(h.w,h.m,core,fields,preview).bound,1);assert.deepEqual(reader.ownPhotoSources(h.w,h.m),[knownAsset]);
 if(noArticle){
  const main={ownerDocument:h.doc,isConnected:true,contains:n=>n===h.image,closest:()=>null};
  const a={href:`https://www.facebook.com/photo/?fbid=880000000000001&set=pcb.${id}`,parentElement:main};
  h.image.parentElement=a;h.image.closest=s=>s==='a[href]'?a:s==='main,[role="main"]'?main:null;
  h.photoAnchor=a;h.main=main;
 }
 return h;
}
test('same immutable photo survives signed-query and CDN edge changes without equating other assets',()=>{
 assert.equal(api.photoMatch(knownAsset,knownAsset),1);assert.equal(api.photoMatch(variantAsset,knownAsset),2);
 for(const bad of [variantAsset.replace('987654321','987654322'),variantAsset.replace('.fbcdn.net','.fbcdn.net.evil.test'),variantAsset+'&url=https://example.org/image.jpg',variantAsset.replace('https:','http:'),variantAsset+'#fragment',variantAsset.replace('scontent-fra3-2','external-fra3-2'),variantAsset+'&oh=duplicate'])assert.equal(api.photoMatch(bad,knownAsset),0,bad);
 assert.equal(api.photoMatch('https://scontent.xx.fbcdn.net/image.php?id=1','https://scontent.xx.fbcdn.net/image.php?id=2'),0);
});
test('structured exact Story photo matches a different rendered CDN rendition in an unbound article',async()=>{
 const h=ownAssetEnv(),r=await h.run();assert.equal(r.reason,'CAPTURED');assert.equal(r.details.sourceAsset,1);assert.equal(r.details.ownerAccepted,1);assert.equal(r.details.sourceMiss,0);assert(!JSON.stringify(r).includes(assetPath));
});
test('structured own photo without article requires explicit enclosing post on photo link and a main scope',async()=>{
 const h=ownAssetEnv(true),r=await h.run();assert.equal(r.reason,'CAPTURED');assert.equal(r.details.noArticle,1);assert.equal(r.details.anchorOwner,1);assert.equal(h.calls.length,2);
 for(const kind of ['foreignPost','bareMedia','commentLink','hash','noScope','commentAncestor','differentPixels']){
  const b=ownAssetEnv(true);if(kind==='foreignPost')b.photoAnchor.href=b.photoAnchor.href.replace('pcb.'+id,'pcb.550000000000092');
  if(kind==='bareMedia')b.photoAnchor.href='https://www.facebook.com/photo/?fbid=880000000000001';if(kind==='commentLink')b.photoAnchor.href+='&comment_id=777777';if(kind==='hash')b.photoAnchor.href+='#reply';
  if(kind==='noScope'){const prior=b.image.closest;b.image.closest=s=>s==='main,[role="main"]'?null:prior(s);}
  if(kind==='commentAncestor')b.photoAnchor.parentElement={parentElement:b.main,getAttribute:()=> 'Komentarz użytkownika'};
  if(kind==='differentPixels')b.image.currentSrc=variantAsset.replace('987654321','987654322');
  const out=await b.run();assert.equal(out.count,0,kind);assert.equal(b.calls.length,0,kind);
 }
});
test('confirmed own asset in a foreign article remains rejected and source swap after pixels still drops',async()=>{
 const h=ownAssetEnv();h.anchor.href=link.replace(id,'550000000000092');const bad=await h.run();assert.equal(bad.count,0);assert.equal(bad.details.foreignOwner,1);assert.equal(h.calls.length,0);
 const b=ownAssetEnv();b.setBeforeAck(()=>b.image.currentSrc=knownAsset);assert.equal((await b.run()).status,'STOP');assert.deepEqual(b.calls.map(c=>c.action),['photos','drop']);
});

// Real GeckoView exposed a TypeError on URLSearchParams iteration despite the
// same source passing Node/browser-page tests. Keep this path iterator-free.
test('static photo query validation does not require URLSearchParams iterators',()=>{
 const fs=require('node:fs'),vm=require('node:vm');const context={URL:class extends URL {get searchParams(){throw new TypeError('isolated URLSearchParams not iterable');}}};
 vm.runInNewContext(fs.readFileSync('android/flip-watcher-gecko-poc/app/src/main/extension/review-images.js','utf8'),context);
 const match=context.FlipReviewImages.photoMatch,path='/v/t39.30808-6/123456789_987654321_555555555_n.jpg',a='https://scontent-waw2-1.xx.fbcdn.net'+path+'?oh=old&oe=123';
 const base='https://scontent-fra3-2.xx.fbcdn.net'+path;
 assert.equal(match(base+'?%6fh=new&oe=456',a),2);
 for(const query of ['?oh=a&%6fh=b','?%GG=1','?oh=a&&oe=b','?redirect=x','?oh+other=x'])assert.equal(match(base+query,a),0,query);
});

function plainOwnPhoto(bodyOnly=false){
 const h=ownAssetEnv(true),region=h.main;
 h.image.tagName='IMG';h.image.currentSrc=knownAsset;
 const wrapper={ownerDocument:h.doc,isConnected:true,tagName:'DIV',parentElement:region,getAttribute:()=>null};
 h.image.parentElement=wrapper;h.image.getAttribute=()=>null;region.getAttribute=()=>null;region.querySelectorAll=()=>[];
 h.image.closest=s=>s==='main,[role="main"]'&&!bodyOnly?region:null;
 const previous=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='main,[role="main"]'&&!bodyOnly?[region]:previous(s);
 h.doc.body=bodyOnly?region:{ownerDocument:h.doc,isConnected:true,contains:()=>true,closest:()=>null};
 h.wrapper=wrapper;return h;
}
test('exact own photo needs no article or href in a unique main or standalone post document',async()=>{
 for(const bodyOnly of [false,true]){
  const h=plainOwnPhoto(bodyOnly),r=await h.run();assert.equal(r.reason,'CAPTURED');assert.equal(r.details.sourceExact,1);assert.equal(r.details.noArticle,1);assert.equal(r.details.anchorOwner,0);assert.equal(r.details.sourceOwner,1);assert.equal(r.details.ownerAccepted,1);assert.deepEqual(h.calls.map(c=>c.action),['photos','commit']);
 }
});
test('source-only scope still rejects conflicting owners, comments, navigation and ambiguous regions',async()=>{
 for(const kind of ['foreignSibling','foreignAttribute','commentLabel','excluded','twoMains','outsideMain','aliasOnly','noRoot','foreignPhotoLink','commentPhotoLink']){
  const h=plainOwnPhoto();
  if(kind==='foreignSibling')h.main.querySelectorAll=()=>[{href:link.replace(id,'550000000000092'),closest:()=>null,contains:()=>false}];
  if(kind==='foreignAttribute')h.wrapper.getAttribute=k=>k==='data-post-id'?'550000000000092':null;
  if(kind==='commentLabel')h.wrapper.getAttribute=k=>k==='aria-label'?'Komentarz użytkownika':null;
  if(kind==='excluded'){const old=h.image.closest;h.image.closest=s=>s.startsWith('[role="comment"]')?{}:old(s);}
  if(kind==='twoMains'){const old=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='main,[role="main"]'?[h.main,{...h.main}]:old(s);}
  if(kind==='outsideMain'){h.image.closest=()=>null;const old=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='main,[role="main"],[role="dialog"]'?[h.main]:old(s);}
  if(kind==='aliasOnly')h.image.currentSrc=variantAsset;
  if(kind==='noRoot'){h.doc.body=null;h.image.closest=()=>null;}
  if(kind==='foreignPhotoLink'||kind==='commentPhotoLink'){h.wrapper.tagName='A';h.wrapper.hasAttribute=()=>true;h.wrapper.href=`https://www.facebook.com/photo/?fbid=880000000000001&set=pcb.${kind==='foreignPhotoLink'?'550000000000092':id}`+(kind==='commentPhotoLink'?'&comment_id=777777':'');h.wrapper.contains=n=>n===h.image;}
  const r=await h.run();assert.equal(r.count,0,kind);assert.equal(r.details.sourceOwner,0,kind);assert.equal(h.calls.length,0,kind);
 }
});
test('exact own bare-media link is allowed, but absent own Story proof or changed pixels are not',async()=>{
 const h=plainOwnPhoto();h.wrapper.tagName='A';h.wrapper.hasAttribute=()=>true;h.wrapper.href='https://www.facebook.com/photo/?fbid=880000000000001';h.wrapper.contains=n=>n===h.image;assert.equal((await h.run()).reason,'CAPTURED');
 const missing=plainOwnPhoto();missing.image.currentSrc=knownAsset.replace('987654321','987654322');assert.equal((await missing.run()).count,0);
 const changed=plainOwnPhoto();changed.setBeforeAck(()=>changed.image.currentSrc=variantAsset);assert.equal((await changed.run()).status,'STOP');assert.deepEqual(changed.calls.map(c=>c.action),['photos','drop']);
});

test('exact own photo may have an album or gm link without treating album/media ids as post ids',async()=>{
 for(const set of ['a.880000000000099','gm.'+id]){
  const h=plainOwnPhoto();h.wrapper.tagName='A';h.wrapper.hasAttribute=()=>true;h.wrapper.contains=n=>n===h.image;h.wrapper.href='https://www.facebook.com/photo/?fbid=880000000000001&set='+set;
  const r=await h.run();assert.equal(r.reason,'CAPTURED',set);assert.equal(r.details.sourceOwner,1);assert.equal(r.details.sourceExact,1);
 }
 for(const set of ['gm.550000000000092','pcb.550000000000092','unknown.880000000000099','a.880000000000099&set=a.880000000000098']){
  const h=plainOwnPhoto();h.wrapper.tagName='A';h.wrapper.hasAttribute=()=>true;h.wrapper.contains=n=>n===h.image;h.wrapper.href='https://www.facebook.com/photo/?fbid=880000000000001&set='+set;
  assert.equal((await h.run()).count,0,set);assert.equal(h.calls.length,0,set);
 }
});

test('boxless display contents main and body retain exact-source ownership of visible images',async()=>{
 for(const bodyOnly of [false,true]){
  const h=plainOwnPhoto(bodyOnly);h.main.checkVisibility=()=>false;h.w.getComputedStyle=()=>({display:'contents',pointerEvents:'auto'});
  const r=await h.run();assert.equal(r.reason,'CAPTURED');assert.equal(r.details.sourceOwner,1);assert.equal(r.details.regionHidden,0);
 }
 const hidden=plainOwnPhoto();hidden.main.checkVisibility=()=>false;hidden.w.getComputedStyle=()=>({display:'none'});const r=await hidden.run();assert.equal(r.count,0);assert.equal(r.details.regionHidden,1);
});
test('nested main aliases are one region but independent sibling roots stay ambiguous',async()=>{
 for(const sibling of [false,true]){
  const h=plainOwnPhoto();const outer={...h.main,contains:n=>n===h.main||n===h.image};const independent={...h.main,contains:()=>false};const previous=h.doc.querySelectorAll;
  h.doc.querySelectorAll=s=>s==='main,[role="main"]'?[outer,h.main,...(sibling?[independent]:[])]:previous(s);
  const r=await h.run();assert.equal(r.reason,sibling?'NO_IMAGE':'CAPTURED');assert.equal(r.details.regionAmbiguous,sibling?1:0);assert.equal(h.calls.length,sibling?0:2);
 }
});
test('region limit and absent scope produce explicit count-only diagnostics',async()=>{
 for(const kind of ['roots','depth','anchors','missing']){
  const h=plainOwnPhoto();
  if(kind==='roots'){const previous=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='main,[role="main"]'?Array(513).fill(h.main):previous(s);}
  if(kind==='depth'){let p=h.main;for(let i=0;i<520;i++)p={ownerDocument:h.doc,isConnected:true,parentElement:p,getAttribute:()=>null};h.wrapper.parentElement=p;}
  if(kind==='anchors')h.main.querySelectorAll=()=>Array(4097).fill({});
  if(kind==='missing'){h.image.closest=()=>null;h.doc.body=null;}
  const r=await h.run();assert.equal(r.count,0,kind);assert.equal(r.details[kind==='missing'?'regionMissing':'regionLimit'],1,kind);if(kind!=='missing')assert.equal(r.details[{roots:'rootLimit',depth:'depthLimit',anchors:'anchorLimit'}[kind]],1,kind);assert.equal(h.calls.length,0,kind);assert(Object.values(r.details).every(Number.isInteger));
 }
});


test('exact own sources survive each former region work limit without truncating the checks',async()=>{
 for(const kind of ['depth','anchors','roots']){
  const h=plainOwnPhoto();
  if(kind==='depth'){let p=h.main;for(let i=0;i<80;i++)p={ownerDocument:h.doc,isConnected:true,parentElement:p,getAttribute:()=>null};h.wrapper.parentElement=p;}
  if(kind==='anchors')h.main.querySelectorAll=()=>Array.from({length:300},()=>({href:'https://www.facebook.com/help/',closest:()=>null,contains:()=>false}));
  if(kind==='roots'){const previous=h.doc.querySelectorAll;h.doc.querySelectorAll=s=>s==='main,[role="main"]'?[h.main,...Array.from({length:25},()=>({...h.main,contains:()=>false,checkVisibility:()=>false}))]:previous(s);}
  const r=await h.run();assert.equal(r.reason,'CAPTURED',kind);assert.equal(r.details.sourceOwner,1,kind);assert.equal(r.details.regionLimit,0,kind);
 }
});
test('foreign owners beyond the old depth and anchor limits are still inspected and rejected',async()=>{
 for(const kind of ['depth','anchors']){
  const h=plainOwnPhoto();
  if(kind==='depth'){let p={ownerDocument:h.doc,isConnected:true,parentElement:h.main,getAttribute:k=>k==='data-post-id'?'550000000000092':null};for(let i=0;i<80;i++)p={ownerDocument:h.doc,isConnected:true,parentElement:p,getAttribute:()=>null};h.wrapper.parentElement=p;}
  else h.main.querySelectorAll=()=>[...Array.from({length:300},()=>({href:'https://www.facebook.com/help/',closest:()=>null,contains:()=>false})),{href:link.replace(id,'550000000000092'),closest:()=>null,contains:()=>false}];
  const r=await h.run();assert.equal(r.count,0,kind);assert.equal(r.details.foreignOwner,1,kind);assert.equal(r.details.regionLimit,0,kind);assert.equal(h.calls.length,0,kind);
 }
});

function ownFeedUnitEnv(){
 const h=env(),unitSelector='[data-pagelet^="FeedUnit_"],[data-testid="post_container"]';
 const unit={ownerDocument:h.doc,isConnected:true,parentElement:null,closest:s=>s===unitSelector?unit:null,contains:n=>n===h.image||n===h.anchor};
 unit.querySelectorAll=s=>s==='a[href]'?[h.anchor]:s==='img'?[h.image]:[];
 unit.querySelector=()=>null;
 h.anchor.closest=s=>s===unitSelector?unit:null;
 h.image.closest=s=>s===unitSelector?unit:null;
 h.doc.querySelectorAll=s=>s===unitSelector?[unit]:s==='img'?[h.image]:[];
 return {...h,unit,unitSelector};
}
test('an exact FeedUnit root with no article or message still binds its own image',async()=>{
 const h=ownFeedUnitEnv(),r=await h.run();assert.equal(r.count,1);assert.equal(r.reason,'CAPTURED');
 assert.deepEqual(h.calls.map(v=>v.action),['photos','commit']);
});
test('a FeedUnit with foreign post identity or excluded image never supplies a crop',async()=>{
 const foreign=ownFeedUnitEnv();foreign.anchor.href=link.replace(id,'550000000000092');assert.equal((await foreign.run()).count,0);assert.equal(foreign.calls.length,0);
 const comment=ownFeedUnitEnv(),closest=comment.image.closest;comment.image.closest=s=>s.includes('[role="comment"]')?{}:closest(s);assert.equal((await comment.run()).count,0);assert.equal(comment.calls.length,0);
});


test('group photo link with matching own Story asset can use another image rendition',async()=>{
 const h=ownAssetEnv(true);h.photoAnchor.href=h.photoAnchor.href.replace('pcb.','gm.');
 const r=await h.run();assert.equal(r.reason,'CAPTURED');assert.equal(r.details.anchorOwner,1);
 const b=ownAssetEnv(true);b.photoAnchor.href=b.photoAnchor.href.replace('pcb.'+id,'gm.550000000000092');
 assert.equal((await b.run()).count,0);
});
