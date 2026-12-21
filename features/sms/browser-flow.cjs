/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {addOperatorSessionCookie}=require("../test-support/browser-auth.cjs");
module.exports=async function smsBrowserFlow(browser,baseUrl,width){
  const page=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
  try {
    await addOperatorSessionCookie(page.context(),baseUrl);
    const snapshot={connection:null,threads:[],messages:[],listing:null};let sends=0;
    await page.route("**/api/sms",async route=>{
      const request=route.request();const body=request.method()==="POST"?request.postDataJSON():null;
      let json=snapshot;
      if(body?.action==="devices")json={devices:[{id:"phone-one",name:"Telefon testowy"}]};
      if(body?.action==="connect"){snapshot.connection={id:"connection",device_id:"phone-one",device_name:"Telefon testowy",sim_number:1,enabled:true};json={ok:true};}
      if(body?.action==="start"){snapshot.threads=[{id:"thread",listing_id:null,title:body.title,phone:body.phone,created_at:new Date().toISOString()}];json={threadId:"thread"};}
      if(body?.action==="send"){sends++;assert.equal(body.threadId,"thread");assert.match(body.commandId,/^[a-f\d-]{36}$/);snapshot.messages.push({id:body.commandId,thread_id:"thread",body:body.text,direction:"out",status:"queued",created_at:new Date().toISOString()});json={ok:true};}
      if(body?.action==="reconcile"){snapshot.messages[0].status="delivered";snapshot.messages.push({id:"reply",thread_id:"thread",body:"Tak, oferta aktualna. Zapraszam jutro.",direction:"in",status:"received",created_at:new Date().toISOString()});json={ok:true};}
      await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(json)});
    });
    await page.goto(`${baseUrl}/sms`,{waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{name:"Rozmowy SMS",exact:true,level:1}).waitFor();
    await page.getByLabel("Login Cloud",{exact:true}).fill("fixture-login");
    await page.getByLabel("Hasło Cloud",{exact:true}).fill("fixture-password");
    await page.getByRole("button",{name:"Znajdź mój telefon"}).click();
    await page.getByLabel("Signing key z ustawień Webhooks").fill("fixture-signing-key");
    await page.getByRole("button",{name:"Połącz telefon",exact:true}).click();
    await page.getByText("Połączono: Telefon testowy · SIM 1",{exact:true}).waitFor();
    await page.getByLabel("Nazwa oferty / rozmowy").fill("Łódź, Polesie — test");
    await page.getByLabel("Telefon sprzedającego",{exact:true}).fill("+48600123456");
    await page.getByRole("checkbox",{name:/Sprawdziłem numer/}).check();
    await page.getByRole("button",{name:"Otwórz rozmowę",exact:true}).click();
    await page.getByLabel("Wstępnie proponowana cena (opcjonalnie)").fill("215000");
    await page.getByRole("button",{name:"Przygotuj propozycję"}).click();
    const message=page.getByRole("textbox",{name:"Wiadomość",exact:true});
    assert.match(await message.inputValue(),/215\s000/);
    await page.getByRole("button",{name:"Wyślij z mojego telefonu"}).click();
    await page.getByLabel("Historia rozmowy").getByText(/Przekazano do telefonu/).waitFor();
    assert.equal(sends,1);
    assert.equal(await page.getByRole("button",{name:"Wyślij z mojego telefonu"}).isDisabled(),true);
    await page.getByRole("button",{name:"Sprawdź statusy"}).click();
    await page.getByLabel("Historia rozmowy").getByText("Tak, oferta aktualna. Zapraszam jutro.",{exact:true}).waitFor();
    await page.getByLabel("Historia rozmowy").getByText(/Doręczono/).waitFor();
    assert.equal(sends,1);
    const size=await page.evaluate(()=>({w:document.documentElement.scrollWidth,i:innerWidth,storage:JSON.stringify({...localStorage,...sessionStorage})}));
    assert.ok(size.w<=size.i+1,`SMS screen overflows at ${width}px`);
    assert.doesNotMatch(size.storage,/fixture-password|fixture-signing-key/);
    fs.mkdirSync("/tmp/manager-home-review",{recursive:true});
    await page.screenshot({path:`/tmp/manager-home-review/sms-${width}.png`,fullPage:true});
  }finally{await page.close();}
};
