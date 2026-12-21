import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import sharp from "sharp";
const root=path.resolve(import.meta.dirname,"../..");
test("Android badge is a transparent silhouette rather than an opaque application square",async()=>{
 const {data,info}=await sharp(path.join(root,"public/icons/notification-badge.png")).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 assert.equal(info.width,96);assert.equal(info.height,96);assert.equal(data[3],0);assert.equal(data[(info.width-1)*4+3],0);
 let visible=0;for(let i=3;i<data.length;i+=4)if(data[i]>0)visible++;
 assert.ok(visible>100);assert.ok(visible<info.width*info.height/2,"transparent padding/negative space must survive the mask");
});
test("installed service worker uses the silhouette as small badge and retains the full-color main icon",async()=>{
 const handlers:Record<string,(event:unknown)=>void>={};let result:Record<string,unknown>|null=null;let pending:Promise<unknown>=Promise.resolve();
 vm.runInNewContext(fs.readFileSync(path.join(root,"public/sw.js"),"utf8"),{self:{addEventListener:(name:string,handler:(event:unknown)=>void)=>{handlers[name]=handler;},registration:{showNotification:async(_title:string,options:Record<string,unknown>)=>{result=options;}}}});
 handlers.push({data:{json:()=>({title:"Test",body:"Message",data:{url:"/flip-finder"}})},waitUntil:(value:Promise<unknown>)=>{pending=value;}});
 await pending;
 assert.equal((result as unknown as Record<string,unknown>).badge,"/icons/notification-badge.png");
 assert.equal((result as unknown as Record<string,unknown>).icon,"/icons/flip-manager-192.png");
});
