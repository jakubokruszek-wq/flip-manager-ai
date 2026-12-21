/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {addOperatorSessionCookie}=require("../test-support/browser-auth.cjs");
module.exports=async function smsBrowserFlow(browser,baseUrl,width){
  const page=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
  try {
    await addOperatorSessionCookie(page.context(),baseUrl);
    const snapshot={connection:null,threads:[],messages:[],listing:null};let sends=0;let diagnose=false;
    await page.route(/\/api\/sms(?:\?|$)/,async route=>{
      const request=route.request();const body=request.method()==="POST"?request.postDataJSON():null;
      const listingId=new URL(request.url()).searchParams.get("listing");
      const listing=listingId?{id:listingId,title:listingId.startsWith("1111")?"Miarki 3 m.17":"Bracka 9",address:"Łódź",description:"",original_url:"https://example.test/offer"}:null;
      let json={...snapshot,listing};
      if(body?.action==="refresh"&&diagnose){const old=snapshot.messages.find(m=>m.id==="old-failure");old.status="failed";old.failure_code="SMS_PERMISSION";old.status_checked_at=new Date().toISOString();diagnose=false;json={ok:true,checked:1,unavailable:0};}
      if(body?.action==="deleteMessage"){const index=snapshot.messages.findIndex(m=>m.id===body.messageId);assert.ok(index>=0);snapshot.messages.splice(index,1);json={ok:true,removed:1};}
      if(body?.action==="clearFailed"){const before=snapshot.messages.length;snapshot.messages=snapshot.messages.filter(m=>m.status!=="failed");json={ok:true,removed:before-snapshot.messages.length};}
      if(body?.action==="deleteThread"){snapshot.threads=snapshot.threads.filter(t=>t.id!==body.threadId);snapshot.messages=snapshot.messages.filter(m=>m.thread_id!==body.threadId);json={ok:true};}
      if(body?.action==="markRead"){for(const m of snapshot.messages)if(body.messageIds.includes(m.id))m.read_at=new Date().toISOString();json={ok:true};}
      if(body?.action==="setStage"){snapshot.threads.find(t=>t.id===body.threadId).stage=body.stage;json={ok:true};}
      if(body?.action==="suggestReply")json=body.notes?{text:"Dziękuję za odpowiedź. Mogę jutro po 17. Kiedy można obejrzeć mieszkanie?",question:null,source:"ai"}:{text:"",question:"Kiedy możesz obejrzeć mieszkanie?",source:"ai"};
      if(body?.action==="devices")json={devices:[{id:"phone-one",name:"Telefon testowy"}]};
      if(body?.action==="connect"){snapshot.connection={id:"connection",device_id:"phone-one",device_name:"Telefon testowy",sim_number:1,enabled:true,last_webhook_error:"SIGNATURE_OR_TIME_INVALID"};json={ok:true};}
      if(body?.action==="updateSigningKey"){assert.equal(body.signingKey,"repaired-fixture-signing-key");snapshot.connection.last_webhook_error=null;snapshot.connection.signing_key_updated_at=new Date().toISOString();json={ok:true};}
      if(body?.action==="start"){const id=snapshot.threads.length?`thread-${snapshot.threads.length+1}`:"thread";snapshot.threads.push({id,listing_id:body.listingId??null,title:body.title,phone:body.phone,created_at:new Date().toISOString()});json={threadId:id};}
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
    await page.getByLabel("Mieszkanie / temat rozmowy").fill("Łódź, Polesie — test");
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
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Usuń numer +48600123456 i rozmowę",exact:true}).click();
    await page.getByRole("button",{name:"Usuń numer +48600123456 i rozmowę",exact:true}).waitFor({state:"hidden"});
    assert.equal(await page.getByLabel("Telefon sprzedającego",{exact:true}).inputValue(),"");
    assert.equal(sends,1,"deleting a number never sends or cancels an SMS");
    await page.getByLabel("Mieszkanie / temat rozmowy").fill("Miarki");
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600222333");
    await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    await page.getByRole("heading",{name:"Miarki",exact:true}).waitFor();
    await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").fill("112000");
    await page.getByRole("link",{name:"Nowa rozmowa / inne mieszkanie",exact:true}).click();
    await page.getByLabel("Mieszkanie / temat rozmowy").waitFor();
    assert.equal(await page.getByLabel("Telefon sprzedającego",{exact:true}).inputValue(),"");
    assert.equal(await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).isChecked(),false);
    await page.getByLabel("Mieszkanie / temat rozmowy").fill("Bracka");
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600333444");
    await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    await page.getByRole("heading",{name:"Bracka",exact:true}).waitFor();
    assert.equal(await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").inputValue(),"");
    assert.equal(await page.getByRole("textbox",{name:"Wiadomość",exact:true}).inputValue(),"");
    assert.equal(sends,1,"new apartment creation cannot send a proposal automatically");
    await page.getByLabel("Status sprawy",{exact:true}).selectOption("viewing");
    await page.waitForFunction(()=>document.querySelector('select')?.value==="viewing");
    await page.getByLabel("Cel odpowiedzi",{exact:true}).selectOption("viewing");
    await page.getByRole("button",{name:"Przygotuj odpowiedź do sprawdzenia",exact:true}).click();
    await page.getByText("Kiedy możesz obejrzeć mieszkanie?",{exact:true}).waitFor();
    assert.equal(await page.getByRole("textbox",{name:"Wiadomość",exact:true}).inputValue(),"");
    assert.equal(sends,1,"asking the owner for clarification never sends an SMS");
    await page.getByLabel("Twoje wskazówki (opcjonalnie)",{exact:true}).fill("Mogę jutro po 17.");
    await page.getByRole("button",{name:"Przygotuj odpowiedź do sprawdzenia",exact:true}).click();
    await page.getByText(/Szkic AI gotowy/).waitFor();
    assert.match(await page.getByRole("textbox",{name:"Wiadomość",exact:true}).inputValue(),/obejrzeć/);
    assert.equal(sends,1,"AI draft never sends a message");
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("button",{name:/Bracka/}).click();
    assert.equal(await page.getByLabel("Status sprawy",{exact:true}).inputValue(),"viewing");
    const listingA="11111111-1111-4111-8111-111111111111",listingB="22222222-2222-4222-8222-222222222222";
    await page.goto(`${baseUrl}/sms?listing=${listingA}&new=1`,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.querySelector('input[maxlength="200"]')?.value==="Miarki 3 m.17");
    assert.equal(await page.getByLabel("Telefon sprzedającego",{exact:true}).inputValue(),"");
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600222333");await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").fill("112000");
    await page.goto(`${baseUrl}/sms?listing=${listingB}&new=1`,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.querySelector('input[maxlength="200"]')?.value==="Bracka 9");
    assert.equal(await page.getByLabel("Telefon sprzedającego",{exact:true}).inputValue(),"");
    assert.equal(await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).isChecked(),false);
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600333444");await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    assert.equal(await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").inputValue(),"");
    assert.equal(await page.getByRole("textbox",{name:"Wiadomość",exact:true}).inputValue(),"");
    assert.ok(snapshot.threads.some(t=>t.listing_id===listingA));assert.ok(snapshot.threads.some(t=>t.listing_id===listingB));
    assert.equal(sends,1,"listing entry points never send without an explicit Send");
    const pushThread="33333333-3333-4333-8333-333333333333";
    snapshot.threads.at(-1).id=pushThread;
    snapshot.messages.push({id:"visual-out",thread_id:pushThread,direction:"out",body:"Czy możemy obejrzeć mieszkanie jutro po 17? Proszę również o dokumenty przed spotkaniem.",status:"delivered",created_at:new Date().toISOString()});
    snapshot.messages.push({id:"push-reply",thread_id:pushThread,direction:"in",body:"Nowa odpowiedź do właściwego mieszkania",status:"received",created_at:new Date().toISOString()});
    await page.goto(`${baseUrl}/sms?thread=${pushThread}`,{waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{name:"Bracka 9",exact:true}).waitFor();
    await page.getByLabel("Historia rozmowy").getByText("Nowa odpowiedź do właściwego mieszkania",{exact:true}).waitFor();
    await page.waitForFunction(()=>!document.body.innerText.includes("Nowa odpowiedź\n"));
    assert.equal(sends,1,"opening an incoming notification never sends SMS");
    const palette=await page.evaluate(()=>{
      const outgoing=document.querySelector('article[data-direction="out"]');const incoming=document.querySelector('article[data-direction="in"]');
      const ai=document.querySelector('select[aria-label="Cel odpowiedzi"]')?.closest('div');const composer=document.querySelector('section[aria-label="Napisz wiadomość"]');
      return {out:outgoing?getComputedStyle(outgoing).backgroundColor:null,in:incoming?getComputedStyle(incoming).backgroundColor:null,ai:ai?getComputedStyle(ai).backgroundColor:null,composer:composer?getComputedStyle(composer).backgroundColor:null,colors:[outgoing,incoming].map(el=>el?{background:getComputedStyle(el).backgroundColor,text:getComputedStyle(el).color}:null)};
    });
    assert.ok(palette.out&&palette.in&&palette.ai&&palette.composer);
    assert.notEqual(palette.out,palette.in,"incoming and outgoing messages must be visually distinct");
    assert.notEqual(palette.ai,palette.composer,"AI help and the manual composer must be distinct");
    const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
    for(const color of palette.colors){assert.ok(color);const a=luminance(color.text),b=luminance(color.background);assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,"message text must meet normal-text contrast");}
    await page.getByText("Ty · wiadomość wychodząca",{exact:true}).waitFor();await page.getByText("Sprzedający · odpowiedź",{exact:true}).waitFor();
    const size=await page.evaluate(()=>({w:document.documentElement.scrollWidth,i:innerWidth,storage:JSON.stringify({...localStorage,...sessionStorage})}));
    assert.ok(size.w<=size.i+1,`SMS screen overflows at ${width}px`);
    assert.doesNotMatch(size.storage,/fixture-password|fixture-signing-key/);
    fs.mkdirSync("/tmp/manager-home-review",{recursive:true});
    await page.screenshot({path:`/tmp/manager-home-review/sms-${width}.png`,fullPage:true});
  }finally{await page.close();}
};
