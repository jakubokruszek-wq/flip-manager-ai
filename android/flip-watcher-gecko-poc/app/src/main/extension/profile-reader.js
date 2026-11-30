/* Paired PROFILE sources only. No network client, response reader, storage or page bridge. */
(function(root){'use strict';
const hosts=new Set(['facebook.com','www.facebook.com','m.facebook.com']);
const postId=v=>typeof v==='string'&&/^(?:\d{5,30}|pfbid[A-Za-z0-9]{10,180})$/.test(v);
const sourceId=v=>typeof v==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(v);
const forbidden='[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote,form,input,textarea,video,[contenteditable="true"]';
const article='[role="article"],article',unit='[data-pagelet^="FeedUnit_"],[data-testid="post_container"]';
function url(raw,fixture=false){try{const u=new URL(raw);return !u.username&&!u.password&&!u.hash&&(!u.port&&u.protocol==='https:'&&hosts.has(u.hostname)||fixture&&u.protocol==='http:'&&u.hostname==='127.0.0.1')?u:null;}catch{return null;}}
function profilePath(u,id){return u.pathname.replace(/\/$/,'')==='/'+id||u.pathname==='/profile.php'&&u.searchParams.get('id')===id||u.pathname.split('/').filter(Boolean).length===3&&u.pathname.split('/')[1]==='people'&&u.pathname.replace(/\/$/,'').split('/')[3]===id;}
function identity(w,id,fixture=false,diagnostics={},bound=null){
 Object.assign(diagnostics,{profileIdCurrent:0,profileIdMetaMatch:0,profileIdMetaForeign:0,profileIdCanonical:0,profileIdReason:0});
 const fail=reason=>{diagnostics.profileIdReason=reason;return null;};
 if(!sourceId(id))return fail(1);const current=url(w.location.href,fixture);if(!current)return fail(2);
 if(fixture&&current.hostname!=='127.0.0.1')return fail(2);
 const aliases=new Set([id]),proofs=new Set();let canonical=null;
 const explicit=u=>u.pathname==='/profile.php'?u.searchParams.get('id'):u.pathname.match(/^\/people\/[^/]+\/(\d{5,30})\/?$/)?.[1]||u.pathname.match(/^\/(\d{5,30})\/?$/)?.[1];
 const vanity=u=>/^\/[A-Za-z0-9_.-]{1,100}\/?$/.test(u.pathname)&&!new Set(['login','checkpoint','captcha','recover','home','home.php','groups','marketplace','watch','search','settings','notifications','friends','story.php','permalink.php','profile.php','people','share']).has(u.pathname.replace(/^\/|\/$/g,''));
 const currentOwner=explicit(current);diagnostics.profileIdCurrent=currentOwner?(currentOwner===id?1:2):0;if(currentOwner&&currentOwner!==id)return fail(3);
 for(const n of Array.from(w.document.head?.querySelectorAll('meta[property],link[rel="canonical"]')||[]).slice(0,120)){
  const key=n.getAttribute('property')||n.getAttribute('rel'),value=n.getAttribute('content')||n.getAttribute('href')||'';if(!value.trim())continue;
  if(['al:android:url','al:ios:url'].includes(key)){try{const u=new URL(value),m=/^\/(\d{5,30})\/?$/.exec(u.pathname);if(u.protocol==='fb:'&&['profile','page'].includes(u.hostname)&&!u.username&&!u.password&&!u.hash&&m){proofs.add(m[1]);if(u.searchParams.has('id')&&u.searchParams.get('id')!==m[1])proofs.add(u.searchParams.get('id'));}}catch{}}
  if(key==='fb:profile_id'&&/^\d{5,30}$/.test(value))proofs.add(value);
  if(key==='canonical'||key==='og:url'){let resolved;try{resolved=new URL(value,current.href).href;}catch{}const u=resolved&&url(resolved,fixture);if(u){const owner=explicit(u);if(owner)proofs.add(owner);if(profilePath(u,id))proofs.add(id);if(key==='canonical'||!canonical)canonical=u;}}
 }
 diagnostics.profileIdMetaMatch=Number(proofs.has(id));diagnostics.profileIdMetaForeign=[...proofs].filter(p=>p!==id).length;
 if(/^\d+$/.test(id)){
  if(diagnostics.profileIdMetaForeign)return fail(5);
  if(!proofs.has(id)){
   const postProof=bound?.postBound===true&&bound.id===id&&bound.href===current.href?bound:postIdentity(w,id,current,vanity(current));
   if(!postProof)return fail(4);
   if(canonical&&!profilePath(canonical,id)&&canonical.pathname.replace(/\/$/,'')!==current.pathname.replace(/\/$/,''))return fail(6);
   // The root author/post pair is an independent owner proof. Bind it only to
   // this document; virtualized feeds may subsequently remove that first card.
   for(const alias of postProof.aliases)aliases.add(alias);
   if(!canonical)canonical=current;
   bound={postBound:true};
  }
 }
 else if(!canonical||!profilePath(canonical,id))return fail(4);
 // An exact app-link/profile-id proof already identifies the owner. A missing
 // canonical tag must not discard it; use only the same allowed document URL.
 if(!canonical&&proofs.has(id)&&(profilePath(current,id)||vanity(current)))canonical=current;
 diagnostics.profileIdCanonical=canonical?(profilePath(canonical,id)?1:vanity(canonical)?2:3):0;
 if(!canonical||(!profilePath(canonical,id)&&!vanity(canonical)))return fail(6);
 if(!profilePath(current,id)&&!vanity(current))return fail(7);
 if(vanity(current))aliases.add(current.pathname.replace(/^\/|\/$/g,''));
 const canonicalAlias=canonical.pathname.match(/^\/([A-Za-z0-9_.-]{1,100})\/?$/)?.[1];if(canonicalAlias&&vanity(canonical))aliases.add(canonicalAlias);
 return {id,aliases,href:current.href,postBound:bound?.postBound===true};
}
async function waitIdentity(w,id,fixture=false){
 const diagnostics={},href=w.location.href,origin=w.performance.timeOrigin,start=w.performance.now();let proof=identity(w,id,fixture,diagnostics);
 for(let attempt=0;!proof&&attempt<25&&w.performance.now()-start<5000&&[4,6].includes(diagnostics.profileIdReason);attempt++){
  await new Promise(resolve=>w.setTimeout(resolve,200));
  if(w.location.href!==href||w.performance.timeOrigin!==origin){diagnostics.profileIdReason=8;break;}
  proof=identity(w,id,fixture,diagnostics);
 }
 diagnostics.profileIdWaitMs=Math.max(0,Math.min(5000,Math.round(w.performance.now()-start)));
 return {proof,diagnostics};
}
function link(raw,proof){const u=url(raw);if(!u||u.searchParams.has('comment_id')||u.searchParams.has('reply_comment_id'))return null;
 const m=/^\/([^/]+)\/posts\/([^/]+)\/?$/.exec(u.pathname);
 if(m&&proof.aliases.has(m[1])&&postId(m[2]))return m[2];
 const people=/^\/people\/[^/]+\/(\d{5,30})\/posts\/([^/]+)\/?$/.exec(u.pathname);if(people&&people[1]===proof.id&&postId(people[2]))return people[2];
 if(['/story.php','/permalink.php'].includes(u.pathname)&&u.searchParams.get('id')===proof.id&&postId(u.searchParams.get('story_fbid')))return u.searchParams.get('story_fbid');
 return null;
}
function onePost(card,proof){const nodes=card.querySelectorAll('a[href]');if(nodes.length>100)return null;const ids=[];
 for(const n of nodes){if(n.closest?.(forbidden))continue;const candidate=url(n.href);if(candidate&&(candidate.searchParams.has('comment_id')||candidate.searchParams.has('reply_comment_id')))continue;const id=link(n.href,proof);if(id)ids.push(id);else{const u=url(n.href);if(u&&(/\/(posts|permalink)\//.test(u.pathname)||u.searchParams.has('story_fbid')))return null;}}
 return ids.length&&new Set(ids).size===1?ids[0]:null;
}
function rootCards(w){
 const units=Array.from(w.document.querySelectorAll(unit));const articles=Array.from(w.document.querySelectorAll(article));if(units.length>100||articles.length>100)return [];
 return [...units.filter(n=>!n.parentElement?.closest(unit)),...articles.filter(n=>!n.parentElement?.closest(article+','+unit))].filter(n=>n.isConnected!==false&&!n.closest(forbidden));
}
function cards(w,proof){return rootCards(w).map(card=>({card,id:onePost(card,proof)})).filter(p=>p.id);}
// Only root-post evidence can replace absent profile-head metadata. A matching
// URL, comment author, quoted/shared story or arbitrary JSON actor is not proof.
function postIdentity(w,id,current,isVanity){
 if(typeof w.document.querySelectorAll!=='function')return null;
 const alias=isVanity?current.pathname.replace(/^\/|\/$/g,''):id;
 const proof={id,aliases:new Set([id,alias])},records=new Map(),conflicts=new Set();
 let bytes=0,visited=0;
 const digits=v=>{if(Number.isSafeInteger(v)&&v>0)v=String(v);return typeof v==='string'&&/^\d{5,30}$/.test(v)?v:null;};
 const shared=n=>Object.keys(n).some(k=>/(?:shared|quoted|crosspost|reshare|original_story|attached_story|^is_share$)/i.test(k)&&n[k]!=null&&n[k]!==false);
 function walk(n,depth){
  if(!n||typeof n!=='object'||depth>20||++visited>5000||records.size>=100)return;
  if(Array.isArray(n)){for(const v of n.slice(0,100))walk(v,depth+1);return;}
  if(shared(n))return;
  const ids=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(n[k])).filter(Boolean);
  if(/^(Story|Post)$/.test(n.__typename||'')&&digits(n.id))ids.push(n.id);
  const authors=[n.author?.id,...(Array.isArray(n.actors)&&n.actors.length===1?[n.actors[0]?.id]:[])].filter(v=>v!==undefined);
  const urls=['url','permalink','permalink_url'].filter(k=>typeof n[k]==='string').map(k=>n[k]);
  const posts=urls.map(u=>link(u,proof));
  if(ids.length&&new Set(ids).size===1&&authors.length&&posts.length&&posts.every(p=>p&&p===posts[0])){
   if(authors.every(a=>digits(a)===id))records.set(posts[0],ids[0]);
   else conflicts.add(posts[0]);
  }
  for(const [key,child]of Object.entries(n).slice(0,100))if(!/(?:shared|quoted|crosspost|reshare|original_story|attached_story|comment|feedback|actor|author|owner|profile|avatar|attachment|media|caption)/i.test(key))walk(child,depth+1);
 }
 for(const node of Array.from(w.document.querySelectorAll('script:not([src])')).slice(0,120)){
  const text=node.textContent||'';if(!text||text.length>524288||bytes+text.length>2097152)continue;bytes+=text.length;
  try{walk(JSON.parse(text),0);}catch{}
 }
 for(const card of rootCards(w)){
  if(card.querySelector?.('[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote'))continue;
  const post=onePost(card,proof);if(!post)continue;
  // A vanity redirect is bound only by a permalink using that exact alias.
  const ownLinks=Array.from(card.querySelectorAll('a[href]')).filter(n=>!n.closest?.(forbidden)&&link(n.href,proof)===post);
  if(isVanity&&!ownLinks.some(n=>{const u=url(n.href);return u&&u.pathname.replace(/\/$/,'')===`/${alias}/posts/${post}`;}))continue;
  const ftNodes=[card,...Array.from(card.querySelectorAll('[data-ft]')).slice(0,30).filter(n=>!n.closest?.(forbidden)&&n.parentElement?.closest(article+','+unit)===card)];
  let own=false,conflict=false;
  for(const n of ftNodes){try{
   const raw=n.getAttribute('data-ft');if(!raw||raw.length>8000)continue;const ft=JSON.parse(raw);
   if(shared(ft))continue;
   const owner=digits(ft.content_owner_id_new),postId=digits(ft.top_level_post_id);
   if(owner&&(postId===post||postId===records.get(post))){if(owner===id)own=true;else conflict=true;}
  }catch{}}
  if(!conflict&&!conflicts.has(post)&&(own||records.has(post)))return proof;
 }
 return null;
}
function messages(card,preview){const nodes=card.querySelectorAll(preview.messageSelector);if(nodes.length>30)return [];
 return Array.from(nodes).filter(n=>!n.closest(forbidden)&&!Array.from(nodes).some(p=>p!==n&&p.contains(n)));
}
function ownText(card,preview){const values=[...new Set(messages(card,preview).map(n=>preview.ownMessageNodeText(n,card)).filter(Boolean))];return values.length===1?values[0]:'';}
function structuredRecords(body,owner,core){
 if(typeof body!=='string'||body.length>2097152)return [];
 let root;try{root=JSON.parse(body);}catch{return [];}
 const records=new Map();let visited=0;
 const digits=v=>typeof v==='string'&&/^\d{5,30}$/.test(v)?v:null;
 function walk(n,depth){
  if(!n||typeof n!=='object'||depth>20||++visited>5000||records.size>=50)return;
  if(Array.isArray(n)){for(const child of n.slice(0,100))walk(child,depth+1);return;}
  const ids=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(n[k])).filter(Boolean);
  if(/^(Story|Post)$/.test(n.__typename||'')&&digits(n.id))ids.push(n.id);
  const links=['url','permalink','permalink_url'].filter(k=>typeof n[k]==='string').map(k=>url(n[k]));
  if(ids.length&&new Set(ids).size===1&&links.length&&links.every(u=>u&&!u.search&&u.pathname.replace(/\/$/,'')===`/${owner}/posts/${ids[0]}`)){
   for(const r of core.extractStructuredRecordsFromText(JSON.stringify(n),'HYDRATION',{sourceType:'PROFILE',sourceId:owner,sourceUrl:'https://www.facebook.com/'+owner+'/'})){
    if(r.postId===ids[0]&&r.sourceType==='PROFILE'&&r.sourceId===owner&&r.permalink===`https://www.facebook.com/${owner}/posts/${r.postId}/`)records.set(r.postId,r);
   }
  }
  for(const [key,child]of Object.entries(n).slice(0,100))if(!/(?:shared|quoted|crosspost|reshare|original_story|attached_story|comment|feedback|actor|author|owner|profile|avatar|attachment|media|caption)/i.test(key))walk(child,depth+1);
 }
 walk(root,0);return [...records.values()];
}
function structuredText(record){
 const d=record?.__structuredDiagnostics;
 return record?.identityConfidence==='EXACT'&&d?.structuredAuthorPresent===true&&d?.structuredTextPresent===true&&/^(?:message|text|body)$/.test(d?.structuredTextPath||'')?String(record.text||''):'';
}
function row(id,owner,text,fields,preview){const f=preview.posterSaleFields(preview.negotiableSaleFields(fields.previewFields({postText:text}),text),text);
 return {postId:id,permalink:`https://www.facebook.com/${owner}/posts/${id}/`,layer:'DOM',price:f.price,priceSource:f.priceSource,area:f.area,rooms:f.rooms,district:f.district,neighborhood:f.neighborhood,street:f.street,intent:f.intent,usable:f.usable===true,photos:0,qualification:f.qualification};}
function photoNodes(card,preview,fixture=false){
 const nodes=Array.from(card.querySelectorAll('img')).slice(0,100).filter(n=>!n.closest(forbidden)&&n.complete===true&&n.naturalWidth>=60&&n.naturalHeight>=60&&(preview.imageURL(n.currentSrc||n.src)||fixture&&/^data:image\//.test(n.currentSrc||n.src))&&n.getBoundingClientRect().width>=200&&n.getBoundingClientRect().height>=100).map(node=>({node,source:()=>node.currentSrc||node.src,owned:()=>card.contains(node)}));
 for(const n of messages(card,preview)){
  for(let node=n,depth=0;node&&card.contains(node)&&depth<5;node=node.parentElement,depth++){
   const s=node.ownerDocument.defaultView.getComputedStyle(node),r=node.getBoundingClientRect();
   if(!node.closest(forbidden)&&(s.backgroundImage&&s.backgroundImage!=='none'||s.backgroundColor&&!['transparent','rgba(0, 0, 0, 0)'].includes(s.backgroundColor))&&r.width>=200&&r.height>=120&&(node.innerText||'').trim()===(n.innerText||'').trim()&&(n.innerText||'').trim().length>=25){nodes.push({node,source:()=>node.innerText,owned:()=>card.contains(node)});break;}
  }
 }
 return nodes;
}
function viewport(w){const vp=w.visualViewport;return {width:Number(vp?.width)||w.innerWidth,height:Math.min(w.innerHeight,Number(vp?.height)||w.innerHeight),left:Number(vp?.offsetLeft)||0,top:Number(vp?.offsetTop)||0};}
async function capturePhoto(request,payload,stable,pause,alive){
 for(let attempt=0;attempt<2;attempt++){
  if(attempt)await pause(150);
  if(!alive()||!stable())return false;
  const frame=await request(payload);
  if(frame?.accepted!==true)continue;
  const valid=alive()&&stable();
  const commit=await request({action:valid?'commit':'drop',frameId:frame.requestId});
  if(valid&&commit?.accepted===true&&commit.count===1)return true;
 }
 return false;
}
async function run(w,m,fields,preview,send){
 const stats=preview.zero(),rows=new Map(),texts=new Map(),captured=new Set(),structured=new Map(),scripts=new WeakMap();let textBytes=0;
 const stop=reason=>({sourceId:m.sourceId,status:'STOP',reason,rows:[],postTexts:[],stats});
 if(m.consent!==true||!sourceId(m.sourceId)||!/^[-a-f0-9]{36}$/.test(m.nonce||''))return stop('PROFILE_CONTEXT_REJECTED');
 const origin=w.performance.timeOrigin,{proof,diagnostics}=await waitIdentity(w,m.sourceId,m.fixture===true);if(!proof){Object.assign(stats,diagnostics);return stop('PROFILE_IDENTITY_NOT_CONFIRMED');}
 const live=()=>w.performance.timeOrigin===origin&&w.location.href===proof.href&&identity(w,m.sourceId,m.fixture===true,{},proof)!==null;
 const request=value=>send({type:'desktopViewportRequest',nonce:m.nonce,...value});
 const initial=await request({action:'probe'});if(!live()||initial?.accepted!==true)return stop('PROFILE_VIEWPORT_NOT_READY');
 stats.verified=1;stats.desktop=1;stats.viewportModule=1;stats.viewportGranted=1;stats.viewportReady=1;stats.textExpandArmed=0;stats.scrollFast=1;stats.scrollCadenceMs=750;
 const start=w.performance.now(),end=start+45000;
 for(let step=0;step<60&&w.performance.now()<end&&rows.size<50;step++){
  if(!live())return stop('PROFILE_CONTEXT_REJECTED');
  const modal=Array.from(w.document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).some(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0);if(modal)return stop('PROFILE_MODAL_BLOCKED');
  stats.pageVisible=Math.max(stats.pageVisible,Number(w.document.visibilityState==='visible'&&!w.document.hidden));stats.pageFocused=Math.max(stats.pageFocused,Number(w.document.hasFocus()));
  let bytes=0;
  for(const node of Array.from(w.document.querySelectorAll('script:not([src])')).slice(0,120)){
   const text=node.textContent||'';if(!text||text.length>524288||bytes+text.length>2097152)continue;bytes+=text.length;
   if(scripts.get(node)===text)continue;scripts.set(node,text);
   for(const r of structuredRecords(text,m.sourceId,root.FlipFacebookCollectorCore)){
    if(structured.size>=50&&!structured.has(r.postId))break;
    if(r.sourceType==='PROFILE'&&r.sourceId===m.sourceId&&r.permalink===`https://www.facebook.com/${m.sourceId}/posts/${r.postId}/`)structured.set(r.postId,r);
   }
  }
  Object.assign(stats,preview.viewportMetrics(w));
  const selected=cards(w,proof);stats.articles=Math.max(stats.articles,selected.length);
  for(const {card,id}of selected){
   if(!live())return stop('PROFILE_CONTEXT_REJECTED');
   const text=ownText(card,preview);stats.textCardsBound++;stats.textMessageNodes+=messages(card,preview).length;
   let numeric=id;try{const ft=JSON.parse(card.getAttribute('data-ft')||'{}');if(String(ft.content_owner_id_new)===m.sourceId&&/^\d{5,30}$/.test(String(ft.top_level_post_id)))numeric=String(ft.top_level_post_id);}catch{}
   const record=structured.get(numeric),fallback=structuredText(record);
   const r=row(id,m.sourceId,text||fallback,fields,preview);if(!text&&fallback){r.layer='HYDRATION';stats.hydration++;}if(rows.size<50||rows.has(id)){
    const old=rows.get(id);if(!old||text.length>(texts.get(id)?.length||0))rows.set(id,r);stats.dom++;
    if(text&&!texts.has(id)&&textBytes+text.length<=64000){texts.set(id,text.slice(0,12000));textBytes+=text.length;}
   }
   if(captured.has(id)||!rows.has(id))continue;
   const candidates=photoNodes(card,preview,m.fixture===true);
   const media=new Set((record?.media||[]).filter(p=>p.exactAssociation===true&&p.exactPostId===numeric).map(p=>preview.imageURL(p.url)).filter(Boolean));
   if(media.size){for(const node of Array.from(w.document.images||[]).slice(0,500)){
    const key=preview.imageURL(node.currentSrc||node.src);
    if(key&&media.has(key)&&node.complete&&node.naturalWidth>=60&&node.naturalHeight>=60&&!node.closest(forbidden)&&!candidates.some(p=>p.node===node))candidates.push({node,source:()=>node.currentSrc||node.src,owned:()=>media.has(preview.imageURL(node.currentSrc||node.src))});
   }}
   for(const p of candidates){
    const n=p.node,source=p.source(),box=n.getBoundingClientRect();const {width,height,left,top}=viewport(w);
    const x=Math.max(0,box.left-left),y=Math.max(0,box.top-top),right=Math.min(width,box.right-left),bottom=Math.min(height,box.bottom-top);
    stats.photoSources++;if(right-x<60||bottom-y<60||(right-x)*(bottom-y)<box.width*box.height*.6){stats.photoGeometryRejected++;continue;}
    const stable=()=>{if(!live()||n.isConnected===false||!p.owned()||onePost(card,proof)!==id||p.source()!==source)return false;const r=n.getBoundingClientRect(),v=viewport(w);
     return ['width','height','left','top'].every(k=>Math.abs(v[k]-({width,height,left,top})[k])<1)&&Math.abs(r.left-box.left)<1&&Math.abs(r.top-box.top)<1&&Math.abs(r.width-box.width)<1&&Math.abs(r.height-box.height)<1&&[[.5,.5],[.1,.1],[.9,.1],[.1,.9],[.9,.9]].every(([px,py])=>{
      const cx=left+x+(right-x)*px,cy=top+y+(bottom-y)*py,hit=w.document.elementFromPoint(cx,cy);
      return hit&&!hit.closest(forbidden+',header,nav,aside,[role="menu"]')&&(hit===n||n.contains(hit)||root.FlipDesktopViewport.delegatedHit(w,n,hit,cx,cy));
     });};
    if(!stable()){stats.photoOccluded++;continue;}
    const saved=await capturePhoto(request,{action:'photos',width,height,tiles:[{postId:id,slot:0,x,y,width:right-x,height:bottom-y}]},stable,ms=>new Promise(resolve=>w.setTimeout(resolve,ms)),()=>live()&&w.performance.now()<end-8500);
    if(saved){captured.add(id);stats.photoPreviewFrames++;stats.photoPreviews++;stats.photoSelected++;break;}
   }
  }
  if(w.performance.now()>=end)break;
  const positions=selected.map(p=>[p.card,p.card.getBoundingClientRect().top]);const before=w.scrollY;const moved=()=>w.scrollY>before||positions.some(([n,y])=>n.isConnected!==false&&n.getBoundingClientRect().top<y-1);w.scrollBy({left:0,top:Math.max(400,Math.min(900,w.innerHeight*.8)),behavior:'instant'});stats.scrollSteps++;
  await new Promise(resolve=>w.setTimeout(resolve,Math.min(750,Math.max(0,end-w.performance.now()))));if(!moved()&&live()){
   const candidate=selected.find(({card})=>{const r=card.getBoundingClientRect();return r.width>100&&r.bottom>100&&r.top<w.innerHeight-100;});
   if(candidate){const r=candidate.card.getBoundingClientRect(),x=Math.max(.1,Math.min(.9,(r.left+r.width/2)/w.innerWidth)),y=Math.max(.1,Math.min(.9,(Math.max(0,r.top)+Math.min(w.innerHeight,r.bottom))/2/w.innerHeight)),hit=w.document.elementFromPoint(x*w.innerWidth,y*w.innerHeight);
    if(hit&&candidate.card.contains(hit)&&!hit.closest(forbidden+',button,[role="button"]')&&onePost(candidate.card,proof)===candidate.id){stats.nativeRequests++;stats.scrollNativeSteps++;const ack=await request({action:'scroll',x,y});if(!ack)stats.nativeTimeout++;else if(!ack.accepted)stats.nativeRejected++;await new Promise(resolve=>w.setTimeout(resolve,Math.min(200,Math.max(0,end-w.performance.now()))));if(moved())stats.scrollNativeMoves++;}
   }
  }
  if(moved())stats.scrollMoves++;else stats.scrollStalls++;
 }
 if(!live())return stop('PROFILE_CONTEXT_REJECTED');stats.scrollElapsedMs=Math.min(45000,Math.round(w.performance.now()-start));stats.candidates=rows.size;stats.mediaBindingPosts=captured.size;
 const result=[...rows.values()];for(const r of result)r.photos=Number(captured.has(r.postId));
 return {sourceId:m.sourceId,status:'OK',reason:'DONE',rows:result,stats,postTexts:[...texts].filter(([id])=>rows.has(id)).map(([postId,text])=>({postId,permalink:`https://www.facebook.com/${m.sourceId}/posts/${postId}/`,text}))};
}
function ocr(m,fields,preview){
 const stop=()=>({type:'profileOcrFieldsResult',status:'STOP',reason:'CONTEXT',rows:[],stats:preview.zero()});
 if(m?.consent!==true||!/^[-a-f0-9]{36}$/.test(m.nonce||'')||!sourceId(m.sourceId)||!postId(m.postId)||!Array.isArray(m.texts)||m.texts.length<1||m.texts.length>3||m.texts.some(t=>typeof t!=='string'||!t.trim()||t.length>12000)||m.texts.reduce((n,t)=>n+t.length,0)>24000)return stop();
 const values=m.texts.map(original=>{
  const text=original.replace(/\bzl\b/giu,'zł').replace(/(\d+(?:[.,]\d+)?)\s+metr(?:y|ów|ow)\b(?!\s+(?:od|do)\b)/giu,'$1 m2').replace(/(\d)\s*m\s*2\b/giu,'$1 m²');
  const r=row(m.postId,m.sourceId,text,fields,preview);
  if(!/\b(?:[1-9]|1[0-9]|20)\s*[-–]?\s*poko[ji]/iu.test(original))r.rooms=null;
  if(!/\d(?:[.,]\d+)?\s*m\s*[²2]|\d(?:[.,]\d+)?\s+metr(?:y|ów|ow)\b(?!\s+(?:od|do)\b)/iu.test(original))r.area=null;
  return r;
 });
 const out={...values[0]};let conflict=false;
 for(const key of ['price','area','rooms','district','neighborhood','street']){
  const distinct=[...new Set(values.map(r=>r[key]).filter(v=>v!==null))];out[key]=distinct.length===1?distinct[0]:null;if(distinct.length>1)conflict=true;
 }
 if(out.price===null)out.priceSource='NONE';else out.priceSource=values.find(r=>r.price===out.price).priceSource;
 if(conflict){out.usable=false;out.qualification='CONFLICT';}
 else if(values.some(r=>r.qualification==='FOREIGN_CITY')){out.usable=false;out.qualification='FOREIGN_CITY';}
 else if(values.some(r=>!['UNKNOWN','SELL_PROPERTY'].includes(r.intent))){out.usable=false;out.qualification='INTENT';}
 else if(values.some(r=>r.intent==='SELL_PROPERTY'&&r.usable)){out.intent='SELL_PROPERTY';out.usable=true;out.qualification='CANDIDATE';}
 const stats=preview.zero();stats.verified=1;stats.candidates=1;
 return {type:'profileOcrFieldsResult',status:'OK',reason:'DONE',rows:[out],stats};
}
const api={postIdentity,structuredRecords,structuredText,identity,waitIdentity,link,onePost,cards,row,run,postId,ocr,capturePhoto,viewport};if(typeof module!=='undefined')module.exports=api;root.FlipProfileReader=api;
})(globalThis);
