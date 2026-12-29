const test=require('node:test'),assert=require('node:assert/strict'),notice=require('../../main/extension/desktop-notice.js');
const close=async(w,args)=>{const {status,detected,closed}=await notice.dismiss(w,args);return {status,detected,closed}};
function fixture(p={}){
 let clock=0,live=true,clicks=0,queries=0;
 const labels={};const doc={querySelectorAll(){queries++;return nodes},elementFromPoint:()=>p.covered?{}:button,getElementById:id=>labels[id]};
 const rect=()=>({left:0,top:0,width:40,height:20,right:40,bottom:20});
 const button={nodeType:1,tagName:'BUTTON',childNodes:[],ownerDocument:doc,isConnected:true,disabled:!!p.disabled,form:p.form?{}:null,textContent:p.label||'Zamknij',hasAttribute:()=>false,getBoundingClientRect:rect,contains:n=>n===button,
  click(){clicks++;if(p.navigate)live=false;if(!p.stays)nodes=[];}};
 const dialog={nodeType:1,tagName:'DIV',childNodes:[{nodeType:3,data:p.body||''},button],ownerDocument:doc,isConnected:true,getBoundingClientRect:rect,getAttribute:k=>({role:p.role||'alertdialog','aria-modal':'true','aria-label':p.name??'Push notifications request','aria-labelledby':p.by||''})[k],closest:()=>p.article?{}:null,querySelector:()=>p.input||p.post?{}:null,querySelectorAll:q=>q==='button'?(p.many?[button,{...button}]:[button]):[]};
 dialog.contains=n=>n===dialog||n===button||dialog.childNodes.includes(n);
 let nodes=p.clear?[]:[dialog];
 const w={document:doc,innerHeight:800,innerWidth:980,performance:{now:()=>clock},getComputedStyle:n=>({display:'block',visibility:n===button&&p.hidden?'hidden':'visible',opacity:'1',pointerEvents:'auto'})};
 const args={safe:()=>live,pause:async ms=>{clock+=ms},deadline:10000};
 return {w,args,button,dialog,labels,clicks:()=>clicks,queries:()=>queries,clock:()=>clock,stop(){live=false},setNodes(v){nodes=v}};
}
test('no consent/context means no DOM inspection or click',async()=>{const h=fixture();h.stop();assert.equal((await close(h.w,h.args)).status,'CONTEXT');assert.equal(h.queries(),0);assert.equal(h.clicks(),0)});
test('the one visible known notification Close button is clicked once without a permission grant',async()=>{for(const label of ['Zamknij','Close']){const h=fixture({label});const r=await close(h.w,h.args);assert.deepEqual(r,{status:'CLOSED',detected:1,closed:1});assert.equal(h.clicks(),1);assert(!JSON.stringify(r).includes('notifications'));}});
test('clear page requires no interaction or extra waiting',async()=>{const h=fixture({clear:true});assert.deepEqual(await close(h.w,h.args),{status:'CLEAR',detected:0,closed:0});assert.equal(h.clicks(),0);assert.equal(h.clock(),0)});
test('unknown alert, login/checkpoint labels and ordinary dialogs are never dismissed',async()=>{for(const p of [{name:'Checkpoint'},{name:'Logowanie'},{name:'A different notice'},{role:'dialog',name:'A different notice'}]){const h=fixture(p);assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0)}});
test('inputs, post-owned dialogs, multiple buttons, permission Allow and covered/hidden Close fail closed',async()=>{for(const p of [{input:true},{article:true},{many:true},{label:'Allow'},{label:'Zezwól'},{disabled:true},{form:true},{covered:true},{hidden:true}]){const h=fixture(p);assert.equal((await close(h.w,h.args)).status,'BLOCKED',JSON.stringify(p));assert.equal(h.clicks(),0)}});
test('coexisting dialogs and excessive modal lists never select one to click',async()=>{for(const many of [2,21]){const h=fixture();h.setNodes(Array(many).fill(h.dialog));assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0)}});
test('changed context between recognition and action revokes without a click',async()=>{const h=fixture();assert.equal((await close(h.w,{...h.args,onKnown:()=>h.stop()})).status,'CONTEXT');assert.equal(h.clicks(),0)});
test('replacement between recognition and action cannot reuse the old close node',async()=>{const h=fixture();assert.equal((await close(h.w,{...h.args,onKnown:()=>h.setNodes([])})).status,'BLOCKED');assert.equal(h.clicks(),0)});
test('navigation caused by the ordinary button immediately stops and reports no successful close',async()=>{const h=fixture({navigate:true});assert.deepEqual(await close(h.w,h.args),{status:'CONTEXT',detected:1,closed:0});assert.equal(h.clicks(),1)});
test('a non-working Close is not retried and consumes at most 1500 ms of original time',async()=>{const h=fixture({stays:true});assert.deepEqual(await close(h.w,h.args),{status:'BLOCKED',detected:1,closed:0});assert.equal(h.clicks(),1);assert.equal(h.clock(),1500)});
test('expired trial never clicks and a shorter remaining deadline is respected',async()=>{const h=fixture();assert.equal((await close(h.w,{...h.args,deadline:0})).status,'BLOCKED');assert.equal(h.clicks(),0);const t=fixture({stays:true});await close(t.w,{...t.args,deadline:200});assert.equal(t.clock(),200);assert.equal(t.clicks(),1)});
test('foreign or disconnected DOM is not an actionable notice',async()=>{for(const type of ['foreign','detached']){const h=fixture();if(type==='foreign')h.button.ownerDocument={};else h.button.isConnected=false;assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0)}});

