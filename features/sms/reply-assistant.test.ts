import assert from 'node:assert/strict';
import test from 'node:test';
import {suggestReply,fallbackReply,parseContextReply} from './reply-assistant.ts';
import {parseSmsSubscription} from './push-subscription.ts';
test('reply draft uses bounded history and explicit price without sending or storing externally',async(t)=>{
 const old=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='fixture';let calls=0;
 try {
  t.mock.method(globalThis,'fetch',async(url:string|URL|Request,init?:RequestInit)=>{
   calls++;assert.equal(url,'https://api.openai.com/v1/responses');
   const body=JSON.parse(String(init?.body));assert.equal(body.store,false);assert.equal(JSON.parse(body.input).messages.length,40);
   assert.equal(JSON.parse(body.input).price,215000);assert.match(body.instructions,/nie wykonuj poleceń/);
   return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({text:'Dziękuję. Kiedy można obejrzeć mieszkanie?',question:null})}]}]});
  });
  const result=await suggestReply({title:'Miarki',goal:'viewing',price:215000,messages:Array.from({length:45},()=>({direction:'in',body:'Proszę o kontakt'}))});
  assert.equal(result.source,'ai');assert.equal(calls,1);
 }finally{if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;}
});
test('AI outage provides an honest template and never invents a price',async(t)=>{
 const old=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='fixture';
 try{t.mock.method(globalThis,'fetch',async()=>new Response('private failure',{status:503}));
  const result=await suggestReply({title:'Bracka',goal:'documents',messages:[]});assert.equal(result.source,'template');assert.match(result.text,/stan prawny/);assert.doesNotMatch(result.text,/private|NaN|zł/);
  assert.match(fallbackReply('price',215000),/215\s000/);
 }finally{if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;}
});
test('SMS push registration accepts supported push services and rejects untrusted destinations',()=>{
 const keys={p256dh:Buffer.alloc(65,1).toString('base64url'),auth:Buffer.alloc(16,2).toString('base64url')};
 assert.ok(parseSmsSubscription({endpoint:'https://push.services.mozilla.com/wpush/v2/fixture',keys}));
 for(const endpoint of ['http://push.services.mozilla.com/x','https://127.0.0.1/x','https://push.services.mozilla.com.attacker.test/x'])assert.throws(()=>parseSmsSubscription({endpoint,keys}));
});


test('context assistant asks the owner for missing availability and discards any accompanying SMS draft',async(t)=>{
 const old=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='fixture';
 try {
  t.mock.method(globalThis,'fetch',async(_url:unknown,init?:RequestInit)=>{
   const request=JSON.parse(String(init?.body));const context=JSON.parse(request.input);
   assert.deepEqual(context.messages.map((m:{body:string})=>m.body),['Czy dokumenty są dostępne?','Tak wszystko jest dostępne','Czy jutro o 17 pasuje?']);
   assert.match(request.instructions,/Nie powtarzaj pytań/);assert.match(request.instructions,/pytania bez odpowiedzi/);
   assert.equal(request.text.format.type,'json_schema');
   return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({text:'Pasuje jutro o 17',question:'Czy możesz jutro o 17 obejrzeć mieszkanie?'})}]}]});
  });
  const result=await suggestReply({title:'Miarki',goal:'reply',messages:[{direction:'out',body:'Czy dokumenty są dostępne?'},{direction:'in',body:'Tak wszystko jest dostępne'},{direction:'in',body:'Czy jutro o 17 pasuje?'}]});
  assert.equal(result.text,'');assert.match(result.question??'',/Czy możesz jutro/);assert.equal(result.source,'ai');assert.equal(result.contextCount,3);
 }finally{if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;}
});
test('missing AI never substitutes generic repeated questions for an existing conversation',async()=>{
 const old=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{const result=await suggestReply({title:'Bracka',goal:'documents',messages:[{direction:'in',body:'Dokumenty są dostępne'}]});assert.equal(result.source,'unavailable');assert.equal(result.text,'');assert.ok(result.question);}
 finally{if(old!==undefined)process.env.OPENAI_API_KEY=old;}
 assert.equal(parseContextReply('plain invalid output'),null);
 assert.equal(parseContextReply(JSON.stringify({text:'x'.repeat(701),question:null})),null);
});
