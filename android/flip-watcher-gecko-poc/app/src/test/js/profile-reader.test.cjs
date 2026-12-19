const test=require('node:test'),assert=require('node:assert/strict');
require('../../../../../../extensions/facebook-collector/collector-core.js');
const p=require('../../main/extension/desktop-preview.js'),f=require('../../main/extension/desktop-fields.js'),reader=require('../../main/extension/profile-reader.js');
const owner='61563667387467',post='pfbidAbCdEf0123456789';
function page(id=owner,canonical='https://www.facebook.com/dawid.test/',current='https://www.facebook.com/profile.php?id='+owner){
 const nodes=[{property:'al:android:url',content:'fb://profile/'+id},{rel:'canonical',href:canonical}].map(data=>({getAttribute:key=>data[key]||null}));
 return {location:{href:current},document:{head:{querySelectorAll:()=>nodes}}};
}
test('numeric profile ownership must be proved independently before accepting vanity post links',()=>{
 const proof=reader.identity(page(),owner);assert.ok(proof);assert.equal(reader.link('https://www.facebook.com/dawid.test/posts/'+post+'/',proof),post);
 assert.equal(reader.identity(page('100008036582269'),owner),null);
 assert.equal(reader.identity(page(owner,undefined,'https://www.facebook.com/100008036582269/'),owner),null);
 assert.equal(reader.identity(page(owner,'https://www.facebook.com/profile.php?id=100008036582269'),owner),null);
 assert.equal(reader.identity(page(owner,'https://www.facebook.com/groups/123456/'),owner),null);
});
test('exact profile metadata works without canonical; the requested URL alone never proves ownership',()=>{
 const w=page();w.document.head.querySelectorAll=()=>[{getAttribute:k=>({property:'al:android:url',content:'fb://profile/'+owner+'?ref=app_link'}[k]||null)}];
 const proof=reader.identity(w,owner);assert.ok(proof);assert.equal(reader.link(`https://www.facebook.com/${owner}/posts/${post}/`,proof),post);
 const vanity=page();vanity.location.href='https://www.facebook.com/dawid.test/';vanity.document.head=w.document.head;assert.ok(reader.identity(vanity,owner));
 assert.equal(reader.identity({...w,document:{head:{querySelectorAll:()=>[]}}},owner),null);
 assert.equal(reader.identity({...w,location:{href:'https://www.facebook.com/login/'}},owner),null);
 assert.equal(reader.identity({...w,document:{head:{querySelectorAll:()=>[{getAttribute:k=>({rel:'canonical',href:''}[k]||null)}]}}},owner),null);
 const relative=page();relative.document.head.querySelectorAll=()=>[{getAttribute:k=>({rel:'canonical',href:'/profile.php?id='+owner}[k]||null)}];assert.ok(reader.identity(relative,owner));
});
test('late metadata is awaited on the same document only, with bounded numeric failure diagnostics',async()=>{
 const w=page();let clock=0,loaded=false,calls=0;const nodes=w.document.head.querySelectorAll();w.document.head.querySelectorAll=()=>loaded?nodes:[];w.performance={timeOrigin:1,now:()=>clock};w.setTimeout=fn=>{calls++;clock+=200;if(calls===3)loaded=true;fn();};
 const recovered=await reader.waitIdentity(w,owner);assert.ok(recovered.proof);assert.equal(recovered.diagnostics.profileIdWaitMs,600);
 loaded=false;calls=0;clock=0;w.setTimeout=fn=>{calls++;clock+=200;fn();};const missing=await reader.waitIdentity(w,owner);assert.equal(missing.proof,null);assert.equal(calls,25);assert.equal(missing.diagnostics.profileIdReason,4);assert.equal(missing.diagnostics.profileIdWaitMs,5000);assert(Object.values(missing.diagnostics).every(Number.isInteger));
 clock=0;w.setTimeout=fn=>{clock+=200;w.performance.timeOrigin++;fn();};assert.equal((await reader.waitIdentity(w,owner)).diagnostics.profileIdReason,8);
});
test('foreign profiles, group posts and comment URLs never become own posts',()=>{
 const proof=reader.identity(page(),owner);
 for(const url of ['https://www.facebook.com/foreign/posts/'+post+'/', 'https://www.facebook.com/groups/'+owner+'/posts/123456/', 'https://www.facebook.com/dawid.test/posts/'+post+'/?comment_id=42'])assert.equal(reader.link(url,proof),null);
 const card=links=>({querySelectorAll:()=>links.map(href=>({href}))});
 assert.equal(reader.onePost(card(['https://www.facebook.com/dawid.test/posts/'+post+'/']),proof),post);
 assert.equal(reader.onePost(card(['https://www.facebook.com/dawid.test/posts/'+post+'/','https://www.facebook.com/dawid.test/posts/'+post+'/?comment_id=42']),proof),post);
 assert.equal(reader.onePost(card(['https://www.facebook.com/dawid.test/posts/'+post+'/','https://www.facebook.com/foreign/posts/123456/']),proof),null);
});
test('profile OCR preserves actual profile URL and selected fields without returning raw text',()=>{
 const text='ŁÓDŹ (ul.Łagiewnicka/Goplańska) 62,4M2 - 3/3piętro z balkonem - do remontu, niski blok z 2000r. Cena 368K - chętni?';
 const message={consent:true,nonce:'12345678-1234-1234-1234-123456789012',sourceId:owner,postId:post,texts:[text]};
 const result=reader.ocr(message,f,p),row=result.rows[0];
 assert.equal(result.status,'OK');assert.equal(row.price,368000);assert.equal(row.area,62.4);assert.equal(row.rooms,null);assert.equal(row.intent,'SELL_PROPERTY');assert.equal(row.usable,true);
 assert.equal(row.permalink,`https://www.facebook.com/${owner}/posts/${post}/`);assert(!JSON.stringify(result).includes(text));
 const conflict=reader.ocr({...message,texts:['Sprzedam mieszkanie Łódź 42m2 cena 319000 zł','Sprzedam mieszkanie Łódź 42m2 cena 499000 zł']},f,p).rows[0];assert.equal(conflict.usable,false);assert.equal(conflict.qualification,'CONFLICT');
 const foreign=reader.ocr({...message,texts:['Sprzedam mieszkanie Warszawa 42m2 cena 319000 zł']},f,p).rows[0];assert.equal(foreign.usable,false);
});