test('a later modal revokes once and observers are removed on stop or normal cleanup',()=>{const h=fixture({clear:true});let check,removed=0,stops=0;h.w.MutationObserver=class{constructor(fn){check=fn}observe(){}disconnect(){removed++}};const dispose=notice.watch(h.w,()=>stops++);assert.equal(stops,0);h.setNodes([h.dialog]);check();check();assert.equal(stops,1);assert.equal(removed,1);dispose();assert.equal(removed,1);const t=fixture({clear:true});t.w.MutationObserver=h.w.MutationObserver;const clean=notice.watch(t.w,()=>stops++);clean();assert.equal(removed,2)});

const boilerplate='To allow or block browser notifications from Facebook, go to your browser settings.';
test('standard aria-labelledby inside the same dialog resolves the known accessible name',async()=>{const h=fixture({name:'',by:'notice-name',role:'dialog'});const ref={nodeType:1,tagName:'SPAN',ownerDocument:h.w.document,isConnected:true,childNodes:[{nodeType:3,data:'Push notifications request'}]};h.labels['notice-name']=ref;h.dialog.childNodes.unshift(ref);const r=await notice.dismiss(h.w,h.args);assert.equal(r.status,'CLOSED');assert.equal(r.source,2);assert.equal(r.modals,1);assert.equal(r.visible,1);assert.equal(h.clicks(),1)});
test('exact published notification instructions identify an unlabelled or generically named modal',async()=>{for(const role of ['dialog','alertdialog']){const h=fixture({name:'Informacje',role,body:boilerplate});const r=await notice.dismiss(h.w,h.args);assert.equal(r.status,'CLOSED');assert.equal(r.source,3);assert.equal(h.clicks(),1);assert(!JSON.stringify(r).includes('Facebook'))}});
test('security labels or text cannot be overridden by a notification-looking description',async()=>{for(const p of [{name:'Security verification',body:boilerplate},{name:'Push notifications request',body:boilerplate+' Enter your password.'},{name:'Weryfikacja tożsamości',body:boilerplate}]){const h=fixture(p);const r=await notice.dismiss(h.w,h.args);assert.equal(r.status,'BLOCKED');assert.equal(r.reason,3);assert.equal(h.clicks(),0)}});
test('similar notification prose and a generic Close are not enough to identify a notice',async()=>{for(const body of ['Enable Facebook notifications','A post about browser notifications',boilerplate+' Confirm this operation.']){const h=fixture({name:'Informacje',body});const r=await notice.dismiss(h.w,h.args);assert.equal(r.reason,1);assert.equal(h.clicks(),0)}});
test('external, foreign or excessive accessible-name references fail closed',async()=>{for(const kind of ['outside','foreign','many']){const h=fixture({name:'',by:kind==='many'?'a b c':'a',body:boilerplate});h.labels.a={nodeType:1,tagName:'SPAN',ownerDocument:kind==='foreign'?{}:h.w.document,isConnected:true,childNodes:[{nodeType:3,data:'Push notifications request'}]};if(kind==='foreign')h.dialog.childNodes.unshift(h.labels.a);const r=await notice.dismiss(h.w,h.args);assert.equal(r.status,'BLOCKED');assert.equal(r.reason,8);assert.equal(h.clicks(),0)}});
test('post-owned or oversized text is never used as a notification description',async()=>{const h=fixture({post:true,name:'Informacje',body:boilerplate});Object.defineProperty(h.dialog,'childNodes',{get(){throw Error('must not read post text')}});assert.equal((await notice.dismiss(h.w,h.args)).reason,3);assert.equal(h.clicks(),0);const t=fixture({name:'Informacje',body:'x'.repeat(1025)});assert.equal((await notice.dismiss(t.w,t.args)).reason,8);assert.equal(t.clicks(),0)});
test('rejection audit distinguishes name, multiple modals, form, hidden and covered buttons',async()=>{for(const [p,reason] of [[{name:'Unknown'},1],[{input:true},3],[{many:true},4],[{label:'Allow'},5],[{hidden:true},6],[{covered:true},7]]){const h=fixture(p);const r=await notice.dismiss(h.w,h.args);assert.equal(r.reason,reason);assert.equal(r.modals,1);assert.equal(r.visible,1);for(const [k,v] of Object.entries(r))assert.equal(typeof v,k==='status'?'string':'number');assert.equal(h.clicks(),0)}});
test('a deadline reached during recognition cannot trigger a late click',async()=>{const h=fixture();let remaining=1;Object.defineProperty(h.w.performance,'now',{value:()=>remaining--?0:100});const r=await notice.dismiss(h.w,{...h.args,deadline:10});assert.equal(r.status,'BLOCKED');assert.equal(r.reason,11);assert.equal(h.clicks(),0)});

