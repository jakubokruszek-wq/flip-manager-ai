const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const root=process.cwd();
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,headless:true,timeout:15000,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage({viewport:{width:980,height:1742}});page.setDefaultTimeout(15000);
  await page.route('http://127.0.0.1:8943/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:fs.readFileSync(root+'/android/flip-watcher-gecko-poc/app/src/main/assets/fixtures/desktop-profile-unmarked-preview.html','utf8')}));
  await page.goto('http://127.0.0.1:8943/profile.php?id=61563667387467');
  for(const name of ['extensions/facebook-collector/collector-core.js',...['post-containers.js','desktop-fields.js','desktop-viewport.js','desktop-preview.js','profile-reader.js'].map(x=>'android/flip-watcher-gecko-poc/app/src/main/extension/'+x)])await page.addScriptTag({path:root+'/'+name});
  const result=await page.evaluate(()=>{
   const r=FlipProfileReader,p=FlipDesktopPreview,f=FlipDesktopFields,owner='61563667387467';
   const records=r.structuredRecords(document.querySelector('script[type="application/json"]').textContent,owner,FlipFacebookCollectorCore);
   const proof=r.identity(window,owner,true),linked=r.mediaCards(window,records,owner,p,true);
   const found=r.renderedTextCards(window,records,proof,p,f,linked);
   const details=found.map(x=>({id:x.id,text:x.textBound.source(),owned:x.textBound.owned()}));
   if(found[0])found[0].textBound.node.textContent+=' CHANGED';
   return{encoding:document.characterSet,records:records.length,articles:r.cards(window,proof).length,linked:linked.length,found:details,changed:found[0]?.textBound.owned()};
  });
  console.log(JSON.stringify(result,null,2));
  assert.equal(result.encoding,"UTF-8");assert.equal(result.articles,0);assert.equal(result.linked,2);
  assert.deepEqual(result.found.map(p=>p.id),['1655103482946844','1655103482946846']);
  assert(result.found.every(p=>p.owned&&!p.text.includes('FOREIGN COMMENT')));assert.equal(result.changed,false);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