test('cold native frame gets one bounded retry while identity and geometry remain exact',async()=>{
 let calls=0,commits=0;const request=async m=>{if(m.action==='photos')return {accepted:++calls===2,requestId:'frame'};if(m.action==='commit'){commits++;return {accepted:true,count:1};}};
 assert.equal(await reader.capturePhoto(request,{action:'photos'},()=>true,async()=>{},()=>true),true);assert.equal(calls,2);assert.equal(commits,1);
 let valid=true;const sent=[];const changed=async m=>{sent.push(m.action);if(m.action==='photos'){valid=false;return {accepted:true,requestId:'frame'};}return {accepted:true,count:1};};
 assert.equal(await reader.capturePhoto(changed,{action:'photos'},()=>valid,async()=>{},()=>true),false);assert.deepEqual(sent,['photos','drop']);
});

test('profile crops use the visible viewport and offsets when layout viewport differs',()=>{
 assert.deepEqual(reader.viewport({innerWidth:980,innerHeight:1800,visualViewport:{width:380,height:675,offsetLeft:12,offsetTop:25}}),{width:380,height:675,left:12,top:25});
});

test('profile initial-data fallback calls the real core contract and keeps only exact own-root messages',()=>{
 const id='550000000000001',text='Sprzedam mieszkanie Łódź 42 m2 za 319000 zł';
 const body=JSON.stringify({post_id:id,url:`https://www.facebook.com/${owner}/posts/${id}/`,author:{name:'Fixture owner'},message:{text}});
 const records=reader.structuredRecords(body,owner,globalThis.FlipFacebookCollectorCore);
 assert.equal(records.length,1);assert.equal(records[0].postId,id);assert.equal(reader.structuredText(records[0]),text);
 assert.deepEqual(reader.structuredRecords(body,'100008036582269',globalThis.FlipFacebookCollectorCore),[]);
 assert.equal(reader.structuredText({...records[0],__structuredDiagnostics:{structuredTextPath:'shared_story.message'}}),'');
 assert.equal(reader.structuredText({...records[0],identityConfidence:'UNVERIFIED'}),'');
});

function postPage({current='https://www.facebook.com/profile.php?id='+owner,href=`https://www.facebook.com/${owner}/posts/550000000000001/`,ft={content_owner_id_new:owner,top_level_post_id:'550000000000001'},scripts=[],nested=false,shared=false}={}){
 const anchor={href,closest:()=>null};
 const card={isConnected:true,parentElement:null,closest:()=>null,getAttribute:key=>key==='data-ft'&&!nested&&ft?JSON.stringify(ft):null,querySelector:()=>shared?{}:null};
 const child={closest:()=>nested?{}:null,parentElement:{closest:()=>card},getAttribute:key=>key==='data-ft'&&ft?JSON.stringify(ft):null};
 card.querySelectorAll=selector=>selector==='a[href]'?[anchor]:selector==='[data-ft]'&&nested?[child]:[];
 const w=page();w.location.href=current;w.document.head.querySelectorAll=()=>[];
 w.document.querySelectorAll=selector=>selector==='script:not([src])'?scripts.map(value=>({textContent:JSON.stringify(value)})):selector==='[role="article"],article'?[card]:[];
 return {w,card,anchor};
}
test('missing head is recovered only from a root numeric author and the same own post permalink',()=>{
 const {w}=postPage();const proof=reader.identity(w,owner);assert.ok(proof);assert.equal(proof.postBound,true);
 assert.equal(reader.identity(postPage({ft:null}).w,owner),null);
 assert.equal(reader.identity(postPage({ft:{content_owner_id_new:owner,top_level_post_id:'550000000000002'}}).w,owner),null);
 assert.equal(reader.identity(postPage({ft:{content_owner_id_new:'100008036582269',top_level_post_id:'550000000000001'}}).w,owner),null);
 assert.equal(reader.identity(postPage({nested:true}).w,owner),null);
 assert.equal(reader.identity(postPage({shared:true}).w,owner),null);
 assert.equal(reader.identity(postPage({ft:{content_owner_id_new:owner,top_level_post_id:'550000000000001',is_share:true}}).w,owner),null);
 assert.ok(reader.identity(postPage({ft:{content_owner_id_new:Number(owner),top_level_post_id:550000000000001}}).w,owner));
 assert.equal(reader.identity(postPage({href:`https://www.facebook.com/${owner}/posts/550000000000001/?comment_id=42`}).w,owner),null);
 assert.equal(reader.identity(postPage({href:'https://www.facebook.com/foreign/posts/550000000000001/'}).w,owner),null);
});
test('vanity redirects need matching numeric author evidence and the exact current vanity permalink',()=>{
 const current='https://www.facebook.com/dawid.test/',href='https://www.facebook.com/dawid.test/posts/550000000000001/';
 const proof=reader.identity(postPage({current,href}).w,owner);assert.ok(proof);assert.equal(reader.link(href,proof),'550000000000001');
 assert.equal(reader.identity(postPage({current,href,ft:null}).w,owner),null);
 assert.equal(reader.identity(postPage({current}).w,owner),null);
 assert.equal(reader.identity(postPage({current,href:'https://www.facebook.com/foreign/posts/550000000000001/'}).w,owner),null);
 const wrong=postPage({current,href}).w;wrong.document.head=page('100008036582269').document.head;assert.equal(reader.identity(wrong,owner),null);
 const foreignCurrent=postPage({current:'https://www.facebook.com/100008036582269/'}).w;assert.equal(reader.identity(foreignCurrent,owner),null);
});
test('initial author proof remains bound during feed virtualization, while URL and head conflicts invalidate it',()=>{
 const {w}=postPage(),proof=reader.identity(w,owner);assert.ok(proof);
 w.document.querySelectorAll=()=>[];assert.equal(reader.identity(w,owner),null);assert.ok(reader.identity(w,owner,false,{},proof));
 w.location.href='https://www.facebook.com/another/';assert.equal(reader.identity(w,owner,false,{},proof),null);
 w.location.href=proof.href;w.document.head=page('100008036582269').document.head;assert.equal(reader.identity(w,owner,false,{},proof),null);
});
test('structured root author proof must join the actual DOM post, never comments, shares or arbitrary actors',()=>{
 const id='550000000000001',href=`https://www.facebook.com/${owner}/posts/${id}/`;
 const record={__typename:'Story',id,author:{id:owner},url:href};
 assert.ok(reader.identity(postPage({ft:null,scripts:[{data:{story:record}}]}).w,owner));
 const pfbid=`https://www.facebook.com/${owner}/posts/${post}/`;
 assert.ok(reader.identity(postPage({ft:null,href:pfbid,scripts:[{...record,url:pfbid}]}).w,owner));
 for(const scripts of [[{comments:[record]}],[{shared_story:record}],[{author:record}],[{...record,author:{id:'100008036582269'}}],[{...record,actors:[{id:'100008036582269'}]}],[{...record,shared_story:{message:'foreign'}}],[{profile:{id:owner},url:href}],[{...record,url:`https://www.facebook.com/${owner}/posts/550000000000002/`}]]){
  assert.equal(reader.identity(postPage({ft:null,scripts}).w,owner),null);
 }
 assert.equal(reader.identity(postPage({scripts:[{...record,author:{id:'100008036582269'}}]}).w,owner),null);
 const current='https://www.facebook.com/dawid.test/',vanity='https://www.facebook.com/dawid.test/posts/'+post+'/';
 assert.ok(reader.identity(postPage({current,href:vanity,ft:null,scripts:[{...record,url:vanity}]}).w,owner));
});

