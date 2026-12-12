/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');
const {operatorUser, addOperatorSessionCookie, ensureProductionBuild} = require('../test-support/browser-auth.cjs');
const ID='11111111-1111-4111-8111-111111111111';
test('manual property, viewing, direct private documents, acquisition, costs, conflict and sale survive reload', {timeout:480000}, async()=>{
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
 await new Promise(r=>backend.listen(0,'127.0.0.1',r)); const authUrl=`http://127.0.0.1:${backend.address().port}`;
 const root=process.cwd(),nextBin=require.resolve('next/dist/bin/next');let app,browser;
 try{
  const env={...process.env,VERCEL_GIT_COMMIT_SHA:'1111111111111111111111111111111111111111',NEXT_PUBLIC_SUPABASE_URL:authUrl,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'browser-key',SUPABASE_SECRET_KEY:'browser-secret',SUPABASE_SERVICE_ROLE_KEY:'browser-secret'};
  await ensureProductionBuild(nextBin,root,env);
  app=spawn(process.execPath,[nextBin,'start','--hostname','127.0.0.1','--port','3189'],{env,stdio:['ignore','pipe','pipe']});let output='';app.stdout.on('data',x=>output+=x);app.stderr.on('data',x=>output+=x);
  for(let i=0;i<120;i++){try{if((await fetch('http://127.0.0.1:3189/login')).ok)break}catch{}await new Promise(r=>setTimeout(r,500));if(i===119)throw Error(output)}
  browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});const context=await browser.newContext({viewport:{width:390,height:844}});await addOperatorSessionCookie(context,'http://127.0.0.1:3189');const page=await context.newPage();page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:3189/properties/manual');await page.getByLabel('Adres',{exact:true}).fill('Testowa 7');await page.getByLabel('Tytuł',{exact:true}).fill('Mieszkanie testowe');await page.getByLabel('Cena (zł)',{exact:true}).fill('320000');await page.getByLabel('Powierzchnia (m²)',{exact:true}).fill('45');await page.getByRole('button',{name:'Zapisz nieruchomość',exact:true}).click();await page.waitForURL(`**/properties/${ID}`);
  const save=async()=>{await page.getByRole('button',{name:'Zapisz zmiany',exact:true}).click();await page.getByText('Zapisano zmiany.',{exact:true}).waitFor()};
  await page.getByRole('tab',{name:'Oglądanie',exact:true}).click();await page.getByLabel('Notatki z oglądania, ustalenia i negocjacje').fill('Instalacja do wymiany');for(const name of ['Instalacja elektryczna','Piony i instalacja wodna','Wilgoć i wentylacja','Okna','Ogrzewanie','Budynek i części wspólne','Stan prawny i opłaty','Układ pomieszczeń'])await page.getByRole('group',{name,exact:true}).getByRole('button',{name:['Budynek i części wspólne','Stan prawny i opłaty'].includes(name)?'Bez zastrzeżeń':name==='Układ pomieszczeń'?'Układ zostaje':'OK',exact:true}).click();await save();await page.reload();await page.getByRole('tab',{name:'Oglądanie',exact:true}).click();assert.equal(await page.getByLabel('Notatki z oglądania, ustalenia i negocjacje').inputValue(),'Instalacja do wymiany');
  assert.equal(await page.getByRole('group',{name:'Stan prawny i opłaty',exact:true}).getByRole('button',{name:'Do wymiany / naprawy',exact:true}).count(),0);
  await page.getByRole('tab',{name:'Kosztorys i opłacalność',exact:true}).click();
  const decision=page.getByRole('region',{name:'Decyzja o zakupie',exact:true});
  const summaryMetric=label=>decision.getByText(label,{exact:true}).locator('..');
  assert.match(await summaryMetric('Cena z ogłoszenia').innerText(),/320\s*000,00/);
  assert.match(await summaryMetric('Cena z ogłoszenia za m²').innerText(),/7\s*111,11/);
  assert.match(await summaryMetric('Metraż mieszkania').innerText(),/45 m²/);
  // Every monetary assumption uses thousands; persisted values stay in grosz.
  await page.getByLabel('Rozważana cena zakupu, tys. zł',{exact:true}).fill('360,12345');
  assert.equal(await page.getByRole('button',{name:'Wpisz pełną kwotę w zł',exact:true}).count(),0);
  assert.equal(await page.locator('[role="tabpanel"] input[aria-label$=", zł"]').count(),0);
  await save();assert.equal(workspace.data.offerPrice,36012345);
  assert.match(await summaryMetric('Cena z ogłoszenia').innerText(),/320\s*000,00/);
  assert.match(await summaryMetric('Cena z ogłoszenia za m²').innerText(),/7\s*111,11/);
  await page.getByLabel('Rozważana cena zakupu, tys. zł',{exact:true}).fill('');
  await page.getByRole('group',{name:'Stan: Instalacja elektryczna',exact:true}).getByRole('button',{name:'Do wymiany / naprawy',exact:true}).click();
  await page.getByLabel('Całkowity koszt: Instalacja elektryczna, tys. zł',{exact:true}).fill('4,5');
  assert.equal(await page.getByLabel('Ilość: Instalacja elektryczna',{exact:true}).count(),0);
  await save();assert.equal(workspace.data.assessment.repairs.electrical.override,450000);assert.equal(workspace.data.assessment.repairs.electrical.rate,null);
  await page.reload();await page.getByRole('tab',{name:'Kosztorys i opłacalność',exact:true}).click();
  assert.equal(await page.getByLabel('Całkowity koszt: Instalacja elektryczna, tys. zł',{exact:true}).inputValue(),'4.5');
  await page.getByRole('group',{name:'Stan: Instalacja elektryczna',exact:true}).getByRole('button',{name:'OK',exact:true}).click();
  // Screenshot regression: 2.5k/m² × 45m² is 112.5k, never a hidden blank area.
  await page.getByLabel('Wykończenie za m², tys. zł',{exact:true}).fill('2,5');
  await page.getByRole('button',{name:'Użyj powierzchni mieszkania: 45 m²',exact:true}).click();
  assert.equal(await page.getByLabel('Powierzchnia wykończenia, m²',{exact:true}).inputValue(),'45');
  await page.getByLabel('Powierzchnia wykończenia, m²',{exact:true}).fill('45');
  assert.match(await page.getByRole('region',{name:'Rozbicie kosztów prac',exact:true}).innerText(),/112[\s\u00a0]500/);
  await page.getByRole('group',{name:'Stan: Instalacja elektryczna',exact:true}).getByRole('button',{name:'Do wymiany / naprawy',exact:true}).click();
  await page.getByLabel('Całkowity koszt: Instalacja elektryczna, tys. zł',{exact:true}).fill('4500');
  await page.getByRole('button',{name:/Jeśli wpisana liczba miała oznaczać zł: ustaw/}).click();
  assert.equal(await page.getByLabel('Całkowity koszt: Instalacja elektryczna, tys. zł',{exact:true}).inputValue(),'4.5');
  await page.getByRole('group',{name:'Stan: Instalacja elektryczna',exact:true}).getByRole('button',{name:'OK',exact:true}).click();
  // Monthly costs, financing and taxes follow the same assumptions used for the purchase limit.
  await page.getByRole('group',{name:'Jak liczyć notariusza i formalności?',exact:true}).getByRole('button',{name:'Mam kwotę z kancelarii',exact:true}).click();
  for(const [name,value] of [['Szacowana cena sprzedaży, tys. zł','400'],['Minimalny zysk do zachowania po wpisanych kosztach, tys. zł','50'],['Wykończenie za m², tys. zł','1'],['Meble, AGD i pozostałe wyposażenie — łącznie, tys. zł','10'],['Czynsz administracyjny / miesiąc, tys. zł','0,4'],['Prąd / miesiąc, tys. zł','0,05'],['Ogrzewanie poza czynszem / miesiąc, tys. zł','0,05'],['Pozostałe opłaty / miesiąc, tys. zł','0'],['Pozostałe wydatki jednorazowe i planowane podatki, tys. zł','0'],['Notariusz, wypisy i opłaty sądowe — bez PCC, tys. zł','5'],['Zdjęcia, ogłoszenia i dokumenty do sprzedaży — łącznie, tys. zł','2']])await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByLabel('Planowany czas flipa, miesiące',{exact:true}).fill('4');await page.getByLabel('Powierzchnia wykończenia, m²',{exact:true}).fill('50');await page.getByLabel('Pośrednik przy sprzedaży — prowizja brutto, %',{exact:true}).fill('3');
  const limitText=await page.getByTestId('max-purchase').innerText();
  const limitZloty=Number(limitText.replace(/[^\d,]/g,'').replace(',','.'));
  const expectedLimitPerM2=new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(Math.round(limitZloty*100/45)/100);
  assert((await summaryMetric('Maksymalna cena zakupu za m²').innerText()).includes(expectedLimitPerM2));
  assert.match(await decision.innerText(),/Potrzebna obniżka/);
  assert.match(await decision.innerText(),/Prognoza zysku przy rozważanej cenie/);
  const firstLimit=await page.getByTestId('max-purchase').innerText();await page.getByLabel('Planowany czas flipa, miesiące',{exact:true}).fill('8');assert.notEqual(await page.getByTestId('max-purchase').innerText(),firstLimit);await page.getByLabel('Planowany czas flipa, miesiące',{exact:true}).fill('4');
  await page.getByRole('group',{name:'Wariant podatku przy zakupie',exact:true}).getByRole('button',{name:'Zakup opodatkowany VAT — PCC 0%',exact:true}).click();assert.match(await page.getByTestId('max-purchase').innerText(),/264/);await page.getByRole('group',{name:'Wariant podatku przy zakupie',exact:true}).getByRole('button',{name:'Rynek wtórny — PCC 2%',exact:true}).click();
  await page.getByRole('group',{name:'Sposób finansowania',exact:true}).getByRole('button',{name:'Pożyczka / kredyt — oblicz',exact:true}).click();await page.getByLabel('Pożyczony kapitał, tys. zł',{exact:true}).fill('100');await page.getByLabel('Oprocentowanie roczne, %',{exact:true}).fill('12');await page.getByLabel('Prowizja i opłaty finansowania — jednorazowo, tys. zł',{exact:true}).fill('1');assert.notEqual(await page.getByTestId('max-purchase').innerText(),firstLimit);await page.getByRole('group',{name:'Sposób finansowania',exact:true}).getByRole('button',{name:'Własne środki — bez odsetek',exact:true}).click();
  await save();assert.equal(workspace.data.assessment.repairs.electrical.condition,'ok');assert.equal(workspace.data.assessment.minimumProfit,5000000);assert.equal(workspace.data.expectedSalePrice,40000000);assert.equal(Object.values(workspace.data.assessment.running.monthly).reduce((a,b)=>a+b,0),50000);assert.equal(workspace.data.assessment.running.months,4);assert.equal(workspace.data.assessment.taxMode,'resale');
  await page.reload();await page.getByRole('tab',{name:'Kosztorys i opłacalność',exact:true}).click();assert.match(await page.getByTestId('max-purchase').innerText(),/258/);assert.equal(await page.getByLabel('Meble, AGD i pozostałe wyposażenie — łącznie, tys. zł',{exact:true}).inputValue(),'10');
  assert.equal(await page.locator('section').filter({has:page.getByRole('heading',{name:'Remont mieszkania — na podstawie oglądania',exact:true})}).evaluate(e=>getComputedStyle(e).backdropFilter),'none');
  fs.mkdirSync('test-artifacts',{recursive:true});for(const width of [375,390,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`pre-purchase overflow at ${width}`);await page.screenshot({path:`test-artifacts/assessment-${width}.png`,fullPage:true})}await page.setViewportSize({width:390,height:844});await page.getByRole('heading',{name:'Remont mieszkania — na podstawie oglądania',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:'test-artifacts/assessment-inspection-390.png'});
  await page.getByRole('tab',{name:'Zdjęcia i dokumenty'}).click();assert.equal(await page.getByRole('tab',{name:'Budżet i faktury'}).count(),0);await page.getByRole('group',{name:'Kategoria dokumentu',exact:true}).getByRole('button',{name:'Pozostałe dokumenty',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Akt i umowy',exact:true}).count(),0);const pdf=Buffer.alloc(5*1024*1024,32);pdf.write('%PDF-1.4\n');const galleryChooser=page.waitForEvent('filechooser');await page.getByLabel('Zdjęcia lub PDF (do 12 MB każdy)').click();await (await galleryChooser).setFiles({name:'akt.pdf',mimeType:'application/pdf',buffer:pdf});await page.getByText('akt.pdf',{exact:true}).waitFor();assert.equal(directBytes,pdf.length);assert.equal(files.length,1);
  await page.getByLabel('Zdjęcia lub PDF (do 12 MB każdy)').setInputFiles({name:'akt.pdf',mimeType:'application/pdf',buffer:pdf});await page.getByText('Zapisano 1 plików.',{exact:false}).waitFor();assert.equal(files.length,1);
  await page.getByRole('group',{name:'Kategoria dokumentu',exact:true}).getByRole('button',{name:'Oglądanie',exact:true}).click();
  const photo=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=4000;c.height=3000;const x=c.getContext('2d');x.fillStyle='#ddb64c';x.fillRect(0,0,c.width,c.height);return c.toDataURL('image/jpeg').split(',')[1]});
  assert.equal(await page.getByLabel('Zrób zdjęcie — aparat',{exact:true}).getAttribute('capture'),'environment');const cameraChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'Aparat systemowy',exact:true}).click();await (await cameraChooser).setFiles({name:'ogladanie.jpg',mimeType:'image/jpeg',buffer:Buffer.from(photo,'base64')});await page.getByText('ogladanie.jpg',{exact:true}).waitFor();assert.equal(files.length,2);
  const imageFile=files.find(f=>f.name==='ogladanie.jpg');const preview=await page.request.get(`http://127.0.0.1:3189/api/properties/${ID}/files/${imageFile.id}/preview`);assert.equal(preview.status(),200);const dim=await require('sharp')(await preview.body()).metadata();assert.ok(dim.width<=640&&dim.height<=640);assert.match(preview.headers()['cache-control'],/private/);assert.equal(objects.get(imageFile.path).length,Buffer.from(photo,'base64').length);
  // Capture a real JPEG from the browser video stream without opening Android's file chooser.
  await context.grantPermissions(['camera'],{origin:'http://127.0.0.1:3189'});
  let nativeChoosers=0;const chooserCount=()=>nativeChoosers++;page.on('filechooser',chooserCount);
  await page.getByRole('button',{name:'Zrób zdjęcie',exact:true}).click();
  await page.getByRole('region',{name:'Aparat w aplikacji',exact:true}).waitFor();
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v?.videoWidth>0&&v?.srcObject?.active});
  fs.mkdirSync('test-artifacts',{recursive:true});await page.screenshot({path:'test-artifacts/in-app-camera-390.png'});
  await page.evaluate(()=>{window.capturedTracks=[...document.querySelector('video').srcObject.getTracks()]});
  await page.getByRole('button',{name:'Zrób i zapisz zdjęcie',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('video'));
  assert.equal(nativeChoosers,0);page.off('filechooser',chooserCount);
  assert.equal(await page.evaluate(()=>window.capturedTracks.every(t=>t.readyState==='ended')),true);
  const captured=files.find(f=>f.name.startsWith('zdjecie-'));assert.ok(captured);assert.equal(captured.category,'viewing');
  const cameraImage=await require('sharp')(objects.get(captured.path)).metadata();assert.ok(Math.max(cameraImage.width,cameraImage.height)<=1600);assert.equal(files.length,3);
  await page.getByRole('button',{name:'Zrób zdjęcie',exact:true}).click();await page.waitForFunction(()=>document.querySelector('video')?.srcObject?.active);
  await page.evaluate(()=>{window.cancelledTracks=[...document.querySelector('video').srcObject.getTracks()]});
  await page.getByRole('button',{name:'Zamknij aparat',exact:true}).click();assert.equal(await page.evaluate(()=>window.cancelledTracks.every(t=>t.readyState==='ended')),true);assert.equal(files.length,3);
  await page.evaluate(()=>{window.originalGetUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))});
  await page.getByRole('button',{name:'Zrób zdjęcie',exact:true}).click();await page.getByRole('alert').filter({hasText:'Nie udało się otworzyć aparatu'}).waitFor();await page.getByRole('button',{name:'Zamknij aparat',exact:true}).click();assert.equal(files.length,3);
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async c=>{const stream=await window.originalGetUserMedia(c);window.lateTracks=stream.getTracks();await new Promise(r=>setTimeout(r,500));return stream}});
  await page.getByRole('button',{name:'Zrób zdjęcie',exact:true}).click();await page.getByRole('button',{name:'Zamknij aparat',exact:true}).click();await page.waitForFunction(()=>window.lateTracks?.length&&window.lateTracks.every(t=>t.readyState==='ended'));
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=window.originalGetUserMedia});
  const noFile=await page.request.get(`http://127.0.0.1:3189/api/properties/${ID}/files/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/preview`);assert.equal(noFile.status(),404);
  await page.getByRole('tab',{name:'Podsumowanie',exact:true}).click();await page.getByRole('button',{name:'Kupiona — utwórz inwestycję'}).click();await page.getByLabel('Faktyczna cena zakupu, tys. zł',{exact:true}).fill('300');await page.getByLabel('Data zakupu',{exact:true}).fill('2026-11-10');await page.getByRole('button',{name:'Potwierdź zakup i przenieś do Inwestycji'}).click();await page.waitForURL(`**/investments/${ID}`);assert.equal(property.id,ID);assert.equal(workspace.data.notes,'Instalacja do wymiany');assert.equal(files.length,3);
  await page.goto('http://127.0.0.1:3189/properties');assert.equal(await page.getByRole('heading',{name:'Mieszkanie testowe',exact:true}).count(),0);await page.goto('http://127.0.0.1:3189/investments');await page.getByRole('heading',{name:'Mieszkanie testowe',exact:true}).click();
  await page.getByRole('tab',{name:'Budżet i faktury'}).click();
  const invoice=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1600;c.height=800;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,1600,800);x.fillStyle='black';x.font='42px Arial';['Faktura VAT nr FV/123/2026','Sprzedawca NIP 1234563218','Data wystawienia: 2026-11-10','Farba i materialy remontowe','Razem brutto: 1234,56 PLN'].forEach((line,i)=>x.fillText(line,60,100+i*110));return c.toDataURL('image/png').split(',')[1]});
  assert.equal(await page.getByLabel('Zrób zdjęcie faktury — aparat',{exact:true}).getAttribute('capture'),'environment');
  await page.getByRole('button',{name:'Zrób zdjęcie faktury',exact:true}).click();await page.getByRole('region',{name:'Aparat w aplikacji',exact:true}).waitFor();await page.getByRole('button',{name:'Zamknij aparat',exact:true}).click();
  await page.getByLabel('Plik faktury — zdjęcie lub PDF').setInputFiles({name:'faktura-test.png',mimeType:'image/png',buffer:Buffer.from(invoice,'base64')});await page.getByText('Zdjęcie zapisane. Możesz wpisać dane ręcznie albo uruchomić OCR.',{exact:true}).waitFor();assert.equal(workspace.data.expenses.length,0);assert.equal(await page.getByLabel('Kwota brutto, zł',{exact:true}).inputValue(),'');await page.getByLabel('Wybierz zapisany plik do odczytu').selectOption('');assert.equal(await page.getByRole('button',{name:'Odczytaj dane ze zdjęcia (OCR)',exact:true}).count(),0);await page.getByLabel('Wybierz zapisany plik do odczytu').selectOption(files.find(f=>f.name==='faktura-test.png').id);await page.getByRole('button',{name:'Odczytaj dane ze zdjęcia (OCR)',exact:true}).click();await page.getByText('Uzupełniono pola:',{exact:false}).waitFor({timeout:180000});assert.equal(await page.getByLabel('Kwota brutto, zł',{exact:true}).inputValue(),'1234.56');assert.equal(await page.getByLabel('Numer faktury lub paragonu').inputValue(),'FV/123/2026');assert.equal(workspace.data.expenses.length,0);
  // A saved PDF can be selected for explicit AI reading without adding a second cost.
  await page.getByLabel('Wybierz zapisany plik do odczytu').selectOption(files.find(f=>f.name==='akt.pdf').id);
  assert.equal(await page.getByRole('button',{name:'Odczytaj dane ze zdjęcia (OCR)',exact:true}).count(),0);
  await page.route('**/read-invoice',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({text:'Faktura VAT nr FV/123/2026\nRazem brutto: 1234,56 PLN',supplier:'NIP 1234563218',invoiceNumber:'FV/123/2026',date:'2026-11-10',amount:123456})}));
  await page.getByRole('button',{name:'Odczytaj dokument przez AI',exact:true}).click();await page.getByText('Uzupełniono pola:',{exact:false}).waitFor();assert.equal(workspace.data.expenses.length,0);assert.equal(await page.getByLabel('Kwota brutto, zł',{exact:true}).inputValue(),'1234.56');await page.unroute('**/read-invoice');
  await page.getByRole('button',{name:'Potwierdź dane i dodaj koszt'}).click();await page.getByText('Koszt zapisany i uwzględniony w rozliczeniu.',{exact:true}).waitFor();assert.equal(workspace.data.expenses.length,1);
  // A saved document with unreadable fields must not retain data from another invoice.
  await page.getByLabel('Wybierz zapisany plik do odczytu').selectOption(files.find(f=>f.name==='akt.pdf').id);
  for(const [label,value] of [['Sprzedawca / NIP','Poprzedni sprzedawca'],['Numer faktury lub paragonu','OLD/123'],['Data dokumentu','2026-11-01'],['Kwota brutto, zł','999']])await page.getByLabel(label,{exact:true}).fill(value);
  await page.route('**/read-invoice',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({text:'Nieczytelne podsumowanie',supplier:'',invoiceNumber:'',date:'',amount:null})}));
  await page.getByRole('button',{name:'Odczytaj dokument przez AI',exact:true}).click();
  await page.getByText('Odczytano tekst, ale nie rozpoznano pól faktury.',{exact:false}).waitFor();
  for(const label of ['Sprzedawca / NIP','Numer faktury lub paragonu','Data dokumentu','Kwota brutto, zł'])assert.equal(await page.getByLabel(label,{exact:true}).inputValue(),'');
  assert.equal(await page.getByLabel('Opis kosztu',{exact:true}).inputValue(),'Faktura akt.pdf');assert.equal(workspace.data.expenses.length,1);await page.unroute('**/read-invoice');
  await page.getByRole('button',{name:'Usuń koszt z rozliczenia'}).click();await save();assert.equal(workspace.data.expenses.length,0);
  await page.getByLabel('Opis kosztu',{exact:true}).fill('Farba');await page.getByLabel('Sprzedawca / NIP').fill('Sklep');await page.getByLabel('Numer faktury lub paragonu').fill('FV/1');await page.getByLabel('Kwota brutto, zł',{exact:true}).fill('123,45');await page.getByRole('button',{name:'Potwierdź dane i dodaj koszt'}).click();await page.getByText('Koszt zapisany i uwzględniony w rozliczeniu.',{exact:true}).waitFor();assert.equal(workspace.data.expenses[0].amount,12345);
  await page.getByLabel('Opis kosztu',{exact:true}).fill('Powtórka');await page.getByLabel('Sprzedawca / NIP').fill('Sklep');await page.getByLabel('Numer faktury lub paragonu').fill('FV/1');await page.getByLabel('Kwota brutto, zł',{exact:true}).fill('123,45');await page.getByRole('button',{name:'Potwierdź dane i dodaj koszt'}).click();await page.getByRole('alert').filter({hasText:'już zapisane'}).waitFor();assert.equal(workspace.data.expenses.length,1);
  await page.reload();assert.equal(await page.getByRole('tab',{name:'Oglądanie',exact:true}).count(),0);await page.getByRole('tab',{name:'Sprzedaż',exact:true}).click();await page.getByLabel('Planowana cena sprzedaży, tys. zł').fill('390');workspace.version++;await page.getByRole('button',{name:'Zapisz zmiany',exact:true}).click();await page.getByRole('alert').filter({hasText:'Dane zmieniono w innym oknie'}).waitFor();assert.notEqual(workspace.data.expectedSalePrice,39000000);assert.equal(await page.getByLabel('Planowana cena sprzedaży, tys. zł').inputValue(),'390');await page.reload();
  await page.getByRole('tab',{name:'Sprzedaż',exact:true}).click();await page.getByLabel('Faktyczna cena sprzedaży, tys. zł').fill('350');await page.getByLabel('Data sprzedaży',{exact:true}).fill('2026-11-10');await page.getByRole('button',{name:'Oznacz jako sprzedaną i zapisz'}).click();await page.getByText('Zapisano zmiany.',{exact:true}).waitFor();assert.equal(workspace.data.stage,'sold');assert.equal(workspace.data.purchasePrice,30000000);assert.equal(workspace.data.expenses.length,1);
  await page.getByRole('tab',{name:'Wynik flipa',exact:true}).click();await page.getByRole('heading',{name:'Wynik flipa — plan i wykonanie',exact:true}).waitFor();
  assert.ok(workspace.data.resultPlan);const originalPlan=JSON.stringify(workspace.data.resultPlan);
  await page.getByText('Rzeczywisty wynik po wpisanych kosztach',{exact:true}).waitFor();
  for(const width of [390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:`test-artifacts/flip-result-${width}.png`,fullPage:true});}
  await page.getByRole('tab',{name:'Sprzedaż',exact:true}).click();await page.getByLabel('Planowana cena sprzedaży, tys. zł').fill('410');await save();assert.equal(JSON.stringify(workspace.data.resultPlan),originalPlan);
  const active=await page.request.get(`http://127.0.0.1:3189/api/properties/${ID}/workspace`);assert.equal(active.status(),200);assert.match(active.headers()['cache-control'],/no-store/);
  const invalid=await page.request.put(`http://127.0.0.1:3189/api/properties/${ID}/workspace`,{data:{version:workspace.version,data:{...workspace.data,expenses:[{...workspace.data.expenses[0],fileId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}]}}});assert.equal(invalid.status(),400);
  const foreign=await page.request.post(`http://127.0.0.1:3189/api/properties/${ID}/files`,{data:{action:'finalize',id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}});assert.equal(foreign.status(),400);
  const corrupt=await page.request.post(`http://127.0.0.1:3189/api/properties/${ID}/files`,{data:{action:'prepare',name:'corrupt.png',mime:'image/png',size:4,category:'invoice',sha256:'a'.repeat(64)}});const reservation=await corrupt.json();assert.equal(corrupt.status(),200);await fetch(reservation.uploadUrl,{method:'PUT',body:'oops'});const fail=await page.request.post(`http://127.0.0.1:3189/api/properties/${ID}/files`,{data:{action:'finalize',id:reservation.id}});assert.equal(fail.status(),400);assert.equal(files.length,4);
  fs.mkdirSync('test-artifacts',{recursive:true});for(const width of [375,390,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow at ${width}`);await page.screenshot({path:`test-artifacts/investment-${width}.png`,fullPage:true})}
  const anonymous=await browser.newContext();const apkHead=await anonymous.request.head('http://127.0.0.1:3189/api/android/flip-watcher-0.5.87.apk');assert.equal(apkHead.status(),200);assert.equal(apkHead.headers()['content-length'],'213802477');const androidPage=await anonymous.newPage();await androidPage.goto('http://127.0.0.1:3189/android');assert.equal(await androidPage.getByRole('link',{name:'Pobierz ZIP · 113 MB',exact:true}).getAttribute('href'),'/api/android/flip-watcher-0.5.137.zip');assert.equal(await androidPage.getByRole('link',{name:'Pobierz sam APK bez ZIP',exact:true}).getAttribute('href'),'/api/android/flip-watcher-0.5.137.apk');const latestZipHead=await anonymous.request.head('http://127.0.0.1:3189/api/android/flip-watcher-0.5.137.zip');assert.equal(latestZipHead.status(),200);assert.equal(latestZipHead.headers()['content-length'],'112547572');const latestApkHead=await anonymous.request.head('http://127.0.0.1:3189/api/android/flip-watcher-0.5.137.apk');assert.equal(latestApkHead.status(),200);assert.equal(latestApkHead.headers()['content-length'],'112547414');const zipHead=await anonymous.request.head('http://127.0.0.1:3189/api/android/flip-watcher-0.5.123.zip');assert.equal(zipHead.status(),200);assert.equal(zipHead.headers()['content-length'],'112476309');assert.equal(zipHead.headers()['content-type'],'application/zip');const rejected=await anonymous.request.put(`http://127.0.0.1:3189/api/properties/${ID}/workspace`,{data:{version:workspace.version,data:workspace.data}});assert.ok([401,403].includes(rejected.status()));const protectedRead=await anonymous.request.post(`http://127.0.0.1:3189/api/properties/${ID}/files/${imageFile.id}/read-invoice`);assert.ok([401,403].includes(protectedRead.status()));const missingRead=await page.request.post(`http://127.0.0.1:3189/api/properties/${ID}/files/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/read-invoice`);assert.equal(missingRead.status(),404);const protectedPreview=await anonymous.request.get(`http://127.0.0.1:3189/api/properties/${ID}/files/${imageFile.id}/preview`);assert.ok([401,403].includes(protectedPreview.status()));await anonymous.close();await page.getByRole('tab',{name:'Podsumowanie',exact:true}).click();await page.getByRole('button',{name:'Usuń',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Usuń nieruchomość',exact:true}).click();await page.waitForURL('**/investments');assert.equal(property,null);assert.equal(objects.size,0);
  // A never-resolving service-worker update must not trap Manager on Aktualizowanie.
  await page.route('**/api/build-info',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({commitSha:'2222222222222222222222222222222222222222',environment:'production'})}));
  await page.route('**/api/facebook-watcher/scheduler-settings',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,intervalMinutes:30})}));
  await page.goto('http://127.0.0.1:3189/settings');await page.getByTestId('version-updates-settings').waitFor();
  await page.evaluate(()=>{sessionStorage.setItem('upload-update-preserved','yes');Object.defineProperty(navigator.serviceWorker,'getRegistration',{configurable:true,value:()=>Promise.resolve({update:()=>new Promise(()=>{})})})});
  await page.getByRole('button',{name:'Sprawdź aktualizacje',exact:true}).click();await page.getByText('Dostępna aktualizacja: 2222222',{exact:true}).waitFor();const started=Date.now();await page.getByRole('button',{name:'Aktualizuj',exact:true}).click();await page.waitForURL(url=>url.searchParams.has('_app_update'),{timeout:10000});assert.ok(Date.now()-started<10000);assert.equal(await page.evaluate(()=>sessionStorage.getItem('upload-update-preserved')),'yes');

 }finally{if(browser){fs.mkdirSync('test-artifacts',{recursive:true});for(const context of browser.contexts())for(const p of context.pages()){await p.screenshot({path:'test-artifacts/last-page.png',fullPage:true}).catch(()=>{});fs.writeFileSync('test-artifacts/last-page.html',await p.content().catch(()=>''));}}await browser?.close();app?.kill('SIGTERM');await new Promise(r=>backend.close(r))}
});
