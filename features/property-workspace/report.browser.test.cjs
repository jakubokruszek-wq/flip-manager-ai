/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');
const {operatorUser, addOperatorSessionCookie, ensureProductionBuild} = require('../test-support/browser-auth.cjs');
const ID='11111111-1111-4111-8111-111111111111';
test('investment report persists selection, prints exact financial result with private photos and protects access', {timeout:480000}, async()=>{
 let property=null, workspace=null; const files=[], uploads=[], events=[], objects=new Map(); let directBytes=0;
 const backend=http.createServer(async(req,res)=>{
  res.setHeader('access-control-allow-origin','*');res.setHeader('access-control-allow-methods','GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');res.setHeader('access-control-allow-headers','*');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  const u=new URL(req.url,'http://localhost'); const chunks=[]; for await(const chunk of req)chunks.push(chunk); const bytes=Buffer.concat(chunks);let body={};try{body=JSON.parse(bytes.toString()||'{}')}catch{}
  const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value))};
  const matches=row=>[...u.searchParams].every(([key,value])=>value.startsWith('eq.')?String(row[key])===value.slice(3):value.startsWith('in.(')?value.slice(4,-1).split(',').includes(String(row[key])):value.startsWith('lt.')?String(row[key])<value.slice(3):true);
  if(u.pathname==='/auth/v1/user')return send(operatorUser);
  if(u.pathname.startsWith('/storage/v1/')){
   const marker='/property-workspace-private/'; const pos=u.pathname.indexOf(marker);const key=pos>=0?decodeURIComponent(u.pathname.slice(pos+marker.length)):'';
   if(u.pathname.startsWith('/storage/v1/object/upload/sign/')&&req.method==='POST')return send({url:`/object/upload/sign/property-workspace-private/${key}?token=test`});
   if(req.method==='POST'&&u.pathname.startsWith('/storage/v1/object/list/'))return send([...objects.keys()].filter(p=>p.startsWith(body.prefix+'/')).map(p=>({id:p,name:p.slice(body.prefix.length+1)})));
   if(req.method==='PUT'){objects.set(key,bytes);directBytes=Math.max(directBytes,bytes.length);return send({Key:key});}
   if(u.pathname==='/storage/v1/object/sign/property-workspace-private')return send(body.paths.map(p=>({path:p,signedURL:`/object/sign/property-workspace-private/${p}?token=test`,error:null})));
   if(req.method==='GET'){const data=objects.get(key);if(!data)return send({},404);res.writeHead(200,{'content-type':key.endsWith('.pdf')?'application/pdf':'image/png'});res.end(data);return;}
   if(req.method==='DELETE'){for(const p of body.prefixes??[])objects.delete(p);return send([]);}
  }
  if(u.pathname==='/rest/v1/rpc/save_property_workspace'){
   if((workspace?.version??0)!==body.p_expected_version)return send({message:'WORKSPACE_CONFLICT',code:'40001'},409);
   workspace={property_id:ID,owner_id:operatorUser.id,data:body.p_data,version:(workspace?.version??0)+1};property.status=['acquired','renovation','listed','sold'].includes(body.p_data.stage)?body.p_data.stage:'analysis';events.push({version:workspace.version,stage:body.p_data.stage,expense_count:body.p_data.expenses.length,task_count:body.p_data.tasks.length,created_at:new Date().toISOString()});return send(workspace.version);
  }
  if(u.pathname==='/rest/v1/properties'){
   if(req.method==='DELETE'){property=null;workspace=null;files.length=0;uploads.length=0;events.length=0;return send(null)}
   if(req.method==='POST'){property={id:ID,created_at:new Date().toISOString(),...body};return send({id:ID},201)}
   return send(req.headers.accept?.includes('vnd.pgrst.object')?property:property?[property]:[]);
  }
  const table=u.pathname.split('/').pop();let rows=table==='property_workspaces'?(workspace?[workspace]:[]):table==='property_workspace_files'?files:table==='property_workspace_uploads'?uploads:table==='property_workspace_events'?events:[];
  if(req.method==='POST'&&['property_workspace_uploads','property_workspace_files'].includes(table)){rows.push({created_at:new Date().toISOString(),expires_at:new Date(Date.now()+7200000).toISOString(),...body});return send(null,201)}
  if(req.method==='DELETE'){for(let i=rows.length-1;i>=0;i--)if(matches(rows[i]))rows.splice(i,1);return send(null)}
  if(req.method==='PATCH'){const found=rows.find(matches);if(found)Object.assign(found,body);return send(found??null)}
  rows=rows.filter(matches);if(req.method==='HEAD'){res.setHeader('content-range',`0-${rows.length-1}/${rows.length}`);res.writeHead(200);res.end();return;}
  return send(req.headers.accept?.includes('vnd.pgrst.object')?(rows[0]??null):rows);
 });
 await new Promise(r=>backend.listen(Number(process.env.REPORT_BACKEND_PORT ?? 0),'127.0.0.1',r)); const authUrl=`http://127.0.0.1:${backend.address().port}`;
 const root=process.cwd(),nextBin=require.resolve('next/dist/bin/next');let app,browser;
 try{
  const {emptyWorkspace,categories}=await import('./model.ts');
  const {captureResultPlan}=await import('./result-model.ts');
  const data={...emptyWorkspace(),stage:'sold',purchasePrice:58500000,purchaseDate:'2026-01-15',salePrice:88000000,saleDate:'2026-11-15',expectedSalePrice:86813800,targetDate:'2026-07-15',budgets:Object.fromEntries(Object.keys(categories).map(k=>[k,k==='renovation'?14787500:0]))};
  data.resultPlan=captureResultPlan(data);
  data.expenses=[{id:'10000000-0000-4000-8000-000000000001',description:'Remont',supplier:'PRYWATNY DOSTAWCA',invoiceNumber:'TAJNA FAKTURA',date:'2026-06-01',amount:11778800,category:'renovation',paid:false,refund:false,fileId:null},{id:'10000000-0000-4000-8000-000000000002',description:'Pozostałe koszty',supplier:'',invoiceNumber:'',date:'2026-06-01',amount:3883300,category:'other',paid:true,refund:false,fileId:null}];
  property={id:ID,status:'sold',title:'Inwestycja testowa',address:'Testowa 7',price:585000,area:64,rooms:3,floor:4,images:[],notes:'PRYWATNY OPIS',original_url:null};
  workspace={property_id:ID,owner_id:operatorUser.id,data,version:1};
  const photo=await require('sharp')({create:{width:800,height:600,channels:3,background:'#bf9b45'}}).png().toBuffer();
  for(const [i,category] of ['before','during','after','deed'].entries()){const id=`20000000-0000-4000-8000-00000000000${i+1}`,path=`${operatorUser.id}/${ID}/${id}.png`;objects.set(path,photo);files.push({id,path,property_id:ID,owner_id:operatorUser.id,name:category==='deed'?'TAJNY AKT':'Salon '+category,category,mime:'image/png',size:photo.length,created_at:'2026-06-01T10:00:00Z'});}
  const env={...process.env,VERCEL_GIT_COMMIT_SHA:'1111111111111111111111111111111111111111',NEXT_PUBLIC_SUPABASE_URL:authUrl,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'browser-key',SUPABASE_SECRET_KEY:'browser-secret',SUPABASE_SERVICE_ROLE_KEY:'browser-secret'};
  await ensureProductionBuild(nextBin,root,env);
  app=spawn(process.execPath,[nextBin,'start','--hostname','127.0.0.1','--port','3191'],{env,stdio:['ignore','pipe','pipe']});let output='';app.stdout.on('data',x=>output+=x);app.stderr.on('data',x=>output+=x);
  for(let i=0;i<120;i++){try{if((await fetch('http://127.0.0.1:3191/login')).ok)break}catch{}await new Promise(r=>setTimeout(r,500));if(i===119)throw Error(output)}
  browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});const context=await browser.newContext({viewport:{width:390,height:844}});await addOperatorSessionCookie(context,'http://127.0.0.1:3191');const page=await context.newPage();page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:3191/investments/${ID}`);
  await page.getByRole('tab',{name:'Raport PDF',exact:true}).click();
  await page.getByLabel('Zakres prac w raporcie').fill('Wymiana instalacji i remont kuchni.');
  await page.getByLabel('Co poszło inaczej i wnioski do kolejnych inwestycji').fill('<script>window.reportInjected=true</script> Opóźniona decyzja administracji.');
  await page.getByText('Etapy na osi czasu (0)',{exact:true}).click();
  await page.getByLabel('Data etapu raportu').fill('2026-02-01');await page.getByLabel('Opis etapu raportu').fill('Start remontu');await page.getByRole('button',{name:'Dodaj etap do raportu',exact:true}).click();
  await page.getByText('Zdjęcie główne i zdjęcia do raportu',{exact:true}).click();
  await page.getByRole('button',{name:'Wybierz zdjęcia etapów (maks. 60)',exact:true}).click();
  await page.getByRole('button',{name:'Ustaw jako zdjęcie główne',exact:true}).last().click();
  const originalPlan=structuredClone(workspace.data.resultPlan);
  await page.getByRole('button',{name:'Zapisz i otwórz raport do PDF',exact:true}).click();await page.waitForURL(`**/investments/${ID}/report`);
  assert.equal(workspace.data.report.photoIds.length,3);assert.equal(workspace.data.report.coverId,files[2].id);assert.deepEqual(workspace.data.resultPlan,originalPlan);
  await page.reload();await page.getByRole('heading',{name:'Wszystkie zapisane koszty',exact:true}).waitFor();
  const report=page.getByRole('article',{name:'Raport inwestycji',exact:true});assert.match(await report.innerText(),/138[\s\u00a0]379,00/);assert.match(await report.innerText(),/18,7%/);assert.match(await report.innerText(),/Start remontu/);assert.equal(await page.evaluate(()=>window.reportInjected),undefined);
  assert.equal(await report.getByRole('img').count(),4);await page.waitForFunction(()=>[...document.querySelectorAll('.investment-report img')].every(i=>i.complete&&i.naturalWidth>0));assert.equal(await report.getByText('TAJNY AKT').count(),0);assert.equal(await report.getByText('PRYWATNY DOSTAWCA').count(),0);assert.equal(await report.getByText('TAJNA FAKTURA').count(),0);
  for(const width of [390,1280]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);fs.mkdirSync('test-artifacts',{recursive:true});await page.screenshot({path:`test-artifacts/investment-report-${width}.png`,fullPage:true});}
  await page.emulateMedia({media:'print'});assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light');assert.equal(await page.locator('.ir-no-print').isVisible(),false);await page.pdf({path:'test-artifacts/investment-report.pdf',format:'A4',printBackground:true});assert(fs.statSync('test-artifacts/investment-report.pdf').size>10000);await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>{window.print=()=>{window.printCalled=true;}});await page.getByRole('button',{name:'Drukuj / zapisz PDF',exact:true}).click();await page.waitForFunction(()=>window.printCalled===true);
  const anonymous=await browser.newContext();const guest=await anonymous.newPage();await guest.goto(`http://127.0.0.1:3191/investments/${ID}/report`);assert.match(guest.url(),/\/login/);await anonymous.close();
  const badImage=await context.route(`**/api/properties/${ID}/files/*/preview`,route=>route.fulfill({status:404}));
  await page.reload();await page.getByRole('button',{name:'Drukuj / zapisz PDF',exact:true}).click();await page.getByRole('status').getByText(/Nie wczytały się wszystkie zdjęcia/).waitFor();assert.equal(await page.evaluate(()=>window.printCalled),undefined);await context.unroute(`**/api/properties/${ID}/files/*/preview`,badImage);
  workspace.owner_id='99999999-9999-4999-8999-999999999999';await page.reload();assert.equal(await page.getByRole('article',{name:'Raport inwestycji',exact:true}).count(),0);
 }finally{await browser?.close();app?.kill('SIGTERM');await new Promise(r=>backend.close(r))}
});