function modernStory({actor=owner,alias='dawid.test',id='550000000000001',display=post,text='Sprzedam mieszkanie Łódź 42 m2 za 319000 zł'}={}){
 return {__typename:'Story',post_id:id,url:`https://www.facebook.com/${alias}/posts/${display}/`,comet_sections:{context_layout:{story:{actors:[{id:actor,name:'Exact root author',url:`https://www.facebook.com/${alias}/`}]}},content:{story:{message:{text}}}}};
}
test('modern Comet joins author context and message content of exactly the same root Story',()=>{
 const story=modernStory(),href=story.url,w=postPage({ft:null,href,scripts:[{require:[['RelayPrefetchedStreamCache','next',[],[{__bbox:{result:{data:{node:story}}}}]]]}]}).w;
 const diag={},proof=reader.identity(w,owner,false,diag);assert.ok(proof);assert(proof.aliases.has('dawid.test'));
 assert.equal(diag.profileIdCards,1);assert.equal(diag.profileIdLinks,1);assert.equal(diag.profileIdJsonParsed,1);assert(diag.profileIdStructuredPosts>=1);assert(diag.profileIdAuthorProofs>=1);
 const records=reader.structuredRecords(JSON.stringify({data:{node:story}}),owner,globalThis.FlipFacebookCollectorCore);
 assert.equal(records.length,1);assert.equal(records[0].postId,post);assert.equal(reader.structuredText(records[0]),story.comet_sections.content.story.message.text);
 assert.equal(records[0].permalink,`https://www.facebook.com/${owner}/posts/${post}/`);
 const vanity=postPage({current:'https://www.facebook.com/dawid.test/',ft:null,href,scripts:[story]}).w;assert.ok(reader.identity(vanity,owner));
});
test('modern nested foreign Story, shares, comment actors and conflicting author never prove root ownership',()=>{
 for(const story of [modernStory({actor:'100008036582269'}),{...modernStory(),comet_sections:{context_layout:{story:{__typename:'Story',post_id:'550000000000002',actors:[{id:owner}]}},content:{story:{message:{text:'foreign'}}}}},{...modernStory(),comet_sections:{feedback:{actors:[{id:owner}]}}},{...modernStory(),actors:[{id:'100008036582269'}]},{...modernStory(),shared_story:modernStory()}]){
  const diag={},w=postPage({ft:null,href:story.url,scripts:[story]}).w;assert.equal(reader.identity(w,owner,false,diag),null);
 }
 const story=modernStory(),w=postPage({ft:null,href:story.url,scripts:[story]}).w;w.location.href='https://www.facebook.com/foreign/';assert.equal(reader.identity(w,owner),null);
});
test('modern root heading author is numeric independent evidence; arbitrary body links are not',()=>{
 const value=postPage({ft:null}),heading={href:`https://www.facebook.com/profile.php?id=${owner}`,closest:s=>s==='h2,h3,[data-ad-rendering-role="profile_name"]'?{}:null};
 value.card.querySelectorAll=selector=>selector==='a[href]'?[heading,value.anchor]:[];
 const diag={};assert.ok(reader.identity(value.w,owner,false,diag));assert.equal(diag.profileIdDomAuthors,1);
 heading.closest=()=>null;assert.equal(reader.identity(value.w,owner),null);
 heading.closest=s=>s==='h2,h3,[data-ad-rendering-role="profile_name"]'?{}:null;heading.href='https://www.facebook.com/profile.php?id=100008036582269';assert.equal(reader.identity(value.w,owner),null);
});
test('prefetched JSON above former512KiB cap, NDJSON and anti-hijacking prefix are bounded and diagnosed',()=>{
 const story=modernStory(),value=postPage({ft:null,href:story.url});
 const body=JSON.stringify({padding:'x'.repeat(600000),data:{node:story}});
 value.w.document.querySelectorAll=selector=>selector==='script:not([src])'?[{textContent:body}]:selector==='[role="article"],article'?[value.card]:[];
 const diag={};assert.ok(reader.identity(value.w,owner,false,diag));assert.equal(diag.profileIdJsonParsed,1);assert.equal(diag.profileIdOversize,0);
 const counters={profileIdJsonParsed:0,profileIdStructuredPosts:0};assert.equal(reader.initialEvidence('for (;;);'+JSON.stringify(story),owner,owner,counters).length,1);
 assert.equal(reader.initialEvidence(JSON.stringify({irrelevant:true})+'\n'+JSON.stringify(story),owner,owner,{profileIdJsonParsed:0,profileIdStructuredPosts:0}).length,1);
 value.w.document.querySelectorAll=selector=>selector==='script:not([src])'?[{textContent:'x'.repeat(2097153)}]:selector==='[role="article"],article'?[value.card]:[];
 assert.equal(reader.identity(value.w,owner,false,diag),null);assert.equal(diag.profileIdOversize,1);assert.equal(diag.profileIdScripts,1);assert.equal(diag.profileIdJsonParsed,0);
});
test('absent author evidence reports numeric stages without leaking document text or identifiers',()=>{
 const value=postPage({ft:null,scripts:[{__typename:'Story',post_id:'550000000000001',url:`https://www.facebook.com/${owner}/posts/550000000000001/`,message:{text:'PRIVATE-STRING'}}]}),diag={};
 assert.equal(reader.identity(value.w,owner,false,diag),null);assert.equal(diag.profileIdCards,1);assert.equal(diag.profileIdLinks,1);assert.equal(diag.profileIdScripts,1);assert.equal(diag.profileIdJsonParsed,1);assert.equal(diag.profileIdAuthorProofs,0);
 assert(Object.values(diag).every(v=>Number.isInteger(v)&&v>=0&&v<=5000));assert(!JSON.stringify(diag).includes('PRIVATE-STRING'));assert(!JSON.stringify(diag).includes(owner));
});

