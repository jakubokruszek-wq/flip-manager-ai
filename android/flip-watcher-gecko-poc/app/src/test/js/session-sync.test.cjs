const test=require('node:test'),assert=require('node:assert/strict');
const sync=require('../../main/extension/session-sync.js');
const row=(extra={})=>({name:'fixture',value:'synthetic',domain:'.facebook.com',path:'/',secure:true,httpOnly:true,hostOnly:false,session:false,sameSite:'lax',expirationDate:2000000000,...extra});
test('session snapshots preserve only bounded cookie attributes inside Facebook scope',()=>{
 const raw=sync.canonical([row({ignored:'must-not-cross'})]),r=JSON.parse(raw)[0];
 assert.equal(r.httpOnly,true);assert.equal(r.secure,true);assert.equal(r.sameSite,'lax');assert.equal(r.expirationDate,2000000000);assert.equal(r.ignored,undefined);
 for(const c of [row({domain:'evilfacebook.com'}),row({domain:'facebook.com.attacker.test'}),row({value:'bad\r\nvalue'}),row({path:'/?x'}),row({expirationDate:Infinity}),row({partitionKey:{topLevelSite:'https://attacker.test'}})])assert.throws(()=>sync.canonical([c]));
 assert.throws(()=>sync.canonical([row(),row()]));assert.throws(()=>sync.canonical(Array.from({length:129},(_,i)=>row({name:'c'+i}))));
 assert.throws(()=>sync.canonical(Array.from({length:10},(_,i)=>row({name:'c'+i,value:'a'.repeat(8192)}))));
});
test('invalid incoming sessions never partially change the destination profile',async()=>{
 let calls=0;const api={getAll:async()=>{calls++;return[]},set:async()=>{calls++},remove:async()=>{calls++}};
 await assert.rejects(sync.replace(api,JSON.stringify([row(),row({name:'other',domain:'attacker.test'})])));assert.equal(calls,0);
});
test('profile transfer uses scoped cookie APIs only and preserves host-only/session/partition metadata',async()=>{
 const calls=[],incoming=row({hostOnly:true,domain:'www.facebook.com',session:true,partitionKey:{topLevelSite:'https://facebook.com'}});
 const api={getAll:async filter=>{assert.deepEqual(filter,{domain:'facebook.com'});return[row({name:'old'})]},remove:async c=>calls.push(['remove',c]),set:async c=>{calls.push(['set',c]);return c}};
 assert.equal(await sync.replace(api,sync.canonical([incoming])),true);
 assert.equal(calls[0][0],'remove');assert.equal(calls[0][1].url,'https://facebook.com/');
 const d=calls[1][1];assert.equal(d.domain,undefined);assert.equal(d.expirationDate,undefined);assert.equal(d.httpOnly,true);assert.equal(d.secure,true);assert.deepEqual(d.partitionKey,{topLevelSite:'https://facebook.com'});
});
test('UI refresh never removes existing login cookies or rewrites identical attributes',async()=>{
 const calls=[],kept=row({name:'c_user'}),changed=row({name:'xs'});
 const api={getAll:async()=>[kept,changed,row({name:'preserved'})],remove:async()=>{throw Error('UI login must not be removed')},set:async c=>{calls.push(c);return c}};
 await sync.merge(api,sync.canonical([kept,row({name:'xs',value:'renewed-synthetic'})]));assert.equal(calls.length,1);assert.equal(calls[0].name,'xs');assert.equal(calls[0].value,'renewed-synthetic');
});

test('Gecko set() looks up the written cookie at details.url, including its non-root path',async()=>{
 const cookie=row({name:'checkpoint_fixture',path:'/login/checkpoint/'});
 const api={getAll:async()=>[],remove:async()=>{},set:async d=>new URL(d.url).pathname.startsWith(d.path)?d:null};
 await sync.replace(api,sync.canonical([cookie]));
});

test('UI merges also use the actual cookie path',async()=>{
 const cookie=row({path:'/checkpoint/'});let written=false;
 const api={getAll:async()=>[],set:async d=>{written=true;return new URL(d.url).pathname===d.path?d:null;}};
 await sync.merge(api,sync.canonical([cookie]));assert.equal(written,true);
});
test('expired cached auxiliary cookies do not abort an otherwise valid handoff',async()=>{
 const calls=[];const api={getAll:async()=>[],set:async c=>{calls.push(c.name);return c;},remove:async()=>{}};
 await sync.replace(api,sync.canonical([row({name:'valid'}),row({name:'expired',expirationDate:1})]));assert.deepEqual(calls,['valid']);
});
test('cookie API null is verified against the jar instead of being treated as an unconditional failure',async()=>{
 const c=row({path:'/checkpoint/'});let stored=[];
 const api={getAll:async()=>stored,set:async()=>{stored=[c];return null;},remove:async()=>{}};
 await sync.replace(api,sync.canonical([c]));
});
test('cookie API errors are classified without returning exception text or values',async()=>{
 const c=row();const api={getAll:async()=>[],set:async()=>{throw Error('sensitive-cookie-data');},remove:async()=>{}};
 const e=await sync.replace(api,sync.canonical([c])).catch(e=>e);
 assert.equal(sync.failureCode(e),'COOKIE_WRITE_REJECTED');assert.equal(e.message.includes('sensitive-cookie-data'),false);
 assert.equal(sync.failureCode(Error('sensitive-cookie-data')),'COOKIE_SNAPSHOT_INVALID');
});

test('matching values without matching security attributes cannot pass a null-write verification',async()=>{
 const c=row();let reads=0;
 const api={getAll:async()=>++reads===1?[]:[row({secure:false})],set:async()=>null,remove:async()=>{}};
 const e=await sync.replace(api,sync.canonical([c])).catch(e=>e);
 assert.equal(sync.failureCode(e),'COOKIE_WRITE_EMPTY');
});
