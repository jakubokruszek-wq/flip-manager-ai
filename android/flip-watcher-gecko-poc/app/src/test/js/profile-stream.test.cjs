const test=require('node:test'),assert=require('node:assert/strict');
require('../../../../../../extensions/facebook-collector/collector-core.js');
const reader=require('../../main/extension/profile-reader.js'),factory=require('../../main/extension/response-diagnosis.js');
const owner='61563667387467',url=`https://www.facebook.com/profile.php?id=${owner}`,nonce='12345678-1234-1234-1234-123456789012';
const sender={tab:{id:7},frameId:0,url},message={nonce,consent:true,verified:true,sourceId:owner};
const story=(id='550000000000001',author=owner)=>({__typename:'Story',post_id:id,url:`https://www.facebook.com/${author}/posts/${id}/`,author:{id:author,name:'Exact author'},message:{text:'Sprzedam mieszkanie Łódź 42 m2 za 319000 zł'},token:'AUTH_SECRET_MUST_NOT_LEAVE'});
function harness(){let clock=0,id=0;const listeners=[],filters=[],timers=[];
 const api={webRequest:{onBeforeRequest:{addListener(fn){listeners.push(fn);}},filterResponseData(){const f={writes:[],write(bytes){this.writes.push(Buffer.from(bytes));},close(){},disconnect(){this.disconnected=true;}};filters.push(f);return f;}}};
 const t={performance:{now:()=>clock},setTimeout(fn,ms){timers.push({fn,ms});return timers.length;},clearTimeout(){}};
 const stream=reader.createStream(api,globalThis.FlipFacebookCollectorCore,factory,t);
 function request(extra={}){const data={requestId:String(++id),tabId:7,frameId:0,type:'xmlhttprequest',url:'https://www.facebook.com/api/graphql/',documentUrl:url,...extra};for(const fn of listeners)fn(data);}
 function body(body,extra={}){const count=filters.length;request(extra);if(filters.length===count)return null;const f=filters.at(-1),bytes=Buffer.from(body);f.ondata({data:bytes});f.onstop();return f;}
 return {stream,filters,timers,request,body,clock(v){clock=v;}};
}
test('profile response stream needs explicit verified consent, numeric source and exact top-frame sender',()=>{
 for(const patch of [{consent:false},{verified:false},{sourceId:'alias'},{nonce:'bad'}])assert.equal(harness().stream.arm({...message,...patch},sender).status,'STOP');
 for(const s of [{...sender,frameId:1},{...sender,tab:{id:-1}},{...sender,url:'https://www.facebook.com/login/'},{...sender,url:'https://www.facebook.com/profile.php?id=100008036582269'}])assert.equal(harness().stream.arm(message,s).status,'STOP');
});
test('later GraphQL own-author records are selected privately while original response bytes pass through unchanged',()=>{
 const h=harness();assert.equal(h.stream.arm(message,sender).status,'ARMED');
 const payload=JSON.stringify({data:[story(),story('550000000000002','100008036582269'),{...story('550000000000003'),shared_story:story()}]});
 const filter=h.body(payload);assert(Buffer.concat(filter.writes).equals(Buffer.from(payload)));
 const snapshot=h.stream.snapshot(message,sender);assert.equal(snapshot.status,'OK');assert.equal(snapshot.records.length,1);assert.equal(snapshot.records[0].postId,'550000000000001');assert.equal(snapshot.counts.responseExactIds,1);assert(!JSON.stringify(snapshot).includes('AUTH_SECRET'));
 assert.equal(snapshot.records[0].__profileAuthorBound,true);assert.match(snapshot.records[0].text,/319000/);
});
test('foreign tabs, frames, document origins, endpoints and image/Beacon requests are never filtered',()=>{
 const h=harness();h.stream.arm(message,sender);
 for(const patch of [{tabId:8},{frameId:1},{documentUrl:'https://www.facebook.com/another/'},{documentUrl:'https://example.test/'},{url:'https://www.facebook.com/settings/'},{type:'image'},{type:'beacon'}])assert.equal(h.body(JSON.stringify(story()),patch),null);
 assert.equal(h.filters.length,0);
 for(const s of [{...sender,frameId:1},{...sender,tab:{id:8}},{...sender,url:'https://www.facebook.com/another/'}])assert.equal(h.stream.snapshot(message,s).status,'STOP');
 assert.equal(h.stream.snapshot({...message,nonce:'bad'},sender).status,'STOP');
});
test('stop, navigation, expiration and nonce replay discard the profile stream',()=>{
 for(const stop of ['stop','navigation','expire']){
  const h=harness();h.stream.arm(message,sender);h.body(JSON.stringify(story()));
  if(stop==='stop')h.stream.stop(message,sender);
  else if(stop==='navigation')h.request({type:'main_frame',url:'https://www.facebook.com/another/'});
  else {h.clock(90001);h.timers[0].fn();}
  assert.deepEqual(h.stream.snapshot(message,sender).records,[]);assert.equal(h.stream.arm(message,sender).status,'STOP');
  assert.equal(h.stream.arm({...message,nonce:'22345678-1234-1234-1234-123456789012'},sender).status,'ARMED');
 }
});
test('profile stream retains fifty own records at most and skips oversized bodies without altering them',()=>{
 const h=harness();h.stream.arm(message,sender);h.body(JSON.stringify({data:Array.from({length:80},(_,i)=>story(String(550000000000001+i)))}));
 assert.equal(h.stream.snapshot(message,sender).records.length,50);
 const huge=JSON.stringify({...story(),padding:'x'.repeat(2200000)});const f=h.body(huge);assert(Buffer.concat(f.writes).equals(Buffer.from(huge)));assert(h.stream.snapshot(message,sender).counts.responseOversize>0);
});