test('ambiguous authors and arbitrary opaque nested Story cannot lend root identity',()=>{
 for(const story of [{...modernStory(),actors:[{name:'unresolved author'}]},{...modernStory(),comet_sections:{context_layout:{foreign:{__typename:'Story',id:'opaque-foreign',actors:[{id:owner}]}}}}]){
  assert.equal(reader.identity(postPage({ft:null,href:story.url,scripts:[story]}).w,owner),null);
 }
 const story=modernStory({alias:owner}),w=postPage({current:'https://www.facebook.com/foreign/',ft:null,href:story.url,scripts:[story]}).w;
 assert.equal(reader.identity(w,owner),null);
});
test('positive visible login or modal is distinguished before identity; empty or hidden UI is not a login inference',async()=>{
 for(const kind of ['password','dialog','empty','hidden']){
  const w=postPage({ft:null}).w;let clock=0;w.performance={timeOrigin:1,now:()=>clock};w.setTimeout=fn=>{clock+=200;fn();};const original=w.document.querySelectorAll;
  w.document.querySelectorAll=selector=>selector==='input[type="password"]'&&['password','hidden'].includes(kind)?[{getBoundingClientRect:()=>({width:kind==='hidden'?0:200,height:40})}]:selector==='[role="dialog"],[role="alertdialog"]'&&kind==='dialog'?[{getBoundingClientRect:()=>({width:200,height:300})}]:original(selector);
  const out=await reader.waitIdentity(w,owner);assert.equal(out.proof,null);assert.equal(out.diagnostics.profileIdReason,kind==='password'?9:kind==='dialog'?10:4);
 }
});

test('commentable_feed_story is a root-story wrapper, while actual comment branches stay excluded',()=>{
 const story=modernStory(),w=postPage({ft:null,href:story.url,scripts:[{commentable_feed_story:story}]}).w;
 assert.ok(reader.identity(w,owner));
 assert.equal(reader.identity(postPage({ft:null,href:story.url,scripts:[{comment:story}]}).w,owner),null);
});

test('reshare capabilities and counters are not an actual shared-story boundary',()=>{
 const base=modernStory(),story={...base,can_reshare:true,reshare_count:0,is_shared:false};
 assert.ok(reader.identity(postPage({ft:null,href:story.url,scripts:[story]}).w,owner));
 for(const extra of [{is_share:true},{is_reshare:1},{shared_story:modernStory()},{quoted_story:modernStory()}])assert.equal(reader.identity(postPage({ft:null,href:story.url,scripts:[{...base,...extra}]}).w,owner),null);
});
test('numeric profile mentions inside an h2 message or nested foreign article cannot prove root author',()=>{
 for(const kind of ['message','nested']){
  const value=postPage({ft:null}),heading={href:`https://www.facebook.com/profile.php?id=${owner}`,closest:selector=>selector==='h2,h3,[data-ad-rendering-role="profile_name"]'?{}:kind==='message'&&selector===p.messageSelector?{}:kind==='nested'&&selector.startsWith('[role="article"],article,')?{parentElement:{closest:()=>({})}}:null};
  value.card.querySelectorAll=selector=>selector==='a[href]'?[heading,value.anchor]:[];
  assert.equal(reader.identity(value.w,owner),null);
 }
});

test('numeric root identity and numeric permalink must match, without lifting a nested Story from a foreign root',()=>{
 const mismatched=modernStory({id:'550000000000001',display:'550000000000002'});
 assert.equal(reader.identity(postPage({ft:null,href:mismatched.url,scripts:[mismatched]}).w,owner),null);
 assert.deepEqual(reader.structuredRecords(JSON.stringify(mismatched),owner,globalThis.FlipFacebookCollectorCore),[]);
 const own=modernStory(),foreign={__typename:'Story',post_id:'550000000000099',url:'https://www.facebook.com/foreign/posts/550000000000099/',comet_sections:{content:{story:own}}};
 assert.equal(reader.identity(postPage({ft:null,href:own.url,scripts:[foreign]}).w,owner),null);
 const counters={profileIdJsonParsed:0,profileIdStructuredPosts:0};assert.deepEqual(reader.initialEvidence(JSON.stringify(foreign),owner,owner,counters),[]);
});

