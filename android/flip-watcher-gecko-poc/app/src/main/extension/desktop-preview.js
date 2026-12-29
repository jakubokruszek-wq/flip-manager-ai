/* Isolated/native-consented local projection. No storage, upload or public page bridge. */
(function(root){
'use strict';
const containers=root.FlipPostContainers||(typeof require==='function'?require('./post-containers.js'):null);
const statKeys=['candidates','dom','hydration','network','duplicates','rejected','ambiguous','scripts','scrollSteps','scrollMoves','requests','bytes','verified','desktop','filtered','completed','streamErrors','decodeErrors','oversize','limitSkipped','articles','mobile','scrollSeen','scrollNoRange','scrollHidden','scrollOffscreen','scrollUnbound','scrollRoot','scrollInner','scrollHit','scrollElapsedMs','scrollStalls','scrollAtEnd','scrollNoTarget','scrollTailAttempts','scrollTailMoves','pageFocused','pageVisible','scrollNativeSteps','scrollNativeMoves','photoPreviewFrames','photoPreviews','viewportHeight','visualViewportHeight','rootRemaining','viewportModule','viewportGranted','viewportReady','viewportProbeCode','nativeRequests','nativeRejected','nativeTimeout','pointMisses','mediaBindingPosts','pointProbes','pointEmpty','pointFrame','pointForeign','pointForm','pointDialog','pointComment','pointCommentable','pointChrome','pointUnbound','pointWidget','pointCache','pointCacheCards','pointRects','viewportWidth','visualWidth','visualOffsetX','visualOffsetY','visualScale100','gestureRequested','gestureTouches','gestureAnchored','gestureRejected','gestureWaitMs','gestureScrollSteps','gestureScrollMoves','noticeDetected','noticeClosed','noticeReason','noticeModals','noticeVisible','noticeNameSource','photoExactCards','photoNetworkCards','photoSources','photoIdentityRejected','photoUnready','photoGeometryRejected','photoOccluded','photoAlreadyDone','photoSelected','photoRawImg','photoRawSvg','photoRawCss','photoOwnerRejected','photoScopeRejected','photoAnchorRejected','photoSizeRejected','photoSourceRejected','photoCssUnready','scrollFast','scrollCadenceMs','photoNetworkAnchors','photoSvgBounds','photoTinyBound','photoDocumentNodes','photoDocumentBound','photoDocumentSelected','textExpandAttempts','textExpanded','textExpandRejected','textFullRecords','textExpandArmed','textCardsBound','textMessageNodes','textControlNodes','textRecognized','dataPrice','dataArea','dataRooms','dataLocation','dataNoText'];
const zero=()=>Object.fromEntries(statKeys.map(k=>[k,0]));
function groupURL(raw,group,fixture){try{const u=new URL(raw);return /^[A-Za-z0-9._-]{1,100}$/.test(group)&&!u.username&&!u.password&&!u.hash&&(fixture||!u.search)&&u.pathname.replace(/\/$/,'')==='/groups/'+group&&((u.protocol==='https:'&&!u.port&&['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname))||(fixture===true&&u.protocol==='http:'&&u.hostname==='127.0.0.1'));}catch{return false;}}
function exact(raw,group){try{const u=new URL(raw);const p=u.pathname.match(/^\/groups\/([^/]+)\/(?:posts|permalink)\/(\d{5,30})\/?$/);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)&&p?.[1]===group?p[2]:null;}catch{return null;}}
function explicitIds(body,group){const ids=new Set();let n=0;for(const m of body.matchAll(/"(?:url|permalink|permalink_url)"\s*:\s*("(?:[^"\\]|\\.)*")/g)){if(++n>400)break;try{const id=exact(JSON.parse(m[1]),group);if(id)ids.add(id);}catch{}}return ids;}
const bounded=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
// Private bounded image evidence. No URL/media key leaves the extension model.
function imageURL(raw){try{const u=new URL(raw);if(u.protocol!=='https:'||u.port||u.username||u.password||!['facebook.com','fbcdn.net'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h))||/\.(?:mp4|webm|m3u8)(?:$|\/)/i.test(u.pathname)||u.pathname.length>2048)return null;return u.origin+u.pathname;}catch{return null;}}
// POC-only supplement: keep typed Photo IDs and rendition URLs within an
// independently accepted story's own attachment boundary. Never derive post IDs.
function networkMedia(records,body,source,core){
 if(!Array.isArray(records)||typeof body!=='string'||body.length>2097152||typeof source?.sourceId!=='string')return records;
 const accepted=new Map(records.slice(0,100).filter(r=>exact(r.permalink,source.sourceId)===r.postId).map(r=>[r.postId,r]));
 if(!accepted.size)return records;
 const roots=[];const clean=body.replace(/^\s*for\s*\(;;\);?/, '').trim();
 try{roots.push(JSON.parse(clean));}catch{let lines=0;for(const line of clean.split('\n')){if(++lines>256||roots.length===64)break;try{roots.push(JSON.parse(line));}catch{}}}
 const extras=new Map(),messages=new Map(),digits=v=>typeof v==='string'&&/^\d{5,30}$/.test(v)?v:null;
 const kind=n=>typeof n.__typename==='string'?n.__typename:typeof n.typename==='string'?n.typename:'';
 const rootId=n=>digits(n.post_id)||digits(n.postId)||digits(n.story_fbid)||digits(n.story_id)||digits(n.storyId)||(/^(?:Story|Post)$/.test(kind(n))?digits(n.id):null);
 const excluded=key=>/(?:shared|quoted|crosspost|reshare|original_story|attached_story|actor|author|owner|profile|avatar|comment|feedback|video)/i.test(key);
 let visited=0;
 function walk(n,depth,owner=null,attachment=false,storyBoundary=false){
  if(!n||typeof n!=='object'||depth>20||++visited>10000)return;
  if(Array.isArray(n)){for(const child of n.slice(0,100))walk(child,depth+1,owner,attachment,storyBoundary);return;}
  if(/(?:Video|User|Page|Comment|Feedback|Actor|Profile|shared|quoted|crosspost|reshare)/i.test(kind(n)))return;
  const storyIds=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(n[k])).filter(Boolean);
  if(/^(?:Story|Post)$/.test(kind(n))&&digits(n.id))storyIds.push(digits(n.id));
  if(new Set(storyIds).size>1)return;
  const rid=rootId(n);
  if((storyBoundary||/^(?:Story|Post)$/.test(kind(n)))&&!rid)return;
  const directLinks=['url','permalink','permalink_url'].filter(k=>typeof n[k]==='string').map(k=>core.parsePostLink(n[k])).filter(Boolean);
  if(owner&&directLinks.some(p=>p.sourceType!=='GROUP'||p.sourceId!==source.sourceId||p.postId!==owner))return;
  if(rid){
   // Every nested story needs its own direct, exact group link. A foreign or
   // unbound story terminates ancestry; it cannot inherit its parent's owner.
   const links=directLinks;
   const own=accepted.has(rid)&&links.length>0&&links.every(p=>p.sourceType==='GROUP'&&p.sourceId===source.sourceId&&p.postId===rid)&&['url','permalink','permalink_url'].some(k=>exact(n[k],source.sourceId)===rid);
   if(owner&&rid!==owner)return;
   owner=own?rid:null;attachment=false;
  }
  if(owner&&rid===owner&&!attachment){
   for(const key of ['message','text','body']){
    const value=n[key],raw=typeof value==='string'?value:value&&typeof value.text==='string'?value.text:null;
    if(!raw||raw.length>12000)continue;const text=messageText(raw);if(!text)continue;
    const set=messages.get(owner)||new Set();if(set.size<20)set.add(text);messages.set(owner,set);
   }
  }
  if(owner&&attachment&&/^(?:Photo|Image)$/.test(kind(n))){
   const mediaIds=['photo_id','photoId','media_id','mediaId','id'].map(k=>digits(n[k])).filter(Boolean);
   const mediaId=new Set(mediaIds).size===1?mediaIds[0]:null;
   if(mediaId){
    const list=extras.get(owner)||[];
    for(const [key,value] of Object.entries(n).slice(0,100)){
     if(!/^(?:image(?:_[a-z0-9_]+)?|photo_image|viewer_image|preview_image|large_share_image|full_image|uri|url|src)$/i.test(key))continue;
     const raw=typeof value==='string'?value:value&&typeof value==='object'?(value.uri||value.url||value.src):null;
     const url=imageURL(raw);if(!url||list.length>=60||list.some(x=>x.mediaId===mediaId&&x.url===url))continue;
     list.push({url,mediaId,exactPostId:owner,exactAssociation:true,discoveryLayers:['NETWORK']});
    }
    extras.set(owner,list);
   }
  }
  for(const [key,child] of Object.entries(n).slice(0,100))if(!excluded(key))walk(child,depth+1,owner,attachment||/^(?:attachments|attachment|all_subattachments|subattachments|media|photo)$/.test(key),/^(?:story|post|stories|posts)$/.test(key));
 }
 for(const root of roots)walk(root,0);
 return records.map(r=>{
  const result=extras.has(r.postId)?{...r,media:[...(r.media||[]).slice(0,100),...extras.get(r.postId)]}:r;
  const choices=[...(messages.get(r.postId)||[])];if(!choices.length)return result;
  const longer=choices.sort((a,b)=>b.length-a.length)[0];
  const prefix=v=>messageText(v).replace(/(?:\.{3}|…)\s*$/u,'').replace(/\s+/gu,' ').trim();
  const comparable=messageText(longer).replace(/\s+/gu,' ');
  // A fuller own message can replace only its prefix, never a competing text.
  const path=r.__structuredDiagnostics?.structuredTextPath;
  const borrowed=typeof path==='string'&&/(?:shared|quoted|crosspost|reshare|original_story|attached_story)/i.test(path);
  const old=borrowed?'':typeof r.text==='string'?r.text:'';
  if(!choices.every(t=>comparable.startsWith(prefix(t)))||old&&!comparable.startsWith(prefix(old))||longer.length<=old.length)return result;
  return {...result,text:longer,__structuredDiagnostics:{...r.__structuredDiagnostics,structuredTextPath:'poc_verified_own.message',ownFullText:true}};
 });
}
function photoLinkId(raw){try{const u=new URL(raw);if(u.protocol!=='https:'||u.port||u.username||u.password||!['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname))return null;
 const id=/^\/photo(?:\.php)?\/?$/.test(u.pathname)?u.searchParams.get('fbid'):u.pathname.match(/^\/(?:[^/]+\/)?photos\/(?:(?:a|pcb)\.\d{5,30}\/)?(\d{5,30})\/?$/)?.[1];return /^\d{5,30}$/.test(id||'')?id:null;}catch{return null;}}
// Discovery uses null, never a fabricated post ID. A permalink wrapper remains
// evidence to check against the independently parsed network media owner.
// Read already rendered CSS images only. Never create an Image or fetch a URL.
function cssPhotoSource(node){
 const view=node.ownerDocument?.defaultView;
 if(!view||node.childElementCount!==0||(node.textContent||'').trim())return null;
 for(const pseudo of ['::before','::after']){const c=view.getComputedStyle(node,pseudo)?.content;if(c&&c!=='none'&&c!=='normal'&&c!=='""')return null;}
 const value=view.getComputedStyle(node)?.backgroundImage||'';
 if(value.length>8192)return null;
 const m=value.match(/^url\((?:"([^"\\]*)"|'([^'\\]*)'|([^()'"\\\s]+))\)$/);return m?(m[1]||m[2]||m[3]):null;
}
function cssPhotoLoaded(node,raw){
 if(!raw)return false;const doc=node.ownerDocument;
 // A decoded matching image or completed resource is evidence of an existing
 // page load, not permission to issue a new media request.
 if(Array.from(doc?.images||[]).slice(0,500).some(n=>(n.currentSrc||n.src)===raw&&n.complete===true&&n.naturalWidth>0))return true;
 return (doc?.defaultView?.performance?.getEntriesByName?.(raw)||[]).slice(0,20).some(e=>e.entryType==='resource'&&e.responseEnd>0&&['css','img'].includes(e.initiatorType));
}
// An opaque photo route is only a wrapper, never an ID or post association.
function opaquePhotoLink(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)&&(/^\/photo(?:\.php)?\/?$/.test(u.pathname)||/^\/(?:[^/]+\/)?photos\//.test(u.pathname));}catch{return false;}}
// A Marketplace item link is only an attachment wrapper. It never identifies
// the group post: capture still requires an independent unique network owner.
function marketplacePhotoLink(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)&&/^\/marketplace\/item\/\d{5,30}\/?$/.test(u.pathname);}catch{return false;}}
function photoSvgRoot(n){
 if(String(n.tagName).toLowerCase()!=='image')return null;
 const svg=n.closest?.('svg');
 if(!svg||svg.ownerDocument!==n.ownerDocument||!svg.contains?.(n)||svg.querySelectorAll('image').length!==1||svg.querySelector('text,foreignObject,path,rect,circle,ellipse,line,polygon,polyline,use'))return null;
 return svg;
}
// SVGAnchorElement.href is SVGAnimatedString, unlike HTMLAnchorElement.href.
// Use the displayed animated value and resolve relative links without coercing objects.
function photoAnchorHref(anchor){
 if(!anchor)return null;
 try{const value=anchor.href;const raw=typeof value==='string'?value:typeof value?.animVal==='string'?value.animVal:typeof value?.baseVal==='string'?value.baseVal:anchor.getAttribute?.('href');
  return typeof raw==='string'&&raw.length>0&&raw.length<=8192?new URL(raw,anchor.ownerDocument?.baseURI).href:null;
 }catch{return null;}
}
// Facebook coloured text posts are rendered content, often without any IMG.
// Only the own message panel inside an exactly identified article may be cropped.
function textPosterNodes(card,postId){
 if(!/^\d{5,30}$/.test(postId||''))return[];
 const doc=card.ownerDocument,w=doc?.defaultView,result=[];
 if(!w?.getComputedStyle)return result;
 const described=String(card.getAttribute?.('aria-describedby')||'').trim().split(/\s+/u);
 const messages=ownMessageNodes(card).filter(n=>n.matches?.(messageSelector)||described.includes(n.id)||paintedOwnMessageNodes(card).includes(n));
 const ancestors=messages.flatMap(message=>{const out=[];for(let n=message.parentElement,depth=0;n&&n!==card&&depth<4;n=n.parentElement,depth++)out.push(n);return out;});
 const candidates=[...new Set([...Array.from(card.querySelectorAll('[style*="background"],'+messageSelector)),...messages,...ancestors])].slice(0,100);
 for(const n of candidates){
  const own=()=>containers.owner(n)===card&&!n.closest('[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],video,form,header,nav');
  if(!own())continue;
  const nested=n.querySelector?.(messageSelector);
  const message=messages.find(m=>m===n||n.contains?.(m)||m.contains?.(n))||(messages.includes(nested)?nested:null);
  if(!message||containers.owner(message)!==card)continue;
  const source=()=>n.innerText?.trim()||'',text=source(),style=w.getComputedStyle(n),rect=n.getBoundingClientRect();
  const largeText=()=>[message,...Array.from(message.querySelectorAll?.('span,div,p')||[]).slice(0,32)].some(e=>e.innerText?.trim()&&Number.parseFloat(w.getComputedStyle(e).fontSize)>=18);
  const painted=()=>{const s=w.getComputedStyle(n);return s.backgroundImage&&s.backgroundImage!=='none'||s.backgroundColor&&!['transparent','rgba(0, 0, 0, 0)'].includes(s.backgroundColor);};
  if(!painted()||rect.width<200||rect.height<120||!largeText()||text.length<25||text.length>2000||text!==(message.innerText?.trim()||'')||!/\d+(?:[.,]\d+)?\s*m\s*[²2]/iu.test(text))continue;
  if(result.some(p=>p.node.contains(n)||n.contains(p.node)))continue;
  result.push({node:n,source,ready:()=>n.isConnected!==false&&own()&&ownMessageNodes(card).includes(message)&&painted()&&source()===text,item:{posterKey:'poster:'+postId,exactPostId:postId,exactAssociation:true,domPhoto:true,networkRequired:false}});
 }
 return result;
}
// A fallback is the actual own message, not a reconstruction or an arbitrary
// article rectangle. Native image candidates always run before this node.
function hasListingMedia(n){
 if(!n.querySelector?.('img'))return false;
 const images=Array.from(n.querySelectorAll('img'));
 return images.length>32||images.some(img=>{
  const rect=img.getBoundingClientRect();
  return !(rect.width<=32&&rect.height<=32&&img.width<=32&&img.height<=32&&
   /^\p{Extended_Pictographic}[\uFE0F\u200D\p{Emoji_Modifier}\p{Extended_Pictographic}]*$/u.test(img.alt||''));
 });
}
function plainTextPreviewNodes(card,postId){
 if(!/^\d{5,30}$/.test(postId||''))return[];
 const fields=root.FlipDesktopFields;if(!fields?.previewFields)return[];
 const messages=ownMessageNodes(card),result=[];
 for(const n of messages){
  const own=()=>n.isConnected!==false&&containers.owner(n)===card&&!n.closest(textForbidden+',header,nav,footer');
  if(!own()||typeof n.getBoundingClientRect!=='function'||hasListingMedia(n)||n.querySelector?.('svg,video,iframe,article,[role="article"],button,[role="button"],'+textForbidden))continue;
  const source=()=>n.innerText?.trim()||'',text=source(),rect=n.getBoundingClientRect();
  if(text.length<25||text.length>12000||messageText(text).replace(/\s+/gu,' ')!==ownMessageNodeText(n,card).replace(/\s+/gu,' ')||rect.width<200||rect.height<=0)continue;
  const f=fields.previewFields({postText:text});if(f.intent!=='SELL_PROPERTY'||f.usable!==true)continue;
  result.push({node:n,source,ready:()=>own()&&ownMessageNodes(card).includes(n)&&source()===text,item:{posterKey:'poster:'+postId,exactPostId:postId,exactAssociation:true,domPhoto:true,networkRequired:false,fallbackText:true}});
 }
 return result.length===1?result:[];
}
function photoNodes(card,postId,group,core,audit=null){
 const count=k=>{if(audit)audit[k]=Math.min(10000,(audit[k]||0)+1);};
 const result=[];const video=!!card.querySelector?.('video');
 const native=Array.from(card.querySelectorAll('img,svg image')).slice(0,100);
 const css=Array.from(card.querySelectorAll('[style*="background"],[role="img"]')).slice(0,100).filter(n=>!native.includes(n));
 for(const n of [...native,...css]){
  const background=css.includes(n);count(background?'photoRawCss':n.tagName==='IMG'?'photoRawImg':'photoRawSvg');
  if(containers.owner(n)!==card){count('photoOwnerRejected');continue;}
  if(n.closest('[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],video')){count('photoScopeRejected');continue;}
  const svg=photoSvgRoot(n),renderNode=svg||n;const rect=renderNode.getBoundingClientRect();const a=n.closest('a[href]'),anchorHref=photoAnchorHref(a);const mediaId=photoLinkId(anchorHref);let linkedPostId=null,networkAnchor=false;
  if(a&&!mediaId){const p=core.parsePostLink(anchorHref);
   if(p){if(p.sourceType!=='GROUP'||p.sourceId!==group||(postId!==null&&p.postId!==postId)){count('photoAnchorRejected');continue;}linkedPostId=p.postId;}
   else if(opaquePhotoLink(anchorHref)||marketplacePhotoLink(anchorHref))networkAnchor=true;
   else{count('photoAnchorRejected');continue;}
  }
  if(rect.width<60||rect.height<60){count('photoSizeRejected');continue;}
  if(!mediaId&&video){count('photoScopeRejected');continue;}
  const source=()=>background?cssPhotoSource(n):n.currentSrc||n.getAttribute?.('src')||n.getAttribute?.('href')||n.getAttributeNS?.('http://www.w3.org/1999/xlink','href');
  const raw=source(),url=imageURL(raw);if(!mediaId&&!url){count('photoSourceRejected');continue;}
  if(background&&(!raw||!cssPhotoLoaded(n,raw))){count('photoCssUnready');continue;}
  // Unlinked small tiles require independent exact network-media ownership.
  // They cannot inflate DOM-only image evidence or adopt an avatar by size.
  const networkRequired=networkAnchor||rect.width<80||rect.height<80||(!mediaId&&!linkedPostId&&(rect.width<200||rect.height<100));
  if(networkRequired&&!url){count('photoSourceRejected');continue;}
  if(networkAnchor)count('photoNetworkAnchors');if(svg)count('photoSvgBounds');if(rect.width<80||rect.height<80)count('photoTinyBound');
  result.push({node:renderNode,source,ready:()=>n.isConnected!==false&&containers.owner(n)===card&&n.closest('a[href]')===a&&photoAnchorHref(a)===anchorHref&&!n.closest('[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],video')&&(!svg||photoSvgRoot(n)===svg)&&(!background||cssPhotoLoaded(n,source())),item:{url,mediaId,linkedPostId,networkRequired,exactPostId:postId,exactAssociation:postId!==null,domPhoto:true}});if(result.length===20)break;
 }
 const posters=textPosterNodes(card,postId);return result.concat(posters,plainTextPreviewNodes(card,postId));
}
function domPhotos(card,postId,group,core){return photoNodes(card,postId,group,core).filter(p=>!p.item.networkRequired).map(p=>p.item);}
// Currency-less asking prices require explicit negotiation context on their own line.
// Dotted thousands alone may be a phone, measurement, fee or unrelated number.
function negotiableSaleFields(f,text){
 if(f.intent!=='SELL_PROPERTY'||f.price!==null||f.qualification==='FOREIGN_CITY'||!(f.area>=10))return f;
 const amounts=[...text.matchAll(/^[^\p{L}\d\r\n]*(\d{2,3}(?:[. \u00a0]\d{3}){1,2})[ \t]+do[ \t]+negocjacji[ \t]*[.!]?[ \t]*$/gimu)].map(m=>Number(m[1].replace(/[. \u00a0]/g,''))).filter(n=>n>=50000&&n<=20000000);
 const unique=[...new Set(amounts)];
 return unique.length===1?{...f,price:unique[0],priceSource:'EXPLICIT_TOTAL'}:f;
}
function posterSaleFields(f,text){
 if(f.intent!=='UNKNOWN'||f.qualification==='FOREIGN_CITY'||!['EXPLICIT_TOTAL','THOUSANDS_TOTAL'].includes(f.priceSource)||!(f.price>=100000&&f.area>=10&&f.area<=500))return f;
 const t=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ł/g,'l').toLowerCase();
 if(/\b(?:szukam|poszukuje|kupie|budzet|wynaj|najem|odstepne|zamienie|remontujemy|wykonujemy|koszt remontu|wycena|przyklad|przykladow|sprzedane|sprzedalem|nieaktualne)\w*/u.test(t))return f;
 const anchors=[/\b(?:mieszkan\w*|kawaler\w*|apartament\w*)/u,/\bblok\w*/u,/\b(?:pietr\w*|balkon\w*)/u,/\b(?:do remontu|po remoncie|do odswiezenia|stan deweloperski)/u].filter(p=>p.test(t)).length;
 // Area + an explicit total asking price + two independent residential facts.
 return anchors>=2?{...f,intent:'SELL_PROPERTY',usable:true,qualification:'CANDIDATE'}:f;
}
// Initial feed data may follow many small bootstrap scripts. Inspect a bounded
// document slice, then parse only scripts containing an exact own-group link.
function hydrationScripts(doc,group){
 const selected=[];let examined=0,retained=0;
 for(const node of Array.from(doc.querySelectorAll('script:not([src])')).slice(0,400)){
  const text=node.textContent||'';if(!text||text.length>2097152)continue;
  if(examined+text.length>8388608)break;examined+=text.length;
  if(!explicitIds(text,group).size||retained+text.length>4194304)continue;
  selected.push(text);retained+=text.length;if(selected.length===64)break;
 }
 return selected;
}
function createModel(core,fields,group,collectPostText=false){
 const hydrationSeen=new Set();let hydrationBytes=0;
 const rowKeys=['postId','permalink','layer','price','priceSource','area','rooms','district','neighborhood','street','intent','usable','photos','qualification'];
 const qualifications=['CANDIDATE','NO_TEXT','FOREIGN_CITY','NOT_PROPERTY','INTENT','MISSING_FIELDS','CONFLICT','CLASSIFIER'];
 const intents=['SELL_PROPERTY','BUY_PROPERTY','RENT_OFFER','RENT_WANTED','SERVICE','OTHER','UNKNOWN'];
 function cleanRow(r){
  if(!qualifications.includes(r?.qualification))return null;
  if(!r||Object.keys(r).some(k=>!rowKeys.includes(k))||rowKeys.some(k=>!(k in r))||exact(r.permalink,group)!==r.postId||!['DOM','HYDRATION','NETWORK','MIXED'].includes(r.layer)||!intents.includes(r.intent)||typeof r.usable!=='boolean'||!Number.isInteger(r.photos)||r.photos<0||r.photos>20)return null;
  for(const [k,min,max] of [['price',1,20000000],['area',1,9999],['rooms',1,20]])if(r[k]!==null&&(bounded(r[k],min,max)===null||(k==='rooms'&&!Number.isInteger(r[k]))))return null;
  for(const k of ['district','neighborhood','street'])if(r[k]!==null&&(typeof r[k]!=='string'||r[k].length>80||/[\u0000-\u001f]/.test(r[k])))return null;
  if(!['NONE','EXPLICIT_TOTAL','THOUSANDS_TOTAL','DERIVED_FROM_PRICE_PER_M2'].includes(r.priceSource)||(r.price===null)!==(r.priceSource==='NONE'))return null;
  return Object.fromEntries(rowKeys.map(k=>[k,r[k]]));
 }

 const maxPosts=collectPostText?50:20;
 const rows=new Map(),blocked=new Map(),photoEvidence=new Map(),postTexts=new Map(),stats=zero();
 function photos(record,layer){
  let evidence=photoEvidence.get(record.postId);
  if(!evidence){if(photoEvidence.size>=maxPosts)return 0;evidence={ids:new Set(),urls:new Map()};photoEvidence.set(record.postId,evidence);}
  for(const item of (Array.isArray(record.media)?record.media:[]).slice(0,100)){
   if(item?.exactAssociation!==true||item.exactPostId!==record.postId)continue;
   const id=typeof item.mediaId==='string'&&/^\d{5,30}$/.test(item.mediaId)?item.mediaId:null,url=imageURL(item.url);
   if(!url&&!(layer==='DOM'&&item.domPhoto===true&&id))continue;
   if(id&&evidence.ids.size<20)evidence.ids.add(id);
   if(url&&(evidence.urls.has(url)||evidence.urls.size<20)){
    const prior=evidence.urls.get(url);evidence.urls.set(url,prior||id||null);
   }
  }
  return Math.min(20,evidence.ids.size+[...evidence.urls.values()].filter(id=>!id).length);
 }
 function unresolved(row){return ['SELL_PROPERTY','UNKNOWN'].includes(row.intent)&&['NO_TEXT','MISSING_FIELDS','NOT_PROPERTY','CLASSIFIER'].includes(row.qualification);}
 function eligible(row){return row.usable===true&&['SELL_PROPERTY','UNKNOWN'].includes(row.intent)&&[row.price,row.area,row.rooms].some(v=>v!==null);}
 // Keep the bounded preview useful without replacing a retained offer or media evidence.
 function admit(row){
  if(rows.has(row.postId)||rows.size<maxPosts)return true;
  const review=row.photos>0&&unresolved(row);
  const partial=row.layer==='DOM'&&row.usable===true&&row.intent==='SELL_PROPERTY'&&row.qualification==='MISSING_FIELDS';
  const victim=eligible(row)||review||partial?[...rows.values()].find(old=>unresolved(old)&&!eligible(old)&&old.photos===0&&!blocked.get(old.postId)?.size&&(!partial||old.qualification==='NO_TEXT')):null;
  if(!victim){stats.rejected++;return false;}
  rows.delete(victim.postId);postTexts.delete(victim.postId);blocked.delete(victim.postId);photoEvidence.delete(victim.postId);return true;
 }
 function project(r,layer){
  if(!r||!/^\d{5,30}$/.test(r.postId)||exact(r.permalink,group)!==r.postId){stats.rejected++;return null;}
  // A shared/quoted story's message is not the enclosing post's own message.
  const path=r.__structuredDiagnostics?.structuredTextPath;
  const borrowed=layer!=='DOM'&&typeof path==='string'&&/(?:^|\.)(?:[^.]*shared[^.]*|[^.]*quoted[^.]*|crosspost[^.]*|reshare[^.]*|original_story|attached_story)(?:\.|$)/i.test(path);
  const ownText=!borrowed&&typeof r.text==='string'?r.text.slice(0,12000):'';
  let f=posterSaleFields(negotiableSaleFields(fields.previewFields({postText:ownText}),ownText),ownText);
  if(layer==='DOM'&&(r.media||[]).some(p=>p.posterKey==='poster:'+r.postId&&p.exactPostId===r.postId))f=posterAddressFields(f,ownText);
  const row={postId:r.postId,permalink:'https://www.facebook.com/groups/'+group+'/posts/'+r.postId+'/',layer,
   price:bounded(f.price,1,20000000),priceSource:bounded(f.price,1,20000000)!==null?f.priceSource:'NONE',area:bounded(f.area,1,9999),rooms:bounded(f.rooms,1,20),
   district:f.district,neighborhood:f.neighborhood,street:typeof f.street==='string'?f.street.slice(0,80):null,intent:f.intent,usable:f.usable===true,
   photos:Number(!borrowed&&(Array.isArray(r.media)?r.media:[]).slice(0,100).some(item=>item?.exactAssociation===true&&item.exactPostId===r.postId&&(imageURL(item.url)||(layer==='DOM'&&item.domPhoto===true&&typeof item.mediaId==='string'&&/^\d{5,30}$/.test(item.mediaId))))),qualification:f.qualification};
  if(!cleanRow(row)){stats.rejected++;return null;}
  if(!admit(row))return null;row.photos=photos(borrowed?{...r,media:[]}:r,layer);return row;
 }
 function merge(row){
  row=cleanRow(row);
  if(!row||exact(row.permalink,group)!==row.postId){stats.rejected++;return false;}
  const old=rows.get(row.postId);
  if(!old&&!admit(row))return false;
  if(old){stats.duplicates++;const foreign=old.qualification==='FOREIGN_CITY'||row.qualification==='FOREIGN_CITY';if(old.qualification==='NO_TEXT'&&row.qualification!=='NO_TEXT')old.qualification=row.qualification;
   else if(row.qualification!=='NO_TEXT'&&old.qualification!==row.qualification)old.qualification='CLASSIFIER';
   const bad=blocked.get(row.postId)||new Set();if(foreign)bad.add('foreignCity');
   for(const k of ['price','area','rooms','district','neighborhood','street']){
    if(k==='price'&&!bad.has(k)&&old.price!==null&&row.price!==null){
     const explicit=x=>['EXPLICIT_TOTAL','THOUSANDS_TOTAL'].includes(x);
     if(old.priceSource==='DERIVED_FROM_PRICE_PER_M2'&&explicit(row.priceSource)){old.price=row.price;old.priceSource=row.priceSource;continue;}
     if(explicit(old.priceSource)&&row.priceSource==='DERIVED_FROM_PRICE_PER_M2')continue;
    }
    if(old[k]!=null&&row[k]!=null&&old[k]!==row[k]){bad.add(k);stats.ambiguous++;}
    old[k]=bad.has(k)?null:old[k]??row[k];
   }
   if(bad.has('price'))old.priceSource='NONE';else if(old.priceSource==='NONE')old.priceSource=row.priceSource;
   if(old.intent!==row.intent&&old.intent!=='UNKNOWN'&&row.intent!=='UNKNOWN'){old.intent='UNKNOWN';old.usable=false;bad.add('intent');}
   else if(old.intent==='UNKNOWN'&&!bad.has('intent'))old.intent=row.intent;
   if(!bad.has('intent')&&!bad.has('foreignCity'))old.usable=old.usable||row.usable;
   if(bad.has('foreignCity'))old.usable=false;
   if(bad.has('intent'))old.qualification='CONFLICT';
   else if(bad.has('foreignCity'))old.qualification='FOREIGN_CITY';
   else if(old.usable&&['SELL_PROPERTY','UNKNOWN'].includes(old.intent)&&[old.price,old.area,old.rooms].some(v=>v!==null))old.qualification='CANDIDATE';
   else if(!['SELL_PROPERTY','UNKNOWN'].includes(old.intent))old.qualification='INTENT';
   else if(['CANDIDATE','MISSING_FIELDS','CLASSIFIER'].includes(old.qualification)&&[old.price,old.area,old.rooms].every(v=>v===null))old.qualification='MISSING_FIELDS';
   old.photos=Math.max(old.photos,row.photos);if(old.layer!==row.layer)old.layer='MIXED';blocked.set(row.postId,bad);
  }else rows.set(row.postId,{...row});
  stats.candidates=rows.size;return true;
 }
 function add(record,layer){if(layer==='NETWORK'&&record?.__structuredDiagnostics?.ownFullText===true)stats.textFullRecords=Math.min(10000,stats.textFullRecords+1);const row=project(record,layer);if(row){stats[layer==='DOM'?'dom':layer==='HYDRATION'?'hydration':'network']++;merge(row);const stored=rows.get(row.postId);if(stored&&row.photos>0)stored.photos=row.photos;
   // Only the own message read from an exactly bound article. Network/quoted
   // text and OCR transcriptions never become the original post description.
   if(collectPostText&&stored&&layer==='DOM'&&typeof record.text==='string'){
    const text=record.text.trim().slice(0,12000);
    if(text&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)){
     const previous=postTexts.get(row.postId);
     // Feed virtualization may collapse an already-expanded own message.
     // Never let that later prefix erase the fuller text of this exact post.
     const prefix=v=>v.replace(/(?:\.{3}|…)\s*(?:(?:zobacz więcej|wyświetl więcej|see more)\s*)?$/iu,'').replace(/\s+/gu,' ').trim();
     if(!previous||!prefix(previous).startsWith(prefix(text))||prefix(text).length>=prefix(previous).length)postTexts.set(row.postId,text);
    }
   }
  }}
 function hydration(texts){const source={sourceType:'GROUP',sourceId:group,sourceUrl:'https://www.facebook.com/groups/'+group+'/',allowGroupRedirect:false};
  for(const body of texts.slice(0,64)){if(typeof body!=='string'||body.length>2097152||hydrationSeen.has(body)||hydrationBytes+body.length>4194304)continue;const ids=explicitIds(body,group);if(!ids.size)continue;hydrationSeen.add(body);hydrationBytes+=body.length;stats.scripts++;
   let found=[];try{found=core.extractStructuredRecordsFromText(body,'HYDRATION',source,0)||[];}catch{stats.rejected++;}
   for(const r of found.slice(0,100))if(ids.has(r.postId)&&r.sourceId===group)add(r,'HYDRATION');
  }
 }
 function mediaBindings(){
  const result=[];
  for(const [postId,e] of photoEvidence)if(rows.has(postId))result.push({postId,ids:[...e.ids],urls:[...e.urls.keys()]});
  return result;
 }
 return {add,merge,hydration,mediaBindings,stats,postTexts:()=>{
  const entries=[...postTexts].filter(([id])=>rows.has(id));
  const total=entries.reduce((sum,[,text])=>sum+text.length,0);
  // Share the existing bounded transport fairly: a few long posts must not
  // silently exclude every later post. Explicit ellipsis preserves partiality.
  const cap=total>64000?Math.floor(64000/entries.length):12000;
  return entries.map(([postId,text])=>({postId,permalink:'https://www.facebook.com/groups/'+group+'/posts/'+postId+'/',text:text.length>cap?text.slice(0,cap-1).replace(/[\uD800-\uDBFF]$/u,'')+'…':text}));
 },rows:()=>[...rows.values()].map(r=>({...r})),clear(){rows.clear();postTexts.clear();blocked.clear();photoEvidence.clear();hydrationSeen.clear();hydrationBytes=0;Object.assign(stats,zero());}};
}
// Snapshot signatures belong only to the currently retained bounded rows.
function mergeSnapshot(model,cache,row){
 const signature=JSON.stringify(row);
 const accepted=cache.get(row.postId)===signature||model.merge(row)===true;
 const ids=new Set(model.rows().map(r=>r.postId));
 for(const id of cache.keys())if(!ids.has(id))cache.delete(id);
 if(accepted&&ids.has(row.postId))cache.set(row.postId,signature);
}
// Same semantic feed candidates as the desktop extension, plus their bounded ancestors.
// Never scroll dialogs, comments or an arbitrary overflow widget.
function scrollContainer(w,stats=null){
 const doc=w.document,root=doc.scrollingElement;
 const cards=Array.from(containers.list(doc)).filter(c=>!containers.owner(c.parentElement)).slice(0,100);
 const candidates=new Set();const add=node=>{if(node&&candidates.size<512)candidates.add(node);};
 const ancestors=node=>{for(let p=node,depth=0;p&&depth<32;depth++,p=p.parentElement)add(p);};
 add(root);add(doc.body);add(doc.documentElement);
 for(const node of Array.from(doc.querySelectorAll('[role="feed"],[data-pagelet*="Feed"]')).slice(0,20))ancestors(node);
 // Hit testing follows the rendered viewport rather than relying on a CSS class or shallow DOM.
 let hits=0;
 for(const [x,y] of [[.5,.25],[.5,.5],[.5,.75],[.25,.5],[.75,.5]]){
  const found=doc.elementsFromPoint?.(w.innerWidth*x,w.innerHeight*y)||[];
  const layers=Array.from(found);
  for(const node of new Set([...layers.slice(0,3),...layers.slice(-3)])){hits++;ancestors(node);}
 }
 for(const card of cards)ancestors(card.parentElement);
 const evidence={scrollSeen:candidates.size,scrollNoRange:0,scrollHidden:0,scrollOffscreen:0,scrollUnbound:0,scrollRoot:0,scrollInner:0,scrollHit:hits,scrollAtEnd:0};
 const usable=[];
 for(const node of candidates){
  if(node.isConnected===false||node.ownerDocument&&node.ownerDocument!==doc){evidence.scrollUnbound++;continue;}
  if(node.scrollHeight-node.clientHeight<32||node.clientHeight<100){evidence.scrollNoRange++;continue;}
  const style=w.getComputedStyle?.(node);
  if(style&&/hidden|clip/.test(style.overflowY)){evidence.scrollHidden++;continue;}
  if(node===root&&(!style||style.overflowY==='visible')&&doc.body&&root!==doc.body&&/hidden|clip/.test(w.getComputedStyle?.(doc.body)?.overflowY||'')){evidence.scrollHidden++;continue;}
  if(node!==root){
   if(!style||!['auto','scroll','overlay'].includes(style.overflowY)||node.closest('[role="dialog"],[role="alertdialog"],[role="comment"],[data-testid*="comment"]')){evidence.scrollHidden++;continue;}
   const rect=node.getBoundingClientRect();
   if(rect.width<250||rect.bottom<=0||rect.top>=w.innerHeight||rect.right<=0||rect.left>=w.innerWidth){evidence.scrollOffscreen++;continue;}
   if(!cards.some(c=>node.contains(c))){evidence.scrollUnbound++;continue;}
  }
  // Total scroll extent is not evidence that this node can still move down.
  const position=node===root?Math.max(Number(w.scrollY)||0,Number(node.scrollTop)||0):Number(node.scrollTop)||0;
  if(node.scrollHeight-node.clientHeight-position<=2){evidence.scrollAtEnd++;continue;}
  usable.push({node,count:cards.filter(c=>node===root||node.contains(c)).length});
 }
 usable.sort((a,b)=>b.count-a.count||(a.node===root?1:b.node===root?-1:0)||b.node.clientHeight-a.node.clientHeight);
 const selected=usable[0]?.node||null;
 if(selected)evidence[selected===root?'scrollRoot':'scrollInner']=1;
 if(stats)for(const k of Object.keys(evidence))stats[k]=Math.max(stats[k]||0,evidence[k]);
 return selected;
}
// A bound post below the actual viewport may sit behind a clipped ancestor even
// when the chosen inner feed has reached its end. Use only ordinary DOM scrolling.
function boundTail(w,core,group){
 const doc=w.document;
 const cards=Array.from(containers.list(doc)).filter(c=>!containers.owner(c.parentElement));
 if(cards.length>100)return null;
 for(const card of cards.slice().reverse()){
 if(!card||card.isConnected===false||card.ownerDocument!==doc||typeof card.scrollIntoView!=='function'||card.closest('[role="dialog"],[role="alertdialog"],[role="comment"],[data-testid*="comment"]'))continue;
 const links=Array.from(card.querySelectorAll('a[href]')).filter(a=>containers.owner(a)===card).slice(0,100).map(a=>core.parsePostLink(a.href)).filter(Boolean);
 if(!links.length||links.some(l=>l.sourceType!=='GROUP'||l.sourceId!==group)||new Set(links.map(l=>l.postId)).size!==1)continue;
 return card;
 }return null;
}
// overflow:hidden allows ordinary programmatic scrolling; overflow:clip does not.
// Only recover through ancestors of the exact last post, after normal selection
// and visible-tail alignment fail. Never change page styles or synthesize input.
function recoveryContainer(w,core,group){
 const card=boundTail(w,core,group);if(!card)return null;
 const doc=w.document,root=doc.scrollingElement,usable=[],ancestors=[];
 for(let node=card.parentElement,depth=0;node&&depth<32;node=node.parentElement,depth++)ancestors.push(node);
 if(root?.contains?.(card)&&!ancestors.includes(root))ancestors.push(root);
 for(const node of ancestors){
  if(node.isConnected===false||node.ownerDocument!==doc||node.closest('[role="dialog"],[role="alertdialog"],[role="comment"],[data-testid*="comment"]'))continue;
  const style=w.getComputedStyle(node);
  const propagatedHidden=node===root&&style?.overflowY==='visible'&&doc.body&&w.getComputedStyle(doc.body)?.overflowY==='hidden';
  if(!style||!propagatedHidden&&!['hidden','auto','scroll','overlay'].includes(style.overflowY))continue;
  if(node.clientHeight<100||node.scrollHeight-node.clientHeight-(Number(node===root?w.scrollY:node.scrollTop)||0)<=2)continue;
  const rect=node.getBoundingClientRect();
  if(rect.width<250||node!==root&&(rect.bottom<=0||rect.top>=w.innerHeight||rect.right<=0||rect.left>=w.innerWidth))continue;
  usable.push(node);
 }
 // Move the outermost eligible ancestor, rather than another exhausted inner feed.
 return usable.at(-1)||null;
}
// 0.5.7 (40a236f) tail alignment, with the later fail-closed 100-card cap.
function baselineTailTarget(w,core,group){
 const doc=w.document;
 const cards=Array.from(containers.list(doc)).filter(c=>!containers.owner(c.parentElement));
 if(cards.length>100)return null;
 const card=cards.at(-1);
 if(!card||card.isConnected===false||card.ownerDocument!==doc||typeof card.scrollIntoView!=='function'||card.closest('[role="dialog"],[role="alertdialog"],[role="comment"],[data-testid*="comment"]'))return null;
 const links=Array.from(card.querySelectorAll('a[href]')).filter(a=>containers.owner(a)===card).slice(0,100).map(a=>core.parsePostLink(a.href)).filter(Boolean);
 if(!links.length||links.some(l=>l.sourceType!=='GROUP'||l.sourceId!==group)||new Set(links.map(l=>l.postId)).size!==1)return null;
 const rect=card.getBoundingClientRect();
 const vp=w.visualViewport,top=Number(vp?.offsetTop)||0,height=Math.min(w.innerHeight,Number(vp?.height)||w.innerHeight);
 if(rect.width<250||rect.height<1||rect.bottom<=top+height-16||rect.left>=w.innerWidth||rect.right<=0)return null;
 return card;
}

function tailTarget(w,core,group){
 const card=boundTail(w,core,group);if(!card)return null;
 const rect=card.getBoundingClientRect();
 const vp=w.visualViewport,top=Number(vp?.offsetTop)||0,height=Math.min(w.innerHeight,Number(vp?.height)||w.innerHeight);
 if(rect.width<250||rect.height<1||rect.bottom<=top+height+2||rect.left>=w.innerWidth||rect.right<=0)return null;
 return card;
}
function scrollTrace(w,card){
 const nodes=[];for(let n=card.parentElement,depth=0;n&&depth<32;depth++,n=n.parentElement)nodes.push([n,Number(n.scrollTop)||0]);
 const before=Number(w.scrollY)||0;
 return ()=>Number(w.scrollY)>before+1||nodes.some(([n,y])=>n.isConnected!==false&&(Number(n.scrollTop)||0)>y+1);
}
const messageSelector='[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-testid="post_message"],[data-ad-rendering-role="message"],[data-ad-rendering-role="story_message"]';
const textForbidden='[role="dialog"],[role="alertdialog"],[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote,form,input,textarea,[contenteditable="true"]';
function messageText(value){return typeof value==='string'?value.replace(/\r\n?/g,'\n').replace(/[^\S\n]+/gu,' ').replace(/ *\n */g,'\n').trim():'';}
// An unmarked coloured message is accepted only as a unique, visible,
// standalone painted sale panel inside a card with one exact group-post link.
// This is not a fallback to arbitrary card text, comments, link previews or OCR.
function paintedOwnMessageNodes(card){
 const doc=card.ownerDocument,w=doc?.defaultView,core=root.FlipFacebookCollectorCore,fields=root.FlipDesktopFields;
 if(!w?.getComputedStyle||!core?.parsePostLink||!fields?.previewFields)return[];
 const anchors=card.querySelectorAll('a[href]');if(anchors.length>100)return[];
 const links=Array.from(anchors).filter(a=>containers.owner(a)===card).map(a=>core.parsePostLink(a.href)).filter(Boolean);
 if(!links.length||links.some(p=>p.sourceType!=='GROUP')||new Set(links.map(p=>p.sourceId+'/'+p.postId)).size!==1)return[];
 const nodes=card.querySelectorAll('[dir="auto"]');if(nodes.length>100)return[];
 const found=[];
 for(const message of nodes){
  const messageValue=messageText(message.innerText);
  if(messageValue.length<25||messageValue.length>2000||!/[0-9]+(?:[.,][0-9]+)?\s*m\s*[²2]/iu.test(messageValue)||!/(?:zł|PLN)/iu.test(messageValue))continue;
  const f=fields.previewFields({postText:messageValue});if(f.intent!=='SELL_PROPERTY'||f.usable!==true||!(f.price>=50000&&f.area>=10&&f.area<=500))continue;
  for(let n=message,depth=0;n&&n!==card&&depth<5;n=n.parentElement,depth++){
   if(n.isConnected===false||n.ownerDocument!==doc||containers.owner(n)!==card||n.closest(textForbidden+',header,nav,footer,a,button,[hidden],[aria-hidden="true"]'))continue;
   if(n.querySelector?.('a,button,[role="button"],img,svg,video,iframe,article,[role="article"],'+textForbidden))continue;
   const style=w.getComputedStyle(n),r=n.getBoundingClientRect();
   if(style.display==='none'||/hidden|collapse/.test(style.visibility)||Number(style.opacity??1)<=0||r.width<200||r.height<120)continue;
   const painted=style.backgroundImage&&style.backgroundImage!=='none'||style.backgroundColor&&!['transparent','rgba(0, 0, 0, 0)'].includes(style.backgroundColor);
   const text=messageText(n.innerText);
   if(!painted||text!==messageValue)continue;
   if(![n,...Array.from(n.querySelectorAll('span,div,p')).slice(0,32)].some(e=>e.innerText?.trim()&&Number.parseFloat(w.getComputedStyle(e).fontSize)>=18))continue;
   if(!found.includes(n))found.push(n);
  }
 }
 const outer=found.filter(n=>!found.some(other=>other!==n&&other.contains?.(n)));
 return outer.length===1?outer:[];
}
// Some photo posts expose their own body only as dir=auto, without message
// markers or ARIA bindings. Accept one standalone sale body, never card text.
// Appearance is not ownership: plain bodies use the same exact-post boundary
// and exclusions as coloured panels, but are not screenshot/poster targets.
function plainOwnMessageNodes(card){
 const doc=card.ownerDocument,w=doc?.defaultView,core=root.FlipFacebookCollectorCore,fields=root.FlipDesktopFields;
 if(!w?.getComputedStyle||!core?.parsePostLink||!fields?.previewFields)return[];
 const anchors=card.querySelectorAll('a[href]');if(anchors.length>100)return[];
 const links=Array.from(anchors).filter(a=>containers.owner(a)===card).map(a=>core.parsePostLink(a.href)).filter(Boolean);
 if(!links.length||links.some(p=>p.sourceType!=='GROUP')||new Set(links.map(p=>p.sourceId+'/'+p.postId)).size!==1)return[];
 const nodes=card.querySelectorAll('[dir="auto"]');if(nodes.length>100)return[];
 const candidates=new Set(nodes),checkedParents=new Set();
 // Only combine adjacent paragraphs in one isolated body. Never use the article itself.
 for(const node of nodes){
  const parent=node.parentElement;
  if(!parent?.children||parent===card||checkedParents.has(parent)||parent.children.length<2||parent.children.length>32)continue;
  checkedParents.add(parent);
  if(!Array.from(parent.children).every(child=>child.matches('div[dir="auto"],p[dir="auto"],br')))continue;
  if(Array.from(parent.childNodes).some(child=>child.nodeType===3&&child.textContent.trim()))continue;
  const paragraphs=Array.from(parent.children).filter(child=>child.matches('[dir="auto"]'));
  if(paragraphs.length<2||paragraphs.some(child=>child.closest('[hidden],[aria-hidden="true"]')))continue;
  const parts=paragraphs.map(child=>ownMessageNodeText(child,card));
  if(parts.some(part=>!part)||parts.filter(part=>fields.previewFields({postText:part}).intent==='SELL_PROPERTY').length!==1)continue;
  // A second price or metrage may belong to another property.
  if(parts.filter(part=>/(?:zł|pln)/iu.test(part)).length>1||parts.filter(part=>/\d\s*m\s*[²2]/iu.test(part)).length>1)continue;
  candidates.add(parent);
 }
 const found=[];
 for(const n of candidates){
  if(n.isConnected===false||n.ownerDocument!==doc||containers.owner(n)!==card||n.closest(textForbidden+',header,nav,footer,a,button,[role="button"],[hidden],[aria-hidden="true"]'))continue;
  let ancestor=n,depth=0;
  while(ancestor&&ancestor!==card&&depth++<32&&ancestor.isConnected!==false&&ancestor.ownerDocument===doc)ancestor=ancestor.parentElement;
  if(ancestor!==card)continue;
  if(n.querySelector?.('a,svg,video,iframe,article,[role="article"],'+textForbidden))continue;
  // Inline emoji are decoration, never use image alt text as a listing field.
  if(hasListingMedia(n))continue;
  const controls=Array.from(n.querySelectorAll('button,[role="button"]'));
  if(controls.length>1||controls.some(button=>containers.owner(button)!==card||button.closest(textForbidden)||button.closest('a[href]')||button.hasAttribute?.('href')||!disclosureBinding(button,n,card)))continue;
  const style=w.getComputedStyle(n),r=n.getBoundingClientRect();
  if(style.display==='none'||/hidden|collapse/.test(style.visibility)||Number(style.opacity??1)<=0||r.width<200||r.height<=0)continue;
  const text=ownMessageNodeText(n,card);
  if(text.length<25||text.length>12000)continue;
  const f=fields.previewFields({postText:text});
  const pricedApartment=f.price>=50000&&f.area>=10&&f.area<=500;
  // A unique own sale body may be truncated before its price/metrage.
  // Its bound in-place disclosure is evidence to read more, never a price.
  if(f.intent!=='SELL_PROPERTY'||(!pricedApartment&&controls.length!==1))continue;
  found.push(n);
 }
 const outer=found.filter(n=>!found.some(other=>other!==n&&other.contains?.(n)));
 return outer.length===1?outer:[];
}
function posterAddressFields(f,text){
 if(f.street||f.intent!=='SELL_PROPERTY'||!(f.price>=50000&&f.area>=10))return f;
 const matches=[...text.matchAll(/(?:^|[\s,])Łódź[ ,–-]+([A-ZĄĆĘŁŃÓŚŹŻ][A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż .-]{1,60})\s+(\d{1,4}[A-Za-z]?(?:\/\d{1,4}[A-Za-z]?)?)(?=\s*(?:\n|$))/gu)];
 const streets=[...new Set(matches.map(m=>m[1].trim()+' '+m[2]))];return streets.length===1?{...f,street:streets[0]}:f;
}
function ownMessageNodes(card){
 const nodes=card.querySelectorAll(messageSelector);if(nodes.length>30)return[];
 const marked=Array.from(nodes).filter(n=>containers.owner(n)===card&&!n.closest(textForbidden));
 if(marked.length)return marked;
 // An article's explicit accessibility description is an own-message binding,
 // not permission to scan arbitrary dir=auto nodes or the surrounding feed.
 const raw=card.getAttribute?.('aria-describedby');
 if(typeof raw!=='string'||!raw.trim()){const painted=paintedOwnMessageNodes(card);return painted.length?painted:plainOwnMessageNodes(card);}
 if(raw.length>1100)return[];
 const ids=raw.trim().split(/\s+/u);if(!ids.length||ids.length>10||ids.some(id=>!/[A-Za-z0-9_:.-]/u.test(id)||!/^[A-Za-z0-9_:.-]{1,100}$/u.test(id)))return[];
 const doc=card.ownerDocument;if(!doc?.getElementById)return[];
 return [...new Set(ids.map(id=>doc.getElementById(id)))].filter(n=>n&&n!==card&&n.ownerDocument===doc&&n.isConnected!==false&&card.contains?.(n)===true&&containers.owner(n)===card&&!n.closest(textForbidden+',header,nav,footer,h1,h2,h3,a,button,[role="button"],[hidden],[aria-hidden="true"]'));
}
function ownMessageNodeText(n,card){
 const doc=n.ownerDocument,w=doc?.defaultView;
 // Test harnesses without DOM traversal retain the strict old fallback.
 if(typeof doc?.createTreeWalker!=='function')return n.querySelector?.('[role="article"],article,'+textForbidden)?'':messageText(typeof n.innerText==='string'?n.innerText:n.textContent);
 if(n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false||n.closest('[hidden],[aria-hidden="true"]'))return '';
 const rootStyle=w.getComputedStyle(n);if(rootStyle.display==='none'||/hidden|collapse/.test(rootStyle.visibility)||Number(rootStyle.opacity??1)<=0)return '';
 const walker=doc.createTreeWalker(n,5,{acceptNode(node){
  if(node.nodeType===1){
   if(node.closest(textForbidden)||node.matches('script,style,noscript,button,[role="button"],[role="article"],article')||node.closest('[hidden],[aria-hidden="true"]'))return 2;
   const style=w.getComputedStyle(node);if(style.display==='none'||/hidden|collapse/.test(style.visibility)||Number(style.opacity??1)<=0)return 2;
  }return 1;
 }});
 let node,out='',count=0;while((node=walker.nextNode())&&count++<3000&&out.length<12000){
  if(node.nodeType===3)out+=node.textContent||'';else if(/^(?:BR|DIV|P|LI|SECTION)$/.test(node.tagName))out+='\n';
 }
 return messageText(out.slice(0,12000));
}
function ownMessageText(card){
 const nodes=ownMessageNodes(card);
 const top=nodes.filter(n=>!nodes.some(other=>other!==n&&other.contains?.(n)));
 const texts=new Set(top.map(n=>ownMessageNodeText(n,card).replace(/\s*(?:zobacz więcej|wyświetl więcej|see more)\s*$/iu,'').trim()).filter(Boolean));
 return texts.size===1?[...texts][0].slice(0,12000):'';
}
function ownCardId(card,core,group){
 const nodes=card.querySelectorAll('a[href]');if(nodes.length>100)return null;
 const anchors=Array.from(nodes).filter(a=>containers.owner(a)===card);const links=anchors.map(a=>core.parsePostLink(a.href)).filter(Boolean);
 const ids=new Set(links.map(p=>p.postId));return links.length&&ids.size===1&&links.every(p=>p.sourceType==='GROUP'&&p.sourceId===group)&&anchors.some(a=>exact(a.href,group)===links[0].postId)?links[0].postId:null;
}
function disclosureLabel(raw){return messageText(raw).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu,'').replace(/^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/gu,'').trim().toLocaleLowerCase('pl-PL');}
function disclosureBinding(button,message,card){
 const visible=disclosureLabel(button.innerText||button.textContent||''),aria=disclosureLabel(button.getAttribute?.('aria-label')||'');
 const long=v=>/^(?:zobacz więcej|wyświetl więcej|see more)$/u.test(v),short=v=>/^(?:więcej|more|rozwiń)$/u.test(v);
 if(visible&&!long(visible)&&!short(visible)||aria&&!long(aria)&&!short(aria))return false;
 if(![visible,aria].some(v=>long(v)||short(v)))return false;
 const inside=message.contains(button),target=button.getAttribute?.('aria-controls'),messageId=message.getAttribute?.('id')||message.id;
 const linked=typeof target==='string'&&/^[A-Za-z0-9_:.-]{1,100}$/.test(target)&&target===messageId&&message.ownerDocument?.getElementById?.(target)===message&&card.contains(button)&&!button.contains(message);
 if(!inside&&!linked)return false;
 const declared=button.getAttribute?.('aria-expanded')==='false';
 if(!inside&&!declared)return false;
 const truncated=/(?:\.{3}|…)\s*(?:(?:więcej|more|rozwiń)\s*)?$/iu.test(messageText(message.innerText||message.textContent||''));
 return long(visible)||long(aria)||declared||inside&&truncated;
}
// Only an explicitly consented in-place message disclosure; never follow links.
async function expandOwnMessage(w,core,group,allowed,state,stats,active,safe){
 if(state.size>=20)return 'NONE';const nodes=containers.list(w.document);if(nodes.length>100)return 'NONE';
 for(const card of Array.from(nodes)){
  if(containers.owner(card.parentElement)||card.ownerDocument!==w.document||card.isConnected===false||card.closest(textForbidden))continue;
  const id=ownCardId(card,core,group);if(!id||!allowed.has(id)||state.has(id))continue;
  stats.textCardsBound=Math.min(10000,stats.textCardsBound+1);
  const candidates=[],messages=ownMessageNodes(card);
  stats.textMessageNodes=Math.min(10000,stats.textMessageNodes+messages.length);
  const linkedControls=card.querySelectorAll('[aria-controls]');
  for(const message of messages){
   const buttons=message.querySelectorAll('button,[role="button"]');if(buttons.length>30||linkedControls.length>30)continue;
   const controls=[...new Set([...Array.from(buttons),...Array.from(linkedControls).filter(n=>n.matches?.('button,[role="button"]')===true)])];
   stats.textControlNodes=Math.min(10000,stats.textControlNodes+controls.length);
   for(const button of controls)if(disclosureBinding(button,message,card)){stats.textRecognized=Math.min(10000,stats.textRecognized+1);candidates.push({button,message});}
  }
  const unique=[...new Map(candidates.map(x=>[x.button,x])).values()];if(!unique.length)continue;
  const reject=()=>{stats.textExpandRejected=Math.min(10000,stats.textExpandRejected+1);};
  if(unique.length!==1){reject();continue;}const {button,message}=unique[0];
  const valid=()=>{
   if(typeof button.click!=='function'||!safe()||w.document.hidden===true||w.document.visibilityState!=='visible'||w.document.hasFocus?.()!==true||button.isConnected===false||button.ownerDocument!==w.document||button.disabled||String(button.getAttribute?.('aria-disabled')||'').toLowerCase()==='true'||button.closest('a[href]')||button.hasAttribute?.('href')||button.closest(textForbidden)||containers.owner(button)!==card||!disclosureBinding(button,message,card)||!ownMessageNodes(card).includes(message)||ownCardId(card,core,group)!==id)return false;
   if(!disclosureBinding(button,message,card))return false;
   const style=w.getComputedStyle(button),r=button.getBoundingClientRect(),vp=w.visualViewport,left=vp?.offsetLeft||0,top=vp?.offsetTop||0,width=vp?.width||w.innerWidth,height=Math.min(w.innerHeight,vp?.height||w.innerHeight);
   if(style.display==='none'||/hidden|collapse/.test(style.visibility)||Number(style.opacity??1)<=0||r.width<=0||r.height<=0||r.left<left||r.top<top||r.right>left+width||r.bottom>top+height)return false;
   const hit=w.document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return hit===button||button.contains(hit);
  };
  if(!valid()){reject();continue;}if(!await active())return 'CONTEXT';if(!valid()){reject();continue;}
  state.add(id);stats.textExpandAttempts++;const before=ownMessageText(card);button.click();
  if(!safe())return 'CONTEXT';return {id,card,before};
 }
 return 'NONE';
}
// CSS pixels; independent of whether a native wheel fallback was needed.
function viewportMetrics(w){
 const metric=v=>Number.isFinite(v)?Math.max(0,Math.min(10000,Math.round(v))):0,vp=w.visualViewport;
 return {viewportWidth:metric(w.innerWidth),viewportHeight:metric(w.innerHeight),visualWidth:metric(vp?.width??w.innerWidth),visualViewportHeight:metric(Math.min(w.innerHeight,vp?.height??w.innerHeight)),visualOffsetX:metric(vp?.offsetLeft??0),visualOffsetY:metric(vp?.offsetTop??0),visualScale100:metric((vp?.scale??1)*100)};
}
// Preserve viewport overlap, including a small surface after an IME/zoom change.
function scrollDistance(height,visibleHeight=height){const h=Number.isFinite(height)&&height>0?height:1,v=Number.isFinite(visibleHeight)&&visibleHeight>0?visibleHeight:h;return Math.max(1,Math.min(900,Math.round(Math.min(h,v)*.85)));}
function readDOM(w,model,core,group){
 return containers.snapshot(()=>readCurrentDOM(w,model,core,group));
}
function readCurrentDOM(w,model,core,group){
 Object.assign(model.stats,viewportMetrics(w));
 model.hydration(hydrationScripts(w.document,group));
 const cards=Array.from(containers.list(w.document)).filter(c=>!containers.owner(c.parentElement)).slice(0,100);
 model.stats.articles=Math.max(model.stats.articles,cards.length);
 model.stats.mobile=Math.max(model.stats.mobile,Math.min(10000,w.document.querySelectorAll('[data-mcomponent]').length));
 for(const card of cards){const links=Array.from(card.querySelectorAll('a[href]')).filter(a=>containers.owner(a)===card).slice(0,100).map(a=>core.parsePostLink(a.href)).filter(Boolean);
  const own=links.filter(l=>l.sourceType==='GROUP'&&l.sourceId===group),ids=[...new Set(own.map(l=>l.postId))];
  if(ids.length!==1||links.some(l=>l.sourceType!=='GROUP'||l.sourceId!==group)){if(ids.length)model.stats.ambiguous++;continue;}
  const text=ownMessageText(card);
  model.add({postId:ids[0],permalink:own[0].permalink,text,media:domPhotos(card,ids[0],group,core)},'DOM');
 }
}
async function run(w,m,core,fields,safe,send,setAbort,notify=()=>{},documentId=null){
 const empty=reason=>({status:'STOP',reason,rows:[],stats:zero()});
 if(m.consent!==true||!safe(m))return empty('CONTEXT');
 const baseline=m.baselineScroll===true;
 const automatic=m.includePostText===true,scrollMs=automatic?90000:30000;
 const fast=m.fastScroll===true&&m.gestureScroll!==true,maxSteps=automatic?(fast?120:90):(fast?60:30),cadence=fast?(automatic?750:500):1000;
 if((m.gestureScroll===true&&!baseline)||baseline&&(m.photosConsent===true||m.viewportConsent===true))return empty('CONTEXT');
 const selectTail=baseline?baselineTailTarget:tailTarget;
 const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
 const origin=w.performance.timeOrigin;
 const fresh=m.previousDocumentId!==undefined||m.previousTimeOrigin!==undefined?
  uuid.test(m.previousDocumentId||'')&&uuid.test(documentId||'')&&documentId!==m.previousDocumentId&&Number.isFinite(m.previousTimeOrigin)&&m.previousTimeOrigin>0&&Number.isFinite(origin)&&origin>=m.previousTimeOrigin:
  Number.isSafeInteger(m.documentAfter)&&Number.isFinite(origin)&&origin>m.documentAfter;
 if(!fresh)return {status:'WAIT_FRESH',reason:'FRESHNESS',rows:[],stats:zero()};
 const model=createModel(core,fields,m.groupId,m.includePostText===true);let invalid=false,dispose=null,noticeDispose=null,gestureWatch=null;const end=w.performance.now()+Math.min(automatic?120000:60000,Math.max(0,Number(m.remainingMs)||0));
 let wake;const cancelled=new Promise(r=>{wake=r;});
 const abort=()=>{if(invalid)return;invalid=true;model.clear();wake();notify({type:'desktopPreviewStop',nonce:m.nonce});void send({type:'stopDesktop',nonce:m.nonce}).catch(()=>{});};
 const pause=ms=>Promise.race([new Promise(r=>w.setTimeout(r,ms)),cancelled]);setAbort(abort);
 try{
  const info=await send({type:'desktopContext',nonce:m.nonce});if(!info?.active||info.nonce!==m.nonce||!safe(m))return empty('CONTEXT');
  dispose=w.FlipVisiblePosts.watch(w,m,abort);
  const ack=await send({type:'confirmDesktop',nonce:m.nonce,safe:true});if(!ack?.confirmed||invalid||!safe(m))return empty('CONTEXT');
  const active=async()=>{if(invalid||!safe(m)||w.FlipDesktopNotice?.inspect(w).blocked||w.performance.now()>=end)return false;const c=await send({type:'desktopContext',nonce:m.nonce});return !invalid&&safe(m)&&c?.active===true&&c.nonce===m.nonce;};
  if(!w.FlipDesktopNotice)return empty('ERROR');
  const notice=await w.FlipDesktopNotice.dismiss(w,{extendedStartup:automatic,waitForOverlay:automatic&&w.location?.hostname==='www.facebook.com',safe:()=>!invalid&&safe(m),pause,deadline:end-1500,onKnown:()=>notify({type:'desktopGestureHint',nonce:m.nonce,stage:'NOTICE'})});
  model.stats.noticeDetected=notice.detected;model.stats.noticeClosed=notice.closed;
  for(const [from,to] of [['reason','noticeReason'],['modals','noticeModals'],['visible','noticeVisible'],['source','noticeNameSource']])model.stats[to]=notice[from]||0;
  if(invalid||!safe(m)||notice.status==='CONTEXT')return empty('CONTEXT');
  if(notice.status==='BLOCKED')return {status:'STOP',reason:'NOTICE_BLOCKED',rows:[],stats:{...zero(),verified:1,desktop:Number(w.innerWidth>=900),noticeDetected:notice.detected,noticeReason:notice.reason||1,noticeModals:notice.modals||0,noticeVisible:notice.visible||0,noticeNameSource:notice.source||0}};
  noticeDispose=w.FlipDesktopNotice.watch?.(w,abort);if(invalid)return empty('CONTEXT');
  let gestureTarget=null;
  model.stats.gestureRequested=Number(m.gestureScroll===true);
  if(m.gestureScroll===true){
   if(!w.FlipDesktopGesture)return empty('ERROR');
   const began=w.performance.now();gestureWatch=w.FlipDesktopGesture.start(w,Math.min(15000,Math.max(0,end-began-1500)));
   notify({type:'desktopGestureHint',nonce:m.nonce,stage:'WAITING'});
   const picked=await Promise.race([gestureWatch.promise,cancelled]);
   if(invalid||!safe(m))return empty('CONTEXT');
   gestureTarget=picked?.target||null;if(gestureTarget)notify({type:'desktopGestureHint',nonce:m.nonce,stage:'ANCHORED'});model.stats.gestureWaitMs=Math.min(15000,Math.max(0,Math.floor(w.performance.now()-began)));
   for(const [from,to] of [['touches','gestureTouches'],['anchored','gestureAnchored'],['rejected','gestureRejected']])model.stats[to]=picked?.stats?.[from]||0;
  }
  // Reserve time for final extraction and native delivery within the original deadline.
  const finalReserve=automatic?5000:1500;
  const scrollStart=w.performance.now(),scrollEnd=m.gestureScroll===true&&!gestureTarget?scrollStart:Math.min(scrollStart+scrollMs,end-finalReserve);
  let noTargetStreak=0,lastTailAt=-Infinity,nativeFailures=0,lastMoved=null;const photoSlots=new Map(),viewport=baseline?null:w.FlipDesktopViewport;let mediaBindings=[];const snapshots=new Map(),textExpansions=new Set(),captionRetries=new Set();
  model.stats.viewportModule=Number(!!viewport);
  model.stats.viewportGranted=Number(m.viewportConsent===true||m.photosConsent===true);
  if(viewport&&model.stats.viewportGranted){
   for(let attempt=0;attempt<3&&w.performance.now()<scrollEnd-(automatic?8000:0);attempt++){
    if(!await active())return empty('CONTEXT');
    const probe=await notify({type:'desktopViewportRequest',nonce:m.nonce,action:'probe'});
    if(invalid||!safe(m))return empty('CONTEXT');
    model.stats.viewportReady=Number(probe?.accepted===true&&probe.count===0);
    model.stats.viewportProbeCode=model.stats.viewportReady?0:probe?Math.min(3,Math.max(1,probe.count||1)):4;
    if(model.stats.viewportReady)break;
    await pause(200);
   }
  }
  model.stats.textExpandArmed=Number(m.messageConsent===true);
  model.stats.scrollFast=Number(fast);model.stats.scrollCadenceMs=cadence;
  let occlusionRetries=0;
  for(let step=0;step<=maxSteps;step++){
   if(!await active())return empty('CONTEXT');
   model.stats.pageFocused=Math.max(model.stats.pageFocused,Number(w.document.hasFocus?.()===true));
   model.stats.pageVisible=Math.max(model.stats.pageVisible,Number(w.document.visibilityState==='visible'&&w.document.hidden!==true));
   readDOM(w,model,core,m.groupId);
   if(m.messageConsent===true&&w.performance.now()<scrollEnd-250){
    const expanded=await expandOwnMessage(w,core,m.groupId,new Set(model.rows().map(r=>r.postId)),textExpansions,model.stats,active,()=>!invalid&&safe(m));
    if(expanded==='CONTEXT')return empty('CONTEXT');
    if(expanded&&typeof expanded==='object'){
     // React may populate the expanded message after the first frame.
     // Wait within the original source deadline before scrolling it away.
     for(let attempt=0;attempt<6&&w.performance.now()<scrollEnd;attempt++){
      await pause(Math.min(150,Math.max(0,scrollEnd-w.performance.now())));if(!await active())return empty('CONTEXT');
      const cards=containers.list(w.document);if(cards.length>100)return empty('CONTEXT');
      const current=Array.from(cards).filter(c=>c.ownerDocument===w.document&&c.isConnected!==false&&!containers.owner(c.parentElement)&&!c.closest(textForbidden)&&ownCardId(c,core,m.groupId)===expanded.id);
      if(current.length!==1)return empty('CONTEXT');
      readDOM(w,model,core,m.groupId);
      if(ownMessageText(current[0]).length>expanded.before.length){model.stats.textExpanded++;break;}
     }
    }
   }
   model.stats.viewportHeight=Math.min(10000,Math.round(w.innerHeight));model.stats.visualViewportHeight=Math.min(10000,Math.round(w.visualViewport?.height||w.innerHeight));
   model.stats.rootRemaining=Math.max(0,Math.min(10000,Math.round((w.document.scrollingElement?.scrollHeight||0)-(w.document.scrollingElement?.clientHeight||0)-(w.scrollY||0))));
   const focus={advance:Infinity};
   if(viewport&&m.photosConsent===true){
    // Private extension snapshot, never sent to Android or persisted. Does not finish transport.
    const snapshot=await send({type:'desktopSnapshot',nonce:m.nonce});
    if(invalid||!safe(m))return empty('CONTEXT');
    mediaBindings=snapshot?.status==='OK'&&Array.isArray(snapshot.media)?snapshot.media:[];model.stats.mediaBindingPosts=Math.max(model.stats.mediaBindingPosts,mediaBindings.filter(b=>b.ids?.length||b.urls?.length).length);
    for(const row of snapshot?.status==='OK'?snapshot.rows||[]:[])mergeSnapshot(model,snapshots,row);

    // A cold or still-changing first frame must not be lost by scrolling away.
    // One bounded retry, still inside the original capture/time budgets.
    for(let attempt=0;attempt<2&&model.stats.photoPreviewFrames<(automatic?50:20)&&w.performance.now()<scrollEnd-(automatic?8500:5000);attempt++){
     const unready=model.stats.photoUnready+model.stats.photoCssUnready;
     const occluded=model.stats.photoOccluded;
     const shot=containers.snapshot(()=>viewport.photos(w,core,m.groupId,photoNodes,photoSlots,new Set(model.rows().map(r=>r.postId)),mediaBindings,model.stats,{imageURL,photoLinkId,photoAnchorHref,opaquePhotoLink,marketplacePhotoLink},new Set(model.rows().filter(r=>!r.usable||r.price===null||r.area===null).map(r=>r.postId)),false,automatic,automatic&&!m.gestureScroll?focus:null));
     if(!shot){
      if(attempt===0&&automatic&&(model.stats.photoUnready+model.stats.photoCssUnready>unready||
         (model.stats.photoOccluded>occluded&&focus.advance===Infinity&&occlusionRetries<4))){
       if(model.stats.photoOccluded>occluded)occlusionRetries++;
       await pause(Math.min(350,Math.max(0,scrollEnd-w.performance.now())));
       if(invalid||!safe(m))return empty('CONTEXT');
       readDOM(w,model,core,m.groupId);
       const update=await send({type:'desktopSnapshot',nonce:m.nonce});
       if(invalid||!safe(m))return empty('CONTEXT');
       mediaBindings=update?.status==='OK'&&Array.isArray(update.media)?update.media:[];
       for(const row of update?.status==='OK'?update.rows||[]:[])mergeSnapshot(model,snapshots,row);
       continue;
      }
      break;
     }
     model.stats.photoPreviewFrames++;const ack=await notify({type:'desktopViewportRequest',nonce:m.nonce,action:'photos',width:shot.width,height:shot.height,tiles:shot.tiles});
     if(invalid||!safe(m))return empty('CONTEXT');
     if(ack?.accepted===true&&ack.count===shot.tiles.length){model.stats.viewportReady=1;model.stats.viewportProbeCode=0;
      const latest=shot.network?await send({type:'desktopSnapshot',nonce:m.nonce}):null;
      const valid=shot.network?latest?.status==='OK'&&shot.valid(latest.media):shot.valid();
      const commit=await notify({type:'desktopViewportRequest',nonce:m.nonce,action:valid&&safe(m)?'commit':'drop',frameId:ack.requestId});
      if(invalid||!safe(m))return empty('CONTEXT');
      if(commit?.accepted===true&&commit.count===shot.tiles.length){for(const key of shot.keys)key.done=true;model.stats.photoPreviews+=commit.count;
       // A photo can paint before the matching post body. Re-read while the card is still mounted.
       if(automatic&&m.messageConsent===true&&captionRetries.size<8&&w.performance.now()<scrollEnd-600){
        const ids=new Set(shot.tiles.map(tile=>tile.postId));
        const pending=model.rows().filter(r=>ids.has(r.postId)&&r.qualification==='NO_TEXT'&&!captionRetries.has(r.postId));
        if(pending.length){
         for(const row of pending)captionRetries.add(row.postId);
         await pause(450);
         if(!await active())return empty('CONTEXT');
         readDOM(w,model,core,m.groupId);
        }
       }
       if(attempt===0)continue;break;}
     }
     if(attempt===0){await pause(Math.min(150,Math.max(0,scrollEnd-w.performance.now())));if(invalid||!safe(m))return empty('CONTEXT');}
    }
   }
   if(step===maxSteps||w.performance.now()>=scrollEnd)break;
   let recovered=false,container;
   if(m.gestureScroll===true){
    if(!gestureWatch.valid(gestureTarget))return empty('CONTEXT');
    const root=gestureTarget===w.document.scrollingElement,pos=root?Math.max(w.scrollY||0,gestureTarget.scrollTop||0):gestureTarget.scrollTop||0;
    if(gestureTarget.scrollHeight-gestureTarget.clientHeight-pos<=2){model.stats.scrollAtEnd=Math.max(1,model.stats.scrollAtEnd);model.stats.scrollNoTarget++;await pause(Math.min(1000,Math.max(0,scrollEnd-w.performance.now())));continue;}
    container=gestureTarget;model.stats[root?'scrollRoot':'scrollInner']=1;
   }else container=scrollContainer(w,model.stats);
   // Retry a not-yet-scrollable feed within the same bounded window.
   if(!container){
    noTargetStreak++;
    const tail=noTargetStreak>=2&&model.stats.scrollTailAttempts<2&&w.performance.now()-lastTailAt>=5000?selectTail(w,core,m.groupId):null;
    if(tail){
     if(!await active()||selectTail(w,core,m.groupId)!==tail)return empty('CONTEXT');
     if(w.performance.now()>=scrollEnd)break;
     const moved=scrollTrace(w,tail);lastTailAt=w.performance.now();
     tail.scrollIntoView({block:'end',inline:'nearest',behavior:'instant'});
     model.stats.scrollTailAttempts++;model.stats.scrollSteps++;
     await pause(Math.min(1000,Math.max(0,scrollEnd-w.performance.now())));
     if(invalid||!safe(m))return empty('CONTEXT');
     if(moved()){model.stats.scrollMoves++;model.stats.scrollTailMoves++;}else model.stats.scrollStalls++;
     continue;
    }
    container=!baseline&&noTargetStreak>=2?recoveryContainer(w,core,m.groupId):null;
    if(!container){
     let point=viewport&&m.viewportConsent===true&&noTargetStreak>=2&&nativeFailures<3&&w.performance.now()<scrollEnd-(automatic?8000:0)?viewport.point(w,core,m.groupId,lastMoved,model.stats):null;
     if(!point&&viewport&&m.viewportConsent===true&&noTargetStreak>=2&&nativeFailures<3)model.stats.pointMisses++;
     if(point){
      if(!await active())return empty('CONTEXT');point=viewport.point(w,core,m.groupId,lastMoved,model.stats);if(!point){model.stats.scrollNoTarget++;await pause(Math.min(1000,Math.max(0,scrollEnd-w.performance.now())));continue;}if(w.performance.now()>=scrollEnd)break;
      model.stats.nativeRequests++;const moved=viewport.trace(w),ack=await notify({type:'desktopViewportRequest',nonce:m.nonce,action:'scroll',...point});
      if(invalid||!safe(m))return empty('CONTEXT');
      if(ack?.accepted===true){model.stats.viewportReady=1;model.stats.viewportProbeCode=0;model.stats.scrollSteps++;model.stats.scrollNativeSteps++;await pause(Math.min(1000,Math.max(0,scrollEnd-w.performance.now())));
       if(invalid||!safe(m))return empty('CONTEXT');
       if(moved()){model.stats.scrollMoves++;model.stats.scrollNativeMoves++;nativeFailures=0;}else{model.stats.scrollStalls++;nativeFailures++;}continue;
      }if(ack)model.stats.nativeRejected++;else model.stats.nativeTimeout++;nativeFailures++;
     }
     model.stats.scrollNoTarget++;await pause(Math.min(1000,Math.max(0,scrollEnd-w.performance.now())));continue;
    }
    if(!await active()||recoveryContainer(w,core,m.groupId)!==container)return empty('CONTEXT');
    if(w.performance.now()>=scrollEnd)break;
    recovered=true;model.stats[container===w.document.scrollingElement?'scrollRoot':'scrollInner']=1;
   }
   if(!recovered)noTargetStreak=0;
   const root=container===w.document.scrollingElement;
   const readPosition=()=>root&&m.gestureScroll===true?Math.max(w.scrollY||0,container.scrollTop||0):root?w.scrollY:container.scrollTop;
   const before=readPosition();
   const top=Math.min(focus.advance,scrollDistance(root?w.innerHeight:container.clientHeight,Math.min(w.innerHeight,w.visualViewport?.height||w.innerHeight)));
   if(root)w.scrollBy({left:0,top,behavior:'instant'});else container.scrollBy({left:0,top,behavior:'instant'});
   model.stats.scrollSteps++;if(m.gestureScroll===true)model.stats.gestureScrollSteps++;
   await pause(Math.min(cadence,Math.max(0,scrollEnd-w.performance.now()))); // measure actual movement before the next bounded attempt
   if(readPosition()>before){model.stats.scrollMoves++;if(m.gestureScroll===true)model.stats.gestureScrollMoves++;lastMoved=container;}else model.stats.scrollStalls++;
  }
  model.stats.scrollElapsedMs=Math.min(scrollMs,Math.max(0,Math.floor(w.performance.now()-scrollStart)));
  await pause(700);if(!await active())return empty('CONTEXT');readDOM(w,model,core,m.groupId);
  const result=await send({type:'readDesktop',nonce:m.nonce});if(invalid||!safe(m)||result?.status!=='OK')return empty('CONTEXT');
  for(const row of result.rows||[])mergeSnapshot(model,snapshots,row);
  for(const k of ['network','requests','bytes','verified','desktop','filtered','completed','streamErrors','decodeErrors','oversize','limitSkipped','textFullRecords'])model.stats[k]=result.stats?.[k]||0;
  model.stats.desktop=w.innerWidth>=900?1:0;
  const finalRows=model.rows();
  for(const [stat,field] of [['dataPrice','price'],['dataArea','area'],['dataRooms','rooms']])model.stats[stat]=finalRows.filter(r=>r[field]!==null).length;
  model.stats.dataLocation=finalRows.filter(r=>[r.district,r.neighborhood,r.street].some(v=>v!==null)).length;
  model.stats.dataNoText=finalRows.filter(r=>r.qualification==='NO_TEXT').length;
  for(const k of statKeys)model.stats[k]=Math.max(0,Math.min(k==='bytes'?4194304:k==='scrollElapsedMs'?scrollMs:k==='gestureWaitMs'?15000:10000,Math.floor(model.stats[k])));
  return {status:'OK',reason:'DONE',rows:model.rows(),stats:{...model.stats},...(m.includePostText===true?{postTexts:model.postTexts()}:{} )};
 }catch{return empty('ERROR');}
 finally{noticeDispose?.();gestureWatch?.stop();setAbort(null);if(dispose)dispose();model.clear();void send({type:'stopDesktop',nonce:m.nonce}).catch(()=>{});}
}
const api={plainTextPreviewNodes,hydrationScripts,ownMessageNodeText,messageSelector,textForbidden,posterSaleFields,negotiableSaleFields,textPosterNodes,disclosureBinding,disclosureLabel,expandOwnMessage,ownCardId,messageText,networkMedia,imageURL,photoAnchorHref,photoLinkId,cssPhotoSource,cssPhotoLoaded,opaquePhotoLink,marketplacePhotoLink,photoSvgRoot,photoNodes,domPhotos,recoveryContainer,baselineTailTarget,tailTarget,scrollTrace,scrollContainer,ownMessageText,groupURL,exact,explicitIds,createModel,mergeSnapshot,viewportMetrics,scrollDistance,readDOM,run,statKeys,zero};if(typeof module!=='undefined')module.exports=api;root.FlipDesktopPreview=api;
})(globalThis);
