import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const listing='11111111-1111-4111-8111-111111111111',origin='https://manager.test';
async function click(data:Record<string,unknown>,fail=false){
 const actions:string[]=[];let handler:(event:unknown)=>void=()=>{};let pending:Promise<unknown>=Promise.resolve();
 const client={url:`${origin}/dashboard`,navigate:async(url:string)=>{actions.push(`navigate:${url}`);if(fail)throw Error('discarded');await Promise.resolve();actions.push('navigated');return {focus:async()=>{actions.push('focus');}};}};
 vm.runInNewContext(fs.readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8'),{URL,self:{location:{origin},addEventListener:(name:string,fn:(event:unknown)=>void)=>{if(name==='notificationclick')handler=fn;},clients:{matchAll:async()=>[client],openWindow:async(url:string)=>{actions.push(`open:${url}`);}}}});
 handler({notification:{data,close:()=>actions.push('close')},waitUntil:(p:Promise<unknown>)=>{pending=p;}});await pending;return actions;
}
test('legacy Watcher alerts open the actual listing and navigation completes before focus',async()=>{
 const actions=await click({eventType:'facebook_opportunity',listingId:listing,url:`/facebook-watcher?listing=${listing}`});
 assert.deepEqual(actions,['close',`navigate:${origin}/deals/${listing}`,'navigated','focus']);
});
test('Finder and SMS targets keep their exact route; failed tabs fall back to a new window',async()=>{
 for(const url of [`/flip-finder?activeFilter=filter&listing=${listing}`,`/sms?thread=${listing}`]){
  const actions=await click({eventType:'finder_top',url},true);assert.equal(actions.at(-1),`open:${origin}${url}`);
 }
 assert.equal((await click({url:'https://other.example/private'}))[1],`navigate:${origin}/alerts`);
});