test('cover-only profile warms lazy root cards before identity, bounded to same document and two viewport nudges',async()=>{
 const value=postPage(),w=value.w,original=w.document.querySelectorAll;let hydrated=false,clock=0,steps=[];
 w.innerHeight=1000;w.performance={timeOrigin:1,now:()=>clock};w.setTimeout=fn=>{clock+=200;fn();};w.document.querySelectorAll=selector=>selector==='[role="article"],article'&&!hydrated?[]:original(selector);
 w.scrollBy=step=>{steps.push(step.top);hydrated=true;};
 const result=await reader.waitIdentity(w,owner);assert.ok(result.proof);assert.equal(result.diagnostics.profileIdWarmupSteps,1);assert.deepEqual(steps,[500]);
 hydrated=false;clock=0;steps=[];w.scrollBy=step=>steps.push(step.top);
 const empty=await reader.waitIdentity(w,owner);assert.equal(empty.proof,null);assert.equal(empty.diagnostics.profileIdWarmupSteps,2);assert.equal(steps.reduce((n,x)=>n+x,0),1000);assert(empty.diagnostics.profileIdWaitMs<=5000);
 clock=0;steps=[];w.scrollBy=()=>{w.location.href='https://www.facebook.com/foreign/';hydrated=true;};
 const changed=await reader.waitIdentity(w,owner);assert.equal(changed.proof,null);assert.equal(changed.diagnostics.profileIdReason,8);
});

test('full profile run preserves exact multiline hydrated price and late-arriving facts without broadening inline-price policy',async()=>{
 const fs=require('node:fs'),path=require('node:path'),asset=fs.readFileSync(path.join(__dirname,'../../main/assets/fixtures/desktop-profile-modern.html'),'utf8');
 const payload=JSON.parse(asset.match(/<script type="application\/json">(.*?)<\/script>/s)[1]),edges=payload.require[0][3][0].__bbox.result.data.node.feed.edges;
 const fixture=edges.find(e=>e.node.post_id==='1655103482946825').node,exact=fixture.comet_sections.content.story.message.text;
 assert(exact.includes('\n💰339.000 do negocjacji\n'));
 for(const variant of ['vanity','numeric','late']){
  const story=JSON.parse(JSON.stringify(fixture));if(variant!=='vanity')story.url=`https://www.facebook.com/${owner}/posts/${story.post_id}/`;
  const value=postPage({href:story.url,ft:variant==='late'?{content_owner_id_new:owner,top_level_post_id:story.post_id}:null,scripts:[story]}),w=value.w,original=w.document.querySelectorAll;let clock=0;
  w.performance={timeOrigin:1,now:()=>clock};w.innerWidth=980;w.innerHeight=800;w.scrollY=0;w.scrollBy=({top})=>{w.scrollY+=top;};w.setTimeout=(fn,ms)=>{queueMicrotask(()=>{clock+=ms;fn();});};
  w.document.visibilityState='visible';w.document.hidden=false;w.document.hasFocus=()=>true;w.document.images=[];
  w.document.querySelectorAll=selector=>selector==='script:not([src])'&&variant==='late'&&clock<750?[]:original(selector);
  value.card.getBoundingClientRect=()=>({top:100-w.scrollY,bottom:400-w.scrollY,width:700,height:300,left:0,right:700});
  const result=await reader.run(w,{consent:true,sourceId:owner,nonce:'12345678-1234-1234-1234-123456789012'},f,p,async m=>{assert.equal(m.action,'probe');return {accepted:true};});
  assert.equal(result.status,'OK');assert.equal(result.rows.length,1);const row=result.rows[0];assert.equal(result.stats.scrollElapsedMs,90000);assert.equal(result.stats.scrollSteps,120);assert.equal(clock,90000);
  assert.equal(row.postId,story.post_id);assert.equal(row.price,339000);assert.equal(row.area,42.42);assert.equal(row.layer,'HYDRATION');
  assert.equal(result.postTexts[0].text,exact);assert.equal(result.postTexts[0].permalink,`https://www.facebook.com/${owner}/posts/${story.post_id}/`);
 }
 const inline=modernStory({text:exact.replace(/\s+/g,' ')}),projected=reader.row(post,owner,reader.structuredText(reader.structuredRecords(JSON.stringify(inline),owner,globalThis.FlipFacebookCollectorCore)[0]),f,p);
 assert.equal(projected.price,null);assert.equal(projected.area,42.42);
});

test('hydrated exact root author and permalink survive a feed without DOM post anchors',()=>{
 const story=modernStory(),w=postPage({ft:null,scripts:[story]}).w;
 const scriptNodes=[{textContent:JSON.stringify(story)}];
 w.document.querySelectorAll=selector=>selector==='script:not([src])'?scriptNodes:[];
 const diagnostics={},proof=reader.identity(w,owner,false,diagnostics);
 assert.ok(proof);assert.equal(diagnostics.profileIdLinks,0);assert.equal(diagnostics.profileIdCards,0);assert.equal(diagnostics.profileIdAuthorProofs,1);
 assert.ok(proof.aliases.has('dawid.test'));
 const wrong=postPage({ft:null,scripts:[modernStory({actor:'100008036582269'})]}).w;
 wrong.document.querySelectorAll=selector=>selector==='script:not([src])'?[{textContent:JSON.stringify(modernStory({actor:'100008036582269'}))}]:[];
 assert.equal(reader.identity(wrong,owner),null);
 w.location.href='https://www.facebook.com/unrelated/';assert.equal(reader.identity(w,owner),null);
});
test('no-anchor recovery emits only exact own structured text, with no unbound pixel capture',async()=>{
 let clock=0;
 const own=modernStory({text:'Sprzedam mieszkanie Łódź 42 m2 za 319000 zł'}),foreign=modernStory({actor:'100008036582269',alias:'foreign',id:'550000000000002',display:'550000000000002'});
 const nodes=[{textContent:JSON.stringify({data:{feed:[own,foreign]}})}],w=page();
 w.document={head:{querySelectorAll:()=>[]},querySelectorAll:s=>s==='script:not([src])'?nodes:[],visibilityState:'visible',hidden:false,hasFocus:()=>true};
 w.performance={timeOrigin:1,now:()=>clock};w.innerWidth=980;w.innerHeight=1742;w.scrollY=0;w.scrollBy=()=>{w.scrollY+=500;};w.setTimeout=fn=>{clock+=750;fn();};
 const actions=[];
 const result=await reader.run(w,{consent:true,sourceId:owner,nonce:'12345678-1234-1234-1234-123456789012'},f,p,async m=>{actions.push(m.action);return {accepted:true};});
 assert.equal(result.status,'OK');assert.equal(result.rows.length,1);assert.equal(result.rows[0].postId,post);assert.equal(result.rows[0].price,319000);assert.equal(result.rows[0].area,42);assert.equal(result.rows[0].layer,'HYDRATION');assert.equal(result.rows[0].photos,0);assert.equal(result.postTexts.length,1);assert.deepEqual(actions,['probe']);
});

