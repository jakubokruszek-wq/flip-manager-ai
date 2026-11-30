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