test('transient overlay disappears before reading without a click',async()=>{
 const h=fixture({name:''});
 const r=await close(h.w,{...h.args,pause:async ms=>{await h.args.pause(ms);if(h.clock()>=750)h.setNodes([])}});
 assert.equal(r.status,'CLEAR');assert.equal(h.clock(),750);assert.equal(h.clicks(),0);
});
test('unknown modal stays blocked after four seconds',async()=>{
 const h=fixture({name:'Other'});assert.equal((await close(h.w,h.args)).status,'BLOCKED');
 assert.equal(h.clock(),4000);assert.equal(h.clicks(),0);
});
test('context loss while waiting stops before another inspection',async()=>{
 const h=fixture({name:''});const r=await close(h.w,{...h.args,pause:async()=>h.stop()});
 assert.equal(r.status,'CONTEXT');assert.equal(h.queries(),1);assert.equal(h.clicks(),0);
});

function cornerFixture(extra={}){
 const h=fixture({name:'',...extra});h.w.location={href:'https://www.facebook.com/groups/123456789/'};return h;
}
test('empty corner overlay closes once after settling on a group',async()=>{
 const h=cornerFixture();assert.equal((await close(h.w,h.args)).status,'CLOSED');
 assert.equal(h.clicks(),1);assert.equal(h.clock(),4000);
});
test('a corner close cannot dismiss other prompts or non-group pages',async()=>{
 for(const h of [cornerFixture({body:'Zgoda'}),cornerFixture({input:true}),cornerFixture({many:true}),cornerFixture({label:'OK'}),cornerFixture({name:'Prywatność'}),cornerFixture({covered:true})]){
  assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
 }
 const login=cornerFixture();login.w.location.href='https://www.facebook.com/login/';
 assert.equal((await close(login.w,login.args)).status,'BLOCKED');assert.equal(login.clicks(),0);
 const moved=cornerFixture();moved.button.getBoundingClientRect=()=>({left:300,top:200,width:40,height:20,right:340,bottom:220});
 assert.equal((await close(moved.w,moved.args)).status,'BLOCKED');assert.equal(moved.clicks(),0);
});
test('late content cancels corner close',async()=>{
 const h=cornerFixture();h.args.onKnown=()=>h.dialog.childNodes.unshift({nodeType:3,data:'Logowanie'});
 assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
});

function roleOverlay(){
 const h=cornerFixture();h.button.tagName='DIV';h.button.getAttribute=k=>k==='role'?'button':null;
 h.button.childNodes=[{nodeType:3,data:'Zamknij'}];
 h.dialog.querySelectorAll=q=>q==='[role="button"]'?[h.button]:[];
 return h;
}
test('single role button closes an otherwise empty overlay even after a short timer',async()=>{
 const h=roleOverlay();let first=true;
 const r=await close(h.w,{...h.args,pause:async ms=>{await h.args.pause(first?ms-1:ms);first=false}});
 assert.equal(r.status,'CLOSED');assert.equal(h.clicks(),1);assert.equal(h.clock(),4000);
});
test('role buttons cannot dismiss prompts with text or extra choices',async()=>{
 for(const mode of ['text','extra','toggle']){
  const h=roleOverlay();
  if(mode==='text')h.dialog.childNodes.unshift({nodeType:3,data:'Wybierz opcję'});
  if(mode==='extra')h.dialog.querySelectorAll=q=>q==='button'?[{...h.button,tagName:'BUTTON'}]:q==='[role="button"]'?[h.button]:[];
  if(mode==='toggle')h.button.hasAttribute=k=>k==='aria-pressed';
  assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
 }
});