test('numeric root author does not require an optional display name; foreign or conflicting author is still rejected',()=>{
 const story=modernStory();delete story.comet_sections.context_layout.story.actors[0].name;
 const records=reader.structuredRecords(JSON.stringify(story),owner,globalThis.FlipFacebookCollectorCore);
 assert.equal(records.length,1);assert.equal(records[0].__profileAuthorBound,true);assert.match(reader.structuredText(records[0]),/319000/);
 for(const actor of [{id:'100008036582269'},{}]){
  const foreign=structuredClone(story);foreign.comet_sections.context_layout.story.actors=[actor];
  assert.deepEqual(reader.structuredRecords(JSON.stringify(foreign),owner,globalThis.FlipFacebookCollectorCore),[]);
 }
 const noLinks=story=>{const w=postPage({ft:null}).w;w.document.querySelectorAll=s=>s==='script:not([src])'?[{textContent:JSON.stringify(story)}]:[];return w;};
 assert.equal(reader.identity(noLinks({shared_story:story}),owner),null);
 const other=modernStory({actor:'100008036582269'});
 assert.equal(reader.identity(noLinks([story,other]),owner),null);
 const foreignHead=noLinks(story);foreignHead.document.head=page('100008036582269').document.head;assert.equal(reader.identity(foreignHead,owner),null);
 const legacy={post_id:'550000000000001',url:`https://www.facebook.com/${owner}/posts/550000000000001/`,author:{name:'Unverified'},message:{text:'Sprzedam mieszkanie Łódź 42 m2 za 319000 zł'}};
 assert(reader.structuredRecords(JSON.stringify(legacy),owner,globalThis.FlipFacebookCollectorCore).every(r=>r.__profileAuthorBound!==true));
});

test('complete ServerJS and ScheduledServerJS literal envelopes parse without executing code',()=>{
 const story=modernStory(),payload=JSON.stringify({data:{node:story}});
 for(const body of [`require("ScheduledServerJS").handle(${payload});`,`require('ServerJS').handle(${payload})`,`new ServerJS().handle(${payload});`]){
  const records=reader.structuredRecords(body,owner,globalThis.FlipFacebookCollectorCore);assert.equal(records.length,1);assert.equal(records[0].postId,post);
 }
 for(const body of [`require("ScheduledServerJS").handle(${payload});globalThis.__profileEval=true;`,`require("Other").handle(${payload});`,`require("ServerJS").handle((globalThis.__profileEval=true,${payload}));`])assert.deepEqual(reader.structuredRecords(body,owner,globalThis.FlipFacebookCollectorCore),[]);
 assert.equal(globalThis.__profileEval,undefined);
});
test('transient inline payload queue retains removed scripts, deduplicates, bounds memory and disconnects on context loss',()=>{
 let callback,disconnected=0,live=true;
 const w={document:{documentElement:{}},MutationObserver:class{constructor(fn){callback=fn;}observe(){}disconnect(){disconnected++;}}};
 const queue=reader.scriptQueue(w,()=>live);
 const node=text=>({nodeName:'SCRIPT',hasAttribute:()=>false,textContent:text});
 const script=node(JSON.stringify(modernStory()));callback([{removedNodes:[script],addedNodes:[]}]);callback([{addedNodes:[script]}]);
 assert.equal(queue.take().length,1);assert.equal(queue.take().length,0);
 const external=node(JSON.stringify(modernStory()));external.hasAttribute=()=>true;callback([{addedNodes:[external]}]);assert.equal(queue.take().length,0);
 const many=Array.from({length:500},()=>node(JSON.stringify(modernStory())));for(let i=0;i<10;i++)callback([{addedNodes:many.slice(i*50,i*50+50)}]);assert(queue.take().length<=128);
 live=false;callback([{addedNodes:[script]}]);assert.equal(queue.take().length,0);assert(disconnected>0);
});
test('later self-removed profile payload is read after scrolling, while foreign posts and unbound photos stay excluded',async()=>{
 let clock=0,callback,closed=0,published=false;
 const initial=modernStory({id:'550000000000001',display:'550000000000001',text:'Sprzedam mieszkanie Łódź 42 m2 za 319000 zł'}),later=modernStory({id:'550000000000003',display:'550000000000003',text:'Sprzedam mieszkanie Łódź 51 m2 za 399000 zł'}),foreign=modernStory({actor:'100008036582269',id:'550000000000004',display:'550000000000004'});
 const nodes=[{textContent:JSON.stringify(initial)}],w=page();
 w.document={head:{querySelectorAll:()=>[]},querySelectorAll:s=>s==='script:not([src])'?nodes:[],visibilityState:'visible',hidden:false,hasFocus:()=>true};
 w.MutationObserver=class{constructor(fn){callback=fn;}observe(){}disconnect(){closed++;}};
 w.performance={timeOrigin:1,now:()=>clock};w.innerWidth=980;w.innerHeight=1742;w.scrollY=0;w.scrollBy=()=>{w.scrollY+=500;};w.setTimeout=fn=>{clock+=750;if(!published&&callback){published=true;const transient={nodeName:'SCRIPT',hasAttribute:()=>false,textContent:`require("ScheduledServerJS").handle(${JSON.stringify({data:[later,foreign]})});`};callback([{removedNodes:[transient]}]);}fn();};
 const result=await reader.run(w,{consent:true,sourceId:owner,nonce:'12345678-1234-1234-1234-123456789012'},f,p,async m=>{assert.equal(m.action,'probe');return {accepted:true};});
 assert.equal(result.status,'OK');assert.equal(result.rows.length,2);assert.equal(result.rows.find(r=>r.postId==='550000000000003').price,399000);assert.equal(result.rows.find(r=>r.postId==='550000000000003').area,51);assert(result.rows.every(r=>r.photos===0));assert(closed>0);
});

