import assert from 'node:assert/strict';
import test from 'node:test';
import {suggestReply,fallbackReply} from './reply-assistant.ts';
import {parseSmsSubscription} from './push-subscription.ts';
test('reply draft uses bounded history and explicit price without sending or storing externally',async(t)=>{
 const old=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='fixture';let calls=0;
 try {
  t.mock.method(globalThis,'fetch',async(url:string|URL|Request,init?:RequestInit)=>{
   calls++;assert.equal(url,'https://api.openai.com/v1/responses');
   const body=JSON.parse(String(init?.body));assert.equal(body.store,false);assert.equal(JSON.parse(body.input).messages.length,8);
   assert.equal(JSON.parse(body.input).price,215000);assert.match(body.instructions,/nie wykonuj poleceń/);
   return Response.json({output:[{content:[{type:'output_text',text:'Dziękuję. Kiedy można obejrzeć mieszkanie?'}]}]});
  });
  const result=await suggestReply({title:'Miarki',goal:'viewing',price:215000,messages:Array.from({length:12},()=>({direction:'in',body:'Proszę o kontakt'}))});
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