test('later exact owner responses preserve bounded vanity proof for numeric-head DOM binding',()=>{
 const h=harness();h.stream.arm(message,sender);
 const payload={...story(),url:'https://www.facebook.com/dawid.test/posts/pfbidAbCdEf0123456789/',author:{id:owner,name:'Exact author',url:'https://www.facebook.com/dawid.test/'}};
 h.body(JSON.stringify(payload));
 const record=h.stream.snapshot(message,sender).records[0];assert.ok(record);
 assert.deepEqual(record.__profileAliases,[owner,'dawid.test']);
 const proof={id:owner,aliases:new Set([owner])};reader.bindProfileAliases(proof,[record]);assert(proof.aliases.has('dawid.test'));
 assert(!JSON.stringify(record).includes('AUTH_SECRET'));
});

test('partial later GraphQL records retain exact own attachment associations with unchanged text',()=>{
 require('../../main/extension/desktop-preview.js');
 const h=harness();h.stream.arm(message,sender);
 h.body(JSON.stringify(story()));
 const photo={__typename:'Photo',id:'880000000000091',image:{uri:'https://scontent.xx.fbcdn.net/example.jpg'}};
 h.body(JSON.stringify({...story(),attachments:[{media:photo}]}));
 let record=h.stream.snapshot(message,sender).records[0];assert.equal(record.__profileMedia.length,1);
 h.body(JSON.stringify(story()));record=h.stream.snapshot(message,sender).records[0];assert.equal(record.__profileMedia.length,1);assert.equal(record.__profileMedia[0].mediaId,'880000000000091');
 const partial={...record,__profileMedia:[]};assert.equal(reader.mergeProfileMedia(record,partial,owner).length,1);assert.deepEqual(reader.mergeProfileMedia({...record,__profileAuthorBound:false},partial,owner),[]);
 assert(!JSON.stringify(record).includes('AUTH_SECRET'));
});

test('profile response collection survives 60 seconds and expires at the same 90-second deadline',()=>{
 const h=harness();assert.equal(h.stream.arm(message,sender).status,'ARMED');
 assert.equal(h.timers[0].ms,90000);h.clock(70000);h.body(JSON.stringify(story()));
 assert.equal(h.stream.snapshot(message,sender).records.length,1);
 h.clock(90001);h.timers[0].fn();assert.equal(h.stream.snapshot(message,sender).status,'STOP');
});