test('numeric profile metadata binds vanity card links only through an exact own-root author',()=>{
 const w=page(owner,`https://www.facebook.com/profile.php?id=${owner}`),href=`https://www.facebook.com/dawid.test/posts/${post}/`;
 const card={isConnected:true,parentElement:null,closest:()=>null,querySelectorAll:()=>[{href,closest:()=>null}]};
 w.document.querySelectorAll=selector=>selector==='[role="article"],article'?[card]:[];
 const proof=reader.identity(w,owner);assert.ok(proof);assert.deepEqual(reader.cards(w,proof),[]);
 const story={__typename:'Story',post_id:'550000000000001',url:href,actors:[{id:owner,name:'Synthetic owner',url:'https://www.facebook.com/dawid.test/'}],message:{text:'Sprzedam mieszkanie Łódź 42m2 cena 319000 zł'}};
 const records=reader.structuredRecords(JSON.stringify(story),owner,globalThis.FlipFacebookCollectorCore);
 assert.equal(records.length,1);reader.bindProfileAliases(proof,records);
 assert.equal(reader.cards(w,proof)[0].id,post);
 for(const patch of [{__profileAuthorBound:false},{identityConfidence:'UNVERIFIED'},{sourceId:'100008036582269'},{permalink:`https://www.facebook.com/100008036582269/posts/${post}/`}]){
  const denied=reader.identity(w,owner);reader.bindProfileAliases(denied,[{...records[0],...patch}]);assert.deepEqual(reader.cards(w,denied),[]);
 }
 const invalid=reader.identity(w,owner);reader.bindProfileAliases(invalid,[{...records[0],__profileAliases:['100008036582269','groups','https://evil.test/']}]);assert.deepEqual([...invalid.aliases],[owner]);
});
test('profile timeline units work without article roles and still reject mixed post ownership',()=>{
 const proof=reader.identity(page(),owner),href=`https://www.facebook.com/dawid.test/posts/${post}/`;
 const card={isConnected:true,parentElement:null,closest:()=>null,querySelectorAll:()=>[{href,closest:()=>null}]};
 for(const prefix of ['TimelineFeedUnit_','ProfileTimelineFeedUnit_']){
  const w={document:{querySelectorAll:selector=>selector.includes(`[data-pagelet^="${prefix}"]`)?[card]:[]}};
  assert.equal(reader.cards(w,proof).length,1);
  card.querySelectorAll=()=>[{href,closest:()=>null},{href:'https://www.facebook.com/foreign/posts/550000000000002/',closest:()=>null}];
  assert.deepEqual(reader.cards(w,proof),[]);card.querySelectorAll=()=>[{href,closest:()=>null}];
 }
});

