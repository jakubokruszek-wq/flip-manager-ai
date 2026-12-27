/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict"),path=require("node:path"),{chromium}=require("playwright");
const base=path.resolve("android/flip-watcher-gecko-poc/app/src/main/extension");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:["--no-sandbox"]});
 const page=await browser.newPage({viewport:{width:980,height:900}});
 const errors=[];page.on("pageerror",error=>errors.push(error.message));
 const group="1234567890123",id="550000000000091",url=`https://www.facebook.com/groups/${group}/posts/${id}/`;
 let passed=0;
 async function check(name,body,expected,{link=url,more=false,after=null}={}){
  await page.setContent(`<!doctype html><body style="margin:0"><article role="article" style="padding:20px"><a href="${link}">Post</a>${body}</article></body>`);
  for(const file of [path.resolve("extensions/facebook-collector/collector-core.js"),path.join(base,"desktop-fields.js"),path.join(base,"post-containers.js"),path.join(base,"desktop-preview.js")])await page.addScriptTag({path:file});
  await page.bringToFront();
  const result=await page.evaluate(async({group,id,more,after})=>{
   const p=window.FlipDesktopPreview,core=window.FlipFacebookCollectorCore,fields=window.FlipDesktopFields;
   const model=p.createModel(core,fields,group,true);p.readDOM(window,model,core,group);
   let clicked=0;document.querySelectorAll("button,[role=button]").forEach(button=>button.addEventListener("click",()=>clicked++));
   if(more){const expanded=await p.expandOwnMessage(window,core,group,new Set(model.rows().map(r=>r.postId)),new Set(),p.zero(),async()=>true,()=>true);
    if(expanded&&typeof expanded==="object"){await new Promise(r=>setTimeout(r,500));p.readDOM(window,model,core,group);}}
   const full=model.postTexts()[0]?.text;
   if(after){document.getElementById("body").textContent=after;p.readDOM(window,model,core,group);}
   return {previews:p.plainTextPreviewNodes(document.querySelector('article'),id).length,rows:model.rows(),texts:model.postTexts(),clicked,full,debug:{img:document.querySelector('img')?.getBoundingClientRect().toJSON(),ownText:p.ownMessageText(document.querySelector("article")),rect:document.querySelector("[dir=auto]")?.getBoundingClientRect().toJSON(),fields:fields.previewFields({postText:document.querySelector("[dir=auto]")?.innerText??""}),cardId:p.ownCardId(document.querySelector("article"),core,group)}};
  },{group,id,more,after});
  try{await expected(result);}catch(error){console.error(JSON.stringify({name,result}));throw error;}passed++;console.log("PASS "+name);
 }
 const prefix="Sprzedam mieszkanie w Łodzi na ulicy Testowej";
 const full=prefix+". 42 m2. 2 pokoje. Cena 319000 zł. Pierwsze piętro w bloku.";
 const text='<div dir="auto" id="body">'+full+'</div>';
 try{
  await check("unmarked own full body",text,r=>{assert.equal(r.texts[0].text,full);assert.equal(r.rows[0].price,319000);});
  await check("own delayed disclosure before numeric fields",'<div dir="auto" id="body">'+prefix+'… <button onclick="setTimeout(()=>{document.getElementById(\'body\').textContent='+JSON.stringify(full).replaceAll('"','&quot;')+'},450)">Zobacz więcej</button></div><div role="comment"><div dir="auto">Sprzedam mieszkanie 999m2 999999 zł</div></div>',r=>{assert.equal(r.clicked,1);assert.equal(r.texts[0].text,full);assert.equal(r.rows[0].price,319000);assert(!r.texts[0].text.includes("999999"));},{more:true,after:prefix+"…"});
  await check("collapsed own view preserves expanded text",text,r=>{assert.equal(r.texts[0].text,full);assert.equal(r.full,full);},{after:prefix+"…"});
  const split='<section><div dir="auto">'+prefix+'</div><div dir="auto">42 m2. 2 pokoje.</div><div dir="auto">Cena 319000 zł.</div></section>';
  await check("split sale without photos",split,r=>{assert.equal(r.rows[0].price,319000);assert.equal(r.rows[0].area,42);assert.equal(r.previews,1);});
  await check("inline key emoji and collapsed spaces",'<div dir="auto"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="16" height="16" alt="🔑">'+full.replace("Cena ","Cena   ")+'</div>',r=>{assert.equal(r.rows[0].price,319000);assert.equal(r.previews,1);});
  await check("deep own description",'<div>'.repeat(16)+text+'</div>'.repeat(16),r=>assert.equal(r.texts[0].text,full));
  for(const [name,body] of [
   ["price from comment",'<section><div dir="auto">'+prefix+' 42 m2</div><div role="comment" dir="auto">Cena 999999 zł</div></section>'],
   ["two unrelated prices",'<section><div dir="auto">'+prefix+' 42 m2</div><div dir="auto">Cena 310000 zł</div><div dir="auto">Cena 420000 zł</div></section>'],
   ["comment body",'<div role="comment">'+text+'</div>'],
   ["quoted body",'<blockquote>'+text+'</blockquote>'],
   ["form body",'<form>'+text+'<input></form>'],
   ["shared body",'<div data-testid="shared_story">'+text+'</div>'],
   ["oversized emoji",'<div dir="auto">'+full+'<img style="display:block;width:300px;height:300px" alt="🔑"></div>'],
   ["image wrapper",'<div dir="auto">'+full+'<img alt="photo"></div>'],
   ["ambiguous own messages",text+'<div dir="auto">Sprzedam mieszkanie 51 m2. Cena 300000 zł.</div>'],
   ["unknown action",'<div dir="auto">'+prefix+'… <button>Zobacz komentarze</button></div>'],
   ["two actions",'<div dir="auto">'+prefix+'… <button>Zobacz więcej</button><button>Udostępnij</button></div>'],
   ["wanted body",'<div dir="auto">Szukam mieszkania w Łodzi na Testowej… <button>Zobacz więcej</button></div>'],
   ["unbound sibling disclosure",'<div dir="auto">'+prefix+'…</div><button>Zobacz więcej</button>'],
  ])await check(name,body,r=>{assert.deepEqual(r.texts,[]);assert.equal(r.clicked,0);},{more:true});
  await check("foreign group",text,r=>assert.deepEqual(r.rows,[]),{link:url.replace(group,"9999999999999")});
  await check("two different post identities",text+'<a href="'+url.replace(id,"550000000000092")+'">Other post</a>',r=>assert.deepEqual(r.rows,[]));
  const long=full+" "+("Szczegóły mieszkania. ".repeat(130))+"Koniec opisu.";
  await check("long own description is retained",'<div dir="auto">'+long+'</div>',r=>assert.equal(r.texts[0].text,long));
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed,pageErrors:errors.length}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