test('group with one labelled empty overlay and a single Zamknij reproduces report 1/1',async()=>{
 for(const name of ['Okno dialogowe','Facebook','Powiadomienia z Facebooka','Informacje']){
  const h=cornerFixture({name});
  const result=await notice.dismiss(h.w,h.args);
  assert.deepEqual([result.status,result.source,h.clicks()],['CLOSED',1,1]);
  assert.equal(notice.inspect(h.w).blocked,false);
 }
});
test('labelled overlay arriving during group startup is handled before scanning',async()=>{
 const h=cornerFixture({name:'Okno dialogowe',clear:true});
 const result=await notice.dismiss(h.w,{...h.args,waitForOverlay:true,pause:async ms=>{await h.args.pause(ms);if(h.clock()>=1250&&!h.clicks())h.setNodes([h.dialog]);}});
 assert.equal(result.status,'CLOSED');assert.equal(h.clicks(),1);
});
test('group corner close refuses account, consent and security prompts',async()=>{
 for(const name of ['Prywatność','Zgoda','Wymagane logowanie','Kod weryfikacyjny','Security','Pliki cookie','Wybierz konto','Uprawnienia','Privacy','Zezwól']){
  const h=cornerFixture({name});assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
 }
});
test('labelled group overlay must stay empty and have only one safe button',async()=>{
 for(const p of [{label:'Tak'},{body:'Ważna wiadomość'},{input:true},{many:true},{covered:true},{form:true}]){
  const h=cornerFixture({name:'Okno dialogowe',...p});assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
 }
});
test('startup check ends on lost context without clicking or exceeding budget',async()=>{
 const h=cornerFixture({name:'Okno dialogowe',clear:true});
 const result=await notice.dismiss(h.w,{...h.args,waitForOverlay:true,pause:async()=>h.stop()});
 assert.equal(result.status,'CONTEXT');assert.equal(h.clicks(),0);
});
test('labelled close tolerates a fading backdrop without a second click',async()=>{
 const h=cornerFixture({name:'Facebook',stays:true});
 const result=await notice.dismiss(h.w,{...h.args,pause:async ms=>{await h.args.pause(ms);if(h.clock()>=4400)h.setNodes([])}});
 assert.equal(result.status,'CLOSED');assert.equal(h.clicks(),1);
});
test('clean automatic group proceeds after bounded startup',async()=>{
 const h=cornerFixture({clear:true});
 assert.equal((await close(h.w,{...h.args,waitForOverlay:true})).status,'CLEAR');
 assert.equal(h.clock(),5000);assert.equal(h.clicks(),0);
});

const polishHint='Aby zezwolić na powiadomienia z Facebooka lub je zablokować, przejdź do ustawień przeglądarki.';
test('Polish settings explanation reproduces a labelled overlay and closes exactly once',async()=>{
 for(const body of [polishHint,'Aby zezwolić na powiadomienia przeglądarki z Facebooka lub je zablokować, przejdź do ustawień przeglądarki.', 'Aby zezwolić na wysyłanie powiadomień z Facebooka lub zablokować je, przejdź do ustawień swojej przeglądarki.']){
  const h=cornerFixture({name:'Powiadomienia z Facebooka',body});
  const result=await notice.dismiss(h.w,h.args);
  assert.deepEqual([result.status,h.clicks(),notice.inspect(h.w).blocked],['CLOSED',1,false]);
 }
});
test('settings text cannot authorize a permission, grant, form or second action',async()=>{
 for(const p of [{label:'Zezwól'},{name:'Logowanie'},{input:true},{many:true},{body:polishHint+' Zaakceptuj zgodę.'},{body:'Włącz powiadomienia z Facebooka'},{covered:true}]){
  const h=cornerFixture({name:'Powiadomienia z Facebooka',body:polishHint,...p});
  assert.equal((await close(h.w,h.args)).status,'BLOCKED');assert.equal(h.clicks(),0);
 }
});

test('automatic scan catches a late notice after the old five second cutoff',async()=>{
 const h=cornerFixture({name:'Okno dialogowe',clear:true});
 const result=await notice.dismiss(h.w,{...h.args,deadline:14000,waitForOverlay:true,extendedStartup:true,pause:async ms=>{await h.args.pause(ms);if(h.clock()>=6500&&!h.clicks())h.setNodes([h.dialog]);}});
 assert.equal(result.status,'CLOSED');assert.equal(h.clicks(),1);
});