function attachmentStory(mediaId='880000000000091',uri='https://scontent.xx.fbcdn.net/example.jpg'){
 return {__typename:'Story',post_id:'550000000000001',url:`https://www.facebook.com/${owner}/posts/${post}/`,actors:[{id:owner,name:'Own author'}],message:{text:'Sprzedam mieszkanie Łódź 42m2 cena 319000 zł'},attachments:[{media:{__typename:'Photo',id:mediaId,image:{uri}}}]};
}
test('exact own-root attachment survives profile normalization and binds images without timestamp links',()=>{
 const records=reader.structuredRecords(JSON.stringify(attachmentStory()),owner,globalThis.FlipFacebookCollectorCore);
 assert.equal(records.length,1);assert.equal(records[0].__profileMedia.length,1);
 const node={tagName:'IMG',isConnected:true,complete:true,naturalWidth:700,naturalHeight:360,currentSrc:'https://scontent.xx.fbcdn.net/example.jpg?fresh=1',closest:()=>null,getBoundingClientRect:()=>({width:700,height:360})};
 const w={document:{querySelectorAll:()=>[node]}};
 const bound=reader.mediaCards(w,records,owner,p);assert.equal(bound.length,1);assert.equal(bound[0].id,post);assert.equal(bound[0].card,node);assert.equal(bound[0].mediaBound.owned(),true);
 node.currentSrc='https://scontent.xx.fbcdn.net/another.jpg';assert.equal(bound[0].mediaBound.owned(),false);
});
test('attachment binding rejects foreign authors, nested stories, comments, ambiguous photos and forged records',()=>{
 const story=attachmentStory();story.actors[0].id='100008036582269';assert.deepEqual(reader.structuredRecords(JSON.stringify(story),owner,globalThis.FlipFacebookCollectorCore),[]);
 const root=attachmentStory();root.attachments=[{media:{__typename:'Story',post_id:'550000000000002',attachments:attachmentStory().attachments}}];
 const extracted=reader.structuredRecords(JSON.stringify(root),owner,globalThis.FlipFacebookCollectorCore);assert.deepEqual(extracted[0].__profileMedia,[]);
 const good=reader.structuredRecords(JSON.stringify(attachmentStory()),owner,globalThis.FlipFacebookCollectorCore)[0];
 const node={tagName:'IMG',isConnected:true,complete:true,naturalWidth:700,naturalHeight:360,currentSrc:'https://scontent.xx.fbcdn.net/example.jpg',closest:()=>null,getBoundingClientRect:()=>({width:700,height:360})},w={document:{querySelectorAll:()=>[node]}};
 for(const patch of [{__profileAuthorBound:false},{identityConfidence:'UNVERIFIED'},{sourceId:'100008036582269'}])assert.deepEqual(reader.mediaCards(w,[{...good,...patch}],owner,p),[]);
 const other=reader.structuredRecords(JSON.stringify({...attachmentStory(),url:`https://www.facebook.com/${owner}/posts/550000000000003/`,post_id:'550000000000003'}),owner,globalThis.FlipFacebookCollectorCore)[0];
 assert.deepEqual(reader.mediaCards(w,[good,other],owner,p),[]);
 node.closest=()=>({});assert.deepEqual(reader.mediaCards(w,[good],owner,p),[]);
});
test('exact attachment photo ID binds a different loaded CDN rendition, but conflicts never do',()=>{
 const good=reader.structuredRecords(JSON.stringify(attachmentStory()),owner,globalThis.FlipFacebookCollectorCore)[0];
 const anchor={href:'https://www.facebook.com/photo/?fbid=880000000000091'};
 const node={tagName:'IMG',isConnected:true,complete:true,naturalWidth:700,naturalHeight:360,currentSrc:'https://scontent.xx.fbcdn.net/thumbnail.jpg',closest:s=>s==='a[href]'?anchor:null,getBoundingClientRect:()=>({width:700,height:360})};
 const w={document:{querySelectorAll:()=>[node]}};const found=reader.mediaCards(w,[good],owner,p);assert.equal(found.length,1);assert.equal(found[0].mediaBound.owned(),true);
 anchor.href='https://www.facebook.com/photo/?fbid=880000000000092';assert.equal(found[0].mediaBound.owned(),false);assert.deepEqual(reader.mediaCards(w,[good],owner,p),[]);
 anchor.href='https://www.facebook.com/photo/?fbid=880000000000091';node.currentSrc='data:image/png;base64,abc';assert.deepEqual(reader.mediaCards(w,[good],owner,p),[]);assert.equal(reader.mediaCards(w,[good],owner,p,true).length,1);
 const other=reader.structuredRecords(JSON.stringify({...attachmentStory('880000000000092','https://scontent.xx.fbcdn.net/thumbnail.jpg'),post_id:'550000000000003',url:`https://www.facebook.com/${owner}/posts/550000000000003/`}),owner,globalThis.FlipFacebookCollectorCore)[0];
 node.currentSrc='https://scontent.xx.fbcdn.net/thumbnail.jpg';assert.deepEqual(reader.mediaCards(w,[good,other],owner,p),[]);
});
test('SVG attachment pixels require the unchanged single-image SVG root',()=>{
 const record=reader.structuredRecords(JSON.stringify(attachmentStory()),owner,globalThis.FlipFacebookCollectorCore)[0],doc={};let count=1;
 const svg={ownerDocument:doc,contains:()=>true,querySelectorAll:()=>Array(count),querySelector:()=>null,getBoundingClientRect:()=>({width:700,height:360})};
 const node={tagName:'image',ownerDocument:doc,isConnected:true,href:{baseVal:'https://scontent.xx.fbcdn.net/example.jpg'},closest:s=>s==='svg'?svg:null};
 const w={document:{querySelectorAll:()=>[node]}};const found=reader.mediaCards(w,[record],owner,p);assert.equal(found.length,1);assert.equal(found[0].card,svg);assert.equal(found[0].mediaBound.owned(),true);
 count=2;assert.equal(found[0].mediaBound.owned(),false);assert.deepEqual(reader.mediaCards(w,[record],owner,p),[]);
});


test('unmarked own text needs exact author evidence AND a nearby own attachment or permalink',()=>{
 const record=reader.structuredRecords(JSON.stringify(attachmentStory()),owner,globalThis.FlipFacebookCollectorCore)[0];
 const proof=reader.identity(page(),owner),doc={};let owned=true,blocked=false;
 const container={tagName:'DIV',parentElement:null,closest:()=>null,getAttribute:()=>null,querySelectorAll:()=>[],contains:n=>n===node||n===image};
 const node={tagName:'DIV',isConnected:true,ownerDocument:doc,parentElement:container,innerText:reader.structuredText(record),closest:()=>blocked?{}:null,querySelector:()=>null,querySelectorAll:()=>[],getBoundingClientRect:()=>({width:700,height:40}),contains:n=>n===node};
 const image={};const linked=[{id:post,card:image,mediaBound:{owned:()=>owned}}];
 const w={document:{querySelectorAll:()=>[node]}};
 const found=reader.renderedTextCards(w,[record],proof,p,f,linked);assert.equal(found.length,1);assert.equal(found[0].id,post);assert.equal(found[0].textBound.textPreview,true);assert.equal(found[0].textBound.owned(),true);
 owned=false;assert.equal(found[0].textBound.owned(),false);assert.deepEqual(reader.renderedTextCards(w,[record],proof,p,f,[]),[]);owned=true;
 blocked=true;assert.deepEqual(reader.renderedTextCards(w,[record],proof,p,f,linked),[]);blocked=false;
 for(const patch of [{__profileAuthorBound:false},{identityConfidence:'UNVERIFIED'},{sourceId:'100008036582269'}])assert.deepEqual(reader.renderedTextCards(w,[{...record,...patch}],proof,p,f,linked),[]);
 const other={...record,postId:'550000000000003',permalink:`https://www.facebook.com/${owner}/posts/550000000000003/`};
 assert.deepEqual(reader.renderedTextCards(w,[record,other],proof,p,f,linked),[],'identical own text on two root posts is ambiguous');
 const previous=node.innerText;node.innerText='Kupię mieszkanie Łódź 42m2 cena 319000 zł';assert.equal(found[0].textBound.owned(),false);node.innerText=previous;
 container.querySelectorAll=()=>[{href:`https://www.facebook.com/${owner}/posts/${post}/`,closest:()=>null}];
 assert.equal(reader.renderedTextCards(w,[record],proof,p,f,[]).length,1,'an exact nearby own permalink also binds a genuine text-only post');
 container.querySelectorAll=()=>[{href:'https://www.facebook.com/foreign/posts/550000000000002/',closest:()=>null}];
 assert.deepEqual(reader.renderedTextCards(w,[record],proof,p,f,linked),[],'foreign post link vetoes even otherwise matching text/media');
});
