/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {addOperatorSessionCookie}=require("../test-support/browser-auth.cjs");
module.exports=async function smsBrowserFlow(browser,baseUrl,width){
  const page=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
  try {
    await addOperatorSessionCookie(page.context(),baseUrl);
    const snapshot={connection:null,threads:[],messages:[],listing:null};let sends=0;let diagnose=false;
    await page.route("**/api/sms",async route=>{
      const request=route.request();const body=request.method()==="POST"?request.postDataJSON():null;
      let json=snapshot;
      if(body?.action==="refresh"&&diagnose){const old=snapshot.messages.find(m=>m.id==="old-failure");old.status="failed";old.failure_code="SMS_PERMISSION";old.status_checked_at=new Date().toISOString();diagnose=false;json={ok:true,checked:1,unavailable:0};}
      if(body?.action==="deleteMessage"){const index=snapshot.messages.findIndex(m=>m.id===body.messageId);assert.ok(index>=0);snapshot.messages.splice(index,1);json={ok:true,removed:1};}
      if(body?.action==="clearFailed"){const before=snapshot.messages.length;snapshot.messages=snapshot.messages.filter(m=>m.status!=="failed");json={ok:true,removed:before-snapshot.messages.length};}
      if(body?.action==="devices")json={devices:[{id:"phone-one",name:"Telefon testowy"}]};
      if(body?.action==="connect"){snapshot.connection={id:"connection",device_id:"phone-one",device_name:"Telefon testowy",sim_number:1,enabled:true,last_webhook_error:"SIGNATURE_OR_TIME_INVALID"};json={ok:true};}
      if(body?.action==="updateSigningKey"){assert.equal(body.signingKey,"repaired-fixture-signing-key");snapshot.connection.last_webhook_error=null;snapshot.connection.signing_key_updated_at=new Date().toISOString();json={ok:true};}
      if(body?.action==="start"){snapshot.threads=[{id:"thread",listing_id:null,title:body.title,phone:body.phone,created_at:new Date().toISOString()}];json={threadId:"thread"};}
      if(body?.action==="send"){sends++;assert.equal(body.threadId,"thread");assert.match(body.commandId,/^[a-f\d-]{36}$/);snapshot.messages.push({id:body.commandId,thread_id:"thread",body:body.text,direction:"out",status:"queued",created_at:new Date().toISOString()});json={ok:true};}
      if(body?.action==="reconcile"){snapshot.messages[0].status="delivered";if(!snapshot.messages.some(m=>m.id==="reply"))snapshot.messages.push({id:"reply",thread_id:"thread",body:"Tak, oferta aktualna. Zapraszam jutro.",direction:"in",status:"received",created_at:new Date().toISOString()});json={ok:true};}
      await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(json)});
    });
    await page.goto(`${baseUrl}/sms`,{waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{name:"Rozmowy SMS",exact:true,level:1}).waitFor();
    await page.getByLabel("Login Cloud",{exact:true}).fill("fixture-login");
    await page.getByLabel("Hasło Cloud",{exact:true}).fill("fixture-password");
    await page.getByRole("button",{name:"Znajdź mój telefon"}).click();
    await page.getByLabel("Signing key z ustawień Webhooks").fill("fixture-signing-key");
    await page.getByRole("button",{name:"Połącz telefon",exact:true}).click();
    await page.getByText("Skonfigurowano: Telefon testowy · SIM 1",{exact:true}).waitFor();
    await page.getByText(/Ostatnia próba dostarczenia zdarzenia miała nieprawidłowy podpis/).waitFor();
    await page.getByLabel("Nowy Signing key",{exact:true}).fill("repaired-fixture-signing-key");
    await page.getByRole("button",{name:"Zapisz klucz odbierania"}).click();
    await page.getByText(/Klucz zapisany. Czekamy na podpisane zdarzenie/).waitFor();
    assert.equal(await page.getByLabel("Nowy Signing key",{exact:true}).inputValue(),"");
    assert.equal(sends,0,"repairing the callback key never sends a message");
    await page.getByLabel("Nazwa oferty / rozmowy").fill("Łódź, Polesie — test");
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600123456");
    await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").fill("215000");
    await page.getByRole("button",{name:"Przygotuj propozycję"}).click();
    const message=page.getByRole("textbox",{name:"Wiadomość",exact:true});
    assert.match(await message.inputValue(),/215\s000/);
    await page.getByRole("button",{name:"Wyślij z mojego telefonu"}).click();
    await page.getByLabel("Historia rozmowy").getByText(/Oczekuje na wysyłkę z telefonu/).waitFor();
    assert.equal(sends,1);
    assert.equal(await page.getByRole("button",{name:"Wyślij z mojego telefonu"}).isDisabled(),true);
    await page.getByRole("button",{name:"Sprawdź statusy"}).click();
    await page.getByLabel("Historia rozmowy").getByText("Tak, oferta aktualna. Zapraszam jutro.",{exact:true}).waitFor();
    await page.getByLabel("Historia rozmowy").getByText(/Doręczono/).waitFor();
    assert.equal(sends,1);
    // Historical failure explains the old attempt without claiming today's OS permissions.
    snapshot.messages.push({id:"old-failure",thread_id:"thread",body:"Stary test",direction:"out",status:"queued",created_at:new Date().toISOString()});
    diagnose=true;
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("button",{name:/Łódź, Polesie — test/}).click();
    await page.getByText(/Przy tej próbie Android odmówił zgody/).waitFor();
    assert.equal(sends,1,"passive refresh does not retry the old proposal");
    await page.getByRole("button",{name:"Przygotuj krótki test telefonu"}).click();
    assert.equal(await message.inputValue(),"Test połączenia Flip Manager.");
    page.once("dialog",dialog=>dialog.accept());
    await page.getByLabel("Historia rozmowy").locator("article").filter({hasText:"Stary test"}).getByRole("button",{name:"Usuń z historii"}).click();
    await page.getByText("Stary test",{exact:true}).waitFor({state:"hidden"});
    snapshot.messages.push({id:"another-failed",thread_id:"thread",body:"Nieudany test do usunięcia",direction:"out",status:"failed",failure_code:"EXPIRED",created_at:new Date().toISOString()});
    await page.getByRole("button",{name:"Sprawdź statusy"}).click();
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Usuń nieudane próby w tej rozmowie"}).click();
    await page.getByText("Nieudany test do usunięcia",{exact:true}).waitFor({state:"hidden"});
    assert.equal(sends,1,"history cleanup never resends messages");
    const size=await page.evaluate(()=>({w:document.documentElement.scrollWidth,i:innerWidth,storage:JSON.stringify({...localStorage,...sessionStorage})}));
    assert.ok(size.w<=size.i+1,`SMS screen overflows at ${width}px`);
    assert.doesNotMatch(size.storage,/fixture-password|fixture-signing-key/);
    fs.mkdirSync("/tmp/manager-home-review",{recursive:true});
    await page.screenshot({path:`/tmp/manager-home-review/sms-${width}.png`,fullPage:true});
  }finally{await page.close();}
};
