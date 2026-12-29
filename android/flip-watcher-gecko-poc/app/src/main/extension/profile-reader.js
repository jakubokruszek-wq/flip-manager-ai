/* Paired PROFILE sources only. Bounded DOM and opt-in pass-through response records; no initiated requests, storage or page bridge. */
(function(root){'use strict';
const hosts=new Set(['facebook.com','www.facebook.com','m.facebook.com']);
const postId=v=>typeof v==='string'&&/^(?:\d{5,30}|pfbid[A-Za-z0-9]{10,180})$/.test(v);
const sourceId=v=>typeof v==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(v);
const forbidden='[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="comment"],[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote,form,input,textarea,video,[contenteditable="true"]';
const article='[role="article"],article',unit='[data-pagelet^="FeedUnit_"],[data-pagelet^="TimelineFeedUnit_"],[data-pagelet^="ProfileTimelineFeedUnit_"],[data-testid="post_container"]';
function url(raw,fixture=false){try{const u=new URL(raw);return !u.username&&!u.password&&!u.hash&&(!u.port&&u.protocol==='https:'&&hosts.has(u.hostname)||fixture&&u.protocol==='http:'&&u.hostname==='127.0.0.1')?u:null;}catch{return null;}}
function profilePath(u,id){return u.pathname.replace(/\/$/,'')==='/'+id||u.pathname==='/profile.php'&&u.searchParams.get('id')===id||u.pathname.split('/').filter(Boolean).length===3&&u.pathname.split('/')[1]==='people'&&u.pathname.replace(/\/$/,'').split('/')[3]===id;}
function candidateURL(raw,id,fixture=false){
 if(!/^\d{5,30}$/.test(id))return false;
 const u=url(raw,fixture);if(!u)return false;
 if(profilePath(u,id))return true;
 const alias=u.pathname.match(/^\/([A-Za-z0-9_.-]{1,100})\/?$/)?.[1];
 return !!alias&&!/^\d+$/.test(alias)&&!u.search&&!new Set(['api','groups','login','checkpoint','captcha','recover','home','home.php','watch','marketplace','search','settings','notifications','friends','profile.php','story.php','permalink.php','share']).has(alias);
}
function identity(w,id,fixture=false,diagnostics={},bound=null,cache=null){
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
   const postProof=bound?.postBound===true&&bound.id===id&&bound.href===current.href?bound:postIdentity(w,id,current,vanity(current),diagnostics,cache);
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
 const diagnostics={},cache=new WeakMap(),href=w.location.href,origin=w.performance.timeOrigin,start=w.performance.now();let warmups=0;let proof=identity(w,id,fixture,diagnostics,null,cache);
 const blocked=()=>{
  const select=selector=>typeof w.document.querySelectorAll==='function'?Array.from(w.document.querySelectorAll(selector)).slice(0,100):[];
  const visible=n=>{const r=n.getBoundingClientRect?.();return r&&r.width>0&&r.height>0;};
  diagnostics.profileIdDialogs=select('[role="dialog"],[role="alertdialog"]').filter(visible).length;
  diagnostics.profileIdPasswords=select('input[type="password"]').filter(visible).length;
  diagnostics.profileIdLoginForms=select('form[action]').filter(n=>/\/(?:login|checkpoint)(?:[/.?]|$)/i.test(n.getAttribute('action')||'')&&visible(n)&&n.querySelector?.('input[name="email"],input[name="pass"],input[type="password"]')).length;
  if(diagnostics.profileIdPasswords||diagnostics.profileIdLoginForms){diagnostics.profileIdReason=9;proof=null;return true;}
  if(diagnostics.profileIdDialogs){diagnostics.profileIdReason=10;proof=null;return true;}
  return false;
 };
 // Let transient profile dialogs disappear on their own. Never interact with them.
 if(!fixture&&blocked()&&diagnostics.profileIdReason===10){
  for(let i=0;i<10;i++){
   await new Promise(resolve=>w.setTimeout(resolve,200));
   if(w.location.href!==href||w.performance.timeOrigin!==origin){diagnostics.profileIdReason=8;return {proof:null,diagnostics};}
   if(!blocked()){proof=identity(w,id,fixture,diagnostics,null,cache);break;}
   if(diagnostics.profileIdReason===9)break;
  }
 }
 for(let attempt=0;!blocked()&&!proof&&attempt<25&&w.performance.now()-start<5000&&[4,6].includes(diagnostics.profileIdReason);attempt++){
  await new Promise(resolve=>w.setTimeout(resolve,200));
  if(w.location.href!==href||w.performance.timeOrigin!==origin){diagnostics.profileIdReason=8;break;}
  // A cover/header can prevent lazy profile feed creation. Only nudge this
  // unchanged candidate document; no business rows or pixels are granted yet.
  if([2,7].includes(attempt)&&warmups<2&&diagnostics.profileIdReason===4&&diagnostics.profileIdCards===0&&!blocked()&&typeof w.scrollBy==='function'){
   const step=Math.max(0,Math.min(900,(Number(w.innerHeight)||0)*.5));
   if(step>0){w.scrollBy({left:0,top:step,behavior:'instant'});warmups++;}
   if(w.location.href!==href||w.performance.timeOrigin!==origin){diagnostics.profileIdReason=8;break;}
  }
  proof=identity(w,id,fixture,diagnostics,null,cache);
 }
 diagnostics.profileIdWarmupSteps=warmups;diagnostics.profileIdWaitMs=Math.max(0,Math.min(5000,Math.round(w.performance.now()-start)));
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
 const units=Array.from(w.document.querySelectorAll(unit)).slice(0,100),articles=Array.from(w.document.querySelectorAll(article)).slice(0,100);
 return [...units.filter(n=>!n.parentElement?.closest(unit)),...articles.filter(n=>!n.parentElement?.closest(article+','+unit))].filter(n=>n.isConnected!==false&&!n.closest(forbidden));
}
// Metadata can identify a numeric owner while timeline links use its vanity.
// Reuse only the same exact root-author proof already required for structured
// text; a display name, arbitrary profile link or foreign record grants nothing.
function profileAliases(record,owner){
 if(record?.__profileAuthorBound!==true||record.identityConfidence!=='EXACT'||record.sourceType!=='PROFILE'||record.sourceId!==owner||!postId(record.postId)||record.permalink!==`https://www.facebook.com/${owner}/posts/${record.postId}/`||!structuredText(record))return [];
 return Array.isArray(record.__profileAliases)?record.__profileAliases.slice(0,8).filter(name=>sourceId(name)&&actorAlias('https://www.facebook.com/'+name+'/',owner)===name):[];
}
function bindProfileAliases(proof,records){
 for(const record of records)for(const alias of profileAliases(record,proof.id))if(proof.aliases.size<8)proof.aliases.add(alias);
}
function cards(w,proof){return rootCards(w).map(card=>({card,id:onePost(card,proof)})).filter(p=>p.id);}
const identityCounterKeys=['profileIdCards','profileIdLinks','profileIdAuthorProofs','profileIdScripts','profileIdJsonParsed','profileIdStructuredPosts','profileIdConflicts','profileIdOversize','profileIdDomAuthors','profileIdDialogs','profileIdPasswords','profileIdLoginForms','profileIdWarmupSteps'];
const digits=v=>{if(Number.isSafeInteger(v)&&v>0)v=String(v);return typeof v==='string'&&/^\d{5,30}$/.test(v)?v:null;};
const unsafeStoryKey=/(?:shared|quoted|crosspost|reshare|original_story|attached_story|comment|feedback|attachment|media|caption|avatar|viewer|recipient|sponsor)/i;
const isShared=n=>Object.entries(n).some(([key,value])=>
 /^(?:is_share|is_shared|is_reshare|is_crosspost|is_quoted)$/.test(key)&&(value===true||value===1)||
 /^(?:shared_story|quoted_story|crosspost_story|reshared_story|original_story|attached_story|shared_post|quoted_post|crosspost|reshare|quoted|shared)$/.test(key)&&value!==null&&typeof value==='object');
function postLink(raw){
 const u=url(raw);if(!u||u.searchParams.has('comment_id')||u.searchParams.has('reply_comment_id'))return null;
 const m=/^\/([A-Za-z0-9_.-]{1,100})\/posts\/([^/]+)\/?$/.exec(u.pathname);
 if(m&&postId(m[2]))return {owner:m[1],post:m[2]};
 const people=/^\/people\/[^/]+\/(\d{5,30})\/posts\/([^/]+)\/?$/.exec(u.pathname);if(people&&postId(people[2]))return {owner:people[1],post:people[2]};
 if(['/story.php','/permalink.php'].includes(u.pathname)&&digits(u.searchParams.get('id'))&&postId(u.searchParams.get('story_fbid')))return {owner:u.searchParams.get('id'),post:u.searchParams.get('story_fbid')};
 return null;
}
function actorAlias(raw,id){
 const u=url(raw);if(!u)return null;
 if(profilePath(u,id))return id;
 const name=u.pathname.match(/^\/([A-Za-z0-9_.-]{1,100})\/?$/)?.[1];
 return name&&!digits(name)&&!new Set(['login','checkpoint','groups','marketplace','watch','search','profile.php','home.php','people','share']).has(name)?name:null;
}
// Comet separates the root author's context_layout.story from content.story.
// Read only that root's sections; never recurse into another Story or quoted data.
function storyParts(n){
 const numeric=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(n[k])).filter(Boolean);
 if(/^(Story|Post)$/.test(n.__typename||'')&&digits(n.id))numeric.push(digits(n.id));
 if(new Set(numeric).size>1||isShared(n))return null;
 const rootId=numeric[0]||null,actors=[],links=[],texts=[];let visited=0;
 function parts(v,depth,path){
  if(!v||typeof v!=='object'||depth>10||++visited>1000)return;
  if(Array.isArray(v)){for(const child of v.slice(0,30))parts(child,depth+1,path);return;}
  if(isShared(v))return;
  if(v!==n){
   const ids=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(v[k])).filter(Boolean);
   if(/^(Story|Post)$/.test(v.__typename||'')&&digits(v.id))ids.push(digits(v.id));
   if(ids.some(id=>id!==rootId))return;
   if(/^(Story|Post)$/.test(v.__typename||'')&&!ids.length&&!/^(?:comet_sections\.)?(?:content|context_layout|title|header)\.story$/.test(path))return;
  }
  for(const key of ['author','actor'])if(v[key]&&typeof v[key]==='object')actors.push(v[key]);
  if(Array.isArray(v.actors)){if(v.actors.length!==1)actors.push({id:'MULTIPLE'});else actors.push(v.actors[0]);}
  for(const key of ['url','permalink','permalink_url','story_permalink'])if(typeof v[key]==='string'&&postLink(v[key]))links.push(v[key]);
  // Root message or the root's content section; author labels are not messages.
  if(v===n||/(?:^|\.)content(?:\.|$)/.test(path))for(const key of ['message','text','body']){
   const value=v[key],text=typeof value==='string'?value:typeof value?.text==='string'?value.text:null;
   if(text?.trim()&&text.length<=20000)texts.push(text.trim());
  }
  for(const [key,child]of Object.entries(v).slice(0,100)){
   if((key!=='commentable_feed_story'&&unsafeStoryKey.test(key))||/^(?:actors?|author|owner|profile|message|text|body)$/.test(key))continue;
   // Only the layout/content branches belonging to this Story are eligible.
   if(v===n&&!['comet_sections','story','content','context_layout','title','header'].includes(key))continue;
   parts(child,depth+1,path?path+'.'+key:key);
  }
 }
 parts(n,0,'');
 const posts=links.map(postLink);
 if(!actors.length||!posts.length||!posts.every(p=>p.post===posts[0].post)||rootId&&digits(posts[0].post)&&posts[0].post!==rootId||!rootId&&!/^(Story|Post)$/.test(n.__typename||''))return null;
 return {numeric:rootId||posts[0].post,post:posts[0].post,actors,links:posts,media:rootMedia(n,rootId||posts[0].post),text:[...new Set(texts)].length===1?texts[0]:''};
}
// Read only attachments belonging to this root Story (including its Comet
// content section). Nested stories, shares, feedback and author images stop
// ancestry; a matching filename or a nearby image alone grants no association.
function rootMedia(story,numeric){
 const result=[];let visited=0;
 function walk(n,depth,attached=false,path=''){
  if(!n||typeof n!=='object'||depth>14||++visited>1500||result.length>=40)return;
  if(Array.isArray(n)){for(const child of n.slice(0,40))walk(child,depth+1,attached,path);return;}
  if(isShared(n))return;
  if(n!==story&&/^(Story|Post)$/.test(n.__typename||'')){
   if(attached||!/^comet_sections\.content\.story$/.test(path))return;
   const ids=['post_id','postId','story_fbid','story_id','storyId','id'].map(k=>digits(n[k])).filter(Boolean);if(ids.some(id=>id!==numeric))return;
  }
  if(attached&&/^(Photo|Image)$/.test(n.__typename||'')){
   const ids=['photo_id','photoId','media_id','mediaId','id'].map(k=>digits(n[k])).filter(Boolean);
   if(ids.length&&new Set(ids).size===1){
    for(const [key,value]of Object.entries(n).slice(0,80)){
     if(!/^(?:image(?:_[a-z0-9_]+)?|photo_image|viewer_image|preview_image|full_image|uri|url|src)$/i.test(key))continue;
     const raw=typeof value==='string'?value:value?.uri||value?.url||value?.src;
     const uri=root.FlipDesktopPreview?.imageURL(raw);if(uri&&!result.some(p=>p.url===uri&&p.mediaId===ids[0]))result.push({url:uri,mediaId:ids[0]});
    }
   }
  }
  for(const [key,child]of Object.entries(n).slice(0,100)){
   if(/(?:shared|quoted|crosspost|reshare|original_story|attached_story|comment|feedback|actor|author|owner|profile|avatar|viewer|recipient|sponsor|caption)/i.test(key))continue;
   if(n===story&&!['attachments','attachment','comet_sections','content','story'].includes(key))continue;
   if(!attached&&!['attachments','attachment','comet_sections','content','story'].includes(key))continue;
   walk(child,depth+1,attached||/^(attachments|attachment|all_subattachments|subattachments|media|photo)$/.test(key),path?path+'.'+key:key);
  }
 }
 walk(story,0);return result.slice(0,40);
}
function profileMedia(record,owner){
 if(record?.__profileAuthorBound!==true||record.sourceType!=='PROFILE'||record.sourceId!==owner||record.identityConfidence!=='EXACT'||!postId(record.postId)||record.permalink!==`https://www.facebook.com/${owner}/posts/${record.postId}/`||!structuredText(record))return [];
 return (Array.isArray(record.__profileMedia)?record.__profileMedia:[]).slice(0,40).filter(p=>digits(p?.mediaId)&&root.FlipDesktopPreview?.imageURL(p.url)===p.url);
}
function mergeProfileMedia(previous,next,owner){
 return [...profileMedia(previous,owner),...profileMedia(next,owner)].filter((p,i,a)=>a.findIndex(v=>v.url===p.url&&v.mediaId===p.mediaId)===i).slice(0,40);
}
function mediaCards(w,records,owner,preview,fixture=false){
 const owners=new Map(),mediaOwners=new Map();
 for(const record of records)for(const item of profileMedia(record,owner)){
  for(const [map,key]of [[owners,item.url],[mediaOwners,item.mediaId]]){const old=map.get(key);map.set(key,old===undefined?record.postId:old===record.postId?old:null);}
 }
 const result=[];
 for(const node of Array.from(w.document.querySelectorAll('img,svg image')).slice(0,500)){
  if(node.isConnected===false||node.closest?.(forbidden))continue;
  const svg=preview.photoSvgRoot(node),render=svg||node;
  const source=()=>svg?(node.href?.animVal||node.href?.baseVal||node.getAttribute('href')||node.getAttribute('xlink:href')):(node.currentSrc||node.src);
  const anchor=node.closest?.('a[href]'),anchorHref=preview.photoAnchorHref(anchor),mediaId=preview.photoLinkId(anchorHref);
  const key=preview.imageURL(source()),byURL=key&&owners.get(key),byId=mediaId&&mediaOwners.get(mediaId);
  if(!key&&!(fixture&&/^data:image\//.test(source())))continue;
  if(key&&owners.has(key)&&!byURL||mediaId&&mediaOwners.has(mediaId)&&!byId||byURL&&byId&&byURL!==byId)continue;
  const id=byURL||byId;if(!id)continue;
  if(!svg&&(String(node.tagName).toLowerCase()!=='img'||node.complete!==true||node.naturalWidth<60||node.naturalHeight<60))continue;
  const box=render.getBoundingClientRect();if(box.width<200||box.height<100)continue;
  const owned=()=>node.isConnected!==false&&!node.closest?.(forbidden)&&preview.imageURL(source())===key&&(byURL?owners.get(key)===id:mediaOwners.get(mediaId)===id&&node.closest?.('a[href]')===anchor&&preview.photoAnchorHref(anchor)===anchorHref)&&(!svg||preview.photoSvgRoot(node)===svg);
  result.push({card:render,id,mediaBound:{node:render,source,owned}});
 }
 return result;
}
function initialEvidence(body,id,currentAlias,diagnostics){
 const records=[],roots=[];const clean=body.replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/,'').trim();
 try{roots.push(JSON.parse(clean));}catch{
  // Literal JSON in a complete known ServerJS envelope only; never execute it.
  const wrapper=/^(?:require\(\s*(["'])(?:ScheduledServerJS|ServerJS)\1\s*\)|new\s+(?:ScheduledServerJS|ServerJS)\(\s*\))\s*\.handle\(\s*([\s\S]*)\)\s*;?\s*$/.exec(clean);
  if(wrapper){try{roots.push(JSON.parse(wrapper[2]));}catch{}}
  else for(const line of clean.split('\n').slice(0,256)){if(roots.length>=32)break;try{roots.push(JSON.parse(line));}catch{}}
 }
 diagnostics.profileIdJsonParsed+=roots.length;
 let visited=0;
 function walk(n,depth){
  if(!n||typeof n!=='object'||depth>36||++visited>10000||records.length>=100)return;
  if(Array.isArray(n)){for(const child of n.slice(0,200))walk(child,depth+1);return;}
  if(isShared(n))return;
  const type=/^(Story|Post)$/.test(n.__typename||'')||['post_id','postId','story_fbid','story_id','storyId'].some(k=>digits(n[k]));
  if(type){const part=storyParts(n);if(part){diagnostics.profileIdStructuredPosts++;records.push(part);}return;}
  for(const [key,child]of Object.entries(n).slice(0,120))if(!(key!=='commentable_feed_story'&&unsafeStoryKey.test(key))&&!/(?:actor|author|owner|profile)/i.test(key))walk(child,depth+1);
 }
 for(const root of roots)walk(root,0);
 return records;
}
// Only root-post evidence can replace absent profile-head metadata. All counters
// are bounded numbers; document text, URLs and account IDs never enter reports.
function postIdentity(w,id,current,isVanity,diagnostics={},cache=null){
 for(const key of identityCounterKeys)diagnostics[key]=0;
 if(typeof w.document.querySelectorAll!=='function')return null;
 const alias=isVanity?current.pathname.replace(/^\/|\/$/g,''):id;
 const proof={id,aliases:new Set([id,alias])},records=new Map(),conflicts=new Set();
 let bytes=0;
 for(const node of Array.from(w.document.querySelectorAll('script:not([src])')).slice(0,240)){
  const text=node.textContent||'';if(!text.trim())continue;diagnostics.profileIdScripts++;
  if(text.length>2097152||bytes+text.length>4194304){diagnostics.profileIdOversize++;continue;}bytes+=text.length;
  let parsed=cache?.get(node);if(!parsed||parsed.text!==text){const counters={profileIdJsonParsed:0,profileIdStructuredPosts:0};parsed={text,parts:initialEvidence(text,id,alias,counters),counters};cache?.set(node,parsed);}
  diagnostics.profileIdJsonParsed+=parsed.counters.profileIdJsonParsed;diagnostics.profileIdStructuredPosts+=parsed.counters.profileIdStructuredPosts;
  for(const part of parsed.parts){
   const authors=part.actors.map(actor=>digits(actor?.id)),own=authors.length&&authors.every(author=>author===id);
   const aliases=new Set([id]);for(const actor of part.actors)for(const key of ['url','profile_url']){const a=actorAlias(actor?.[key],id);if(a&&digits(actor?.id)===id)aliases.add(a);}
   if(isVanity&&own&&part.links.some(link=>link.owner===alias))aliases.add(alias);
   const allowed=part.links.every(link=>aliases.has(link.owner));
   const documentBound=!isVanity||aliases.has(alias);
   if(!own||!allowed||!documentBound){conflicts.add(part.post);continue;}
   diagnostics.profileIdAuthorProofs++;
   const old=records.get(part.post);if(old&&old.numeric!==part.numeric)conflicts.add(part.post);
   else records.set(part.post,{...part,aliases});
  }
 }
 const candidates=rootCards(w);diagnostics.profileIdCards=candidates.length;
 for(const card of candidates){
  if(card.querySelector?.('[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote'))continue;
  const anchors=Array.from(card.querySelectorAll('a[href]')).slice(0,100).filter(n=>!n.closest?.(forbidden));
  const links=anchors.map(n=>postLink(n.href)).filter(Boolean);diagnostics.profileIdLinks+=links.length;
  if(!links.length||!links.every(link=>link.post===links[0].post))continue;
  const post=links[0].post,record=records.get(post),aliases=new Set(record?.aliases||[id,alias]);
  const ftNodes=[card,...Array.from(card.querySelectorAll('[data-ft]')).slice(0,30).filter(n=>!n.closest?.(forbidden)&&n.parentElement?.closest(article+','+unit)===card)];
  let own=false,conflict=conflicts.has(post);
  for(const n of ftNodes){try{
   const raw=n.getAttribute('data-ft');if(!raw||raw.length>8000)continue;const ft=JSON.parse(raw);if(isShared(ft))continue;
   const owner=digits(ft.content_owner_id_new),ftPost=digits(ft.top_level_post_id);
   if(owner&&(ftPost===post||ftPost===record?.numeric)){diagnostics.profileIdAuthorProofs++;if(owner===id)own=true;else conflict=true;}
  }catch{}}
  // A root author heading is independent numeric identity, unlike avatar,
  // message mentions and arbitrary profile links elsewhere in the document.
  for(const anchor of anchors){
   if(!anchor.closest?.('h2,h3,[data-ad-rendering-role="profile_name"]'))continue;
   if(anchor.closest?.(root.FlipDesktopPreview?.messageSelector||'[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-testid="post_message"],[data-ad-rendering-role="message"],[data-ad-rendering-role="story_message"]'))continue;
   const boundary=anchor.closest?.(article+','+unit);if(boundary&&boundary!==card&&boundary.parentElement?.closest(article+','+unit)!==card)continue;
   const u=url(anchor.href);if(!u)continue;
   const owner=u.pathname==='/profile.php'?digits(u.searchParams.get('id')):digits(u.pathname.match(/^\/(\d{5,30})\/?$/)?.[1])||digits(u.pathname.match(/^\/people\/[^/]+\/(\d{5,30})\/?$/)?.[1]);
   if(owner){diagnostics.profileIdDomAuthors++;if(owner===id)own=true;else conflict=true;}
  }
  if(isVanity&&!links.some(link=>link.owner===alias)&&!record?.aliases.has(alias))continue;
  if(!links.every(link=>aliases.has(link.owner)))continue;
  if(conflict){diagnostics.profileIdConflicts++;continue;}
  if(own||record){for(const alias of aliases)proof.aliases.add(alias);for(const key of identityCounterKeys)diagnostics[key]=Math.max(0,Math.min(5000,diagnostics[key]));return proof;}
 }
 // Some Comet feeds expose no DOM post anchors at all. The numeric root
 // author + that same root's permalink is independently sufficient for text.
 // Do not infer pixels, accept mismatched DOM links, or bind an unrelated vanity.
 if(diagnostics.profileIdLinks===0){
  for(const record of records.values()){
   if(conflicts.has(record.post))continue;
   if(isVanity&&!record.actors.some(actor=>['url','profile_url'].some(key=>actorAlias(actor?.[key],id)===alias)))continue;
   for(const name of record.aliases)proof.aliases.add(name);
   for(const key of identityCounterKeys)diagnostics[key]=Math.max(0,Math.min(5000,diagnostics[key]));
   return proof;
  }
 }
 diagnostics.profileIdConflicts+=conflicts.size;
 for(const key of identityCounterKeys)diagnostics[key]=Math.max(0,Math.min(5000,diagnostics[key]));
 return null;
}
function messages(card,preview){const nodes=card.querySelectorAll(preview.messageSelector);if(nodes.length>30)return [];
 return Array.from(nodes).filter(n=>!n.closest(forbidden)&&!Array.from(nodes).some(p=>p!==n&&p.contains(n)));
}
function ownText(card,preview){const values=[...new Set(messages(card,preview).map(n=>preview.ownMessageNodeText(n,card)).filter(Boolean))];return values.length===1?values[0]:'';}
function structuredRecords(body,owner,core){
 if(typeof body!=='string'||body.length>2097152)return [];
 const records=new Map();let visited=0;
 const counters={profileIdJsonParsed:0,profileIdStructuredPosts:0};
 for(const part of initialEvidence(body,owner,owner,counters)){
  const authors=part.actors;
  if(!digits(part.numeric)||!part.text||!authors.length||!authors.every(a=>digits(a.id)===owner))continue;
  const aliases=new Set([owner]);for(const actor of authors)for(const key of ['url','profile_url']){const alias=actorAlias(actor[key],owner);if(alias)aliases.add(alias);}
  if(!part.links.every(link=>aliases.has(link.owner)))continue;
  const names=[...new Set(authors.map(a=>a.name||a.short_name).filter(n=>typeof n==='string'&&n.trim()))];if(names.length>1)continue;
  // Use the existing parser on a flattened, independently author-bound root.
  // Keep the proven display permalink (including pfbid) only after core validation.
  const normalized={post_id:part.numeric,url:`https://www.facebook.com/${owner}/posts/${part.numeric}/`,author:{id:owner,name:names[0]||owner},message:{text:part.text}};
  for(const record of core.extractStructuredRecordsFromText(JSON.stringify(normalized),'HYDRATION',{sourceType:'PROFILE',sourceId:owner,sourceUrl:'https://www.facebook.com/'+owner+'/'})){
   if(record.postId===part.numeric&&record.identityConfidence==='EXACT')records.set(part.post,{...record,__profileAuthorBound:true,__profileAliases:[...aliases].slice(0,8),__profileMedia:part.media,text:part.text,postId:part.post,permalink:`https://www.facebook.com/${owner}/posts/${part.post}/`});
  }
 }
 let root;try{root=JSON.parse(body);}catch{return [...records.values()];}
 function walk(n,depth){
  if(!n||typeof n!=='object'||depth>20||++visited>5000||records.size>=50)return;
  if(Array.isArray(n)){for(const child of n.slice(0,100))walk(child,depth+1);return;}
  const ids=['post_id','postId','story_fbid','story_id','storyId'].map(k=>digits(n[k])).filter(Boolean);
  if(/^(Story|Post)$/.test(n.__typename||'')&&digits(n.id))ids.push(n.id);
  const links=['url','permalink','permalink_url'].filter(k=>typeof n[k]==='string').map(k=>url(n[k]));
  if(ids.length&&new Set(ids).size===1&&links.length&&links.every(u=>u&&!u.search&&u.pathname.replace(/\/$/,'')===`/${owner}/posts/${ids[0]}`)){
   for(const r of core.extractStructuredRecordsFromText(JSON.stringify(n),'HYDRATION',{sourceType:'PROFILE',sourceId:owner,sourceUrl:'https://www.facebook.com/'+owner+'/'})){
    if(!records.has(r.postId)&&r.postId===ids[0]&&r.sourceType==='PROFILE'&&r.sourceId===owner&&r.permalink===`https://www.facebook.com/${owner}/posts/${r.postId}/`)records.set(r.postId,{...r,__profileAuthorBound:false});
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
   if(!node.closest(forbidden)&&(s.backgroundImage&&s.backgroundImage!=='none'||s.backgroundColor&&!['transparent','rgba(0, 0, 0, 0)'].includes(s.backgroundColor))&&r.width>=200&&r.height>=120&&(node.innerText||'').trim()===(n.innerText||'').trim()&&(n.innerText||'').trim().length>=25){nodes.push({node,textPreview:true,source:()=>node.innerText,owned:()=>card.contains(node)});break;}
  }
 }
 return nodes;
}
function plainTextPreview(card,preview,fields){
 if(!card?.querySelectorAll)return[];
 const nodes=messages(card,preview),allowed=[];
 for(const node of nodes){
  if(typeof node.getBoundingClientRect!=='function'||node.closest(forbidden)||node.querySelector?.('img,svg,video,iframe,article,[role="article"],button,[role="button"],'+forbidden))continue;
  const source=()=>node.innerText?.trim()||'',text=source(),box=node.getBoundingClientRect();
  if(text.length<25||text.length>12000||text!==preview.ownMessageNodeText(node,card)||box.width<200||box.height<20)continue;
  const f=fields.previewFields({postText:text});if(f.intent!=='SELL_PROPERTY'||f.usable!==true)continue;
  allowed.push({node,textPreview:true,source,owned:()=>card.contains(node)&&messages(card,preview).includes(node)&&source()===text});
 }
 return allowed.length===1?allowed:[];
}
// Current profile feeds can omit both article roles and message attributes.
// Bind a visible text-only node to an independently author-bound root record
// AND its nearby exact permalink or own attachment. Text resemblance alone
// never grants a crop. No page text or invented image is rendered here.
function renderedTextCards(w,records,proof,preview,fields,linked){
 const normalize=value=>String(value||'').normalize('NFKC').replace(/\s+/gu,' ').trim();
 const eligible=[...records].filter(record=>{const f=fields.previewFields({postText:structuredText(record)});return profileAliases(record,proof.id).length&&f.intent==='SELL_PROPERTY'&&f.usable===true;}).map(record=>({record,full:normalize(structuredText(record))}));
 if(!eligible.length)return[];
 const selector=preview.messageSelector+',[dir="auto"]';
 const bases=Array.from(w.document.querySelectorAll(selector)).slice(0,400);
 const nodes=[...new Set(bases.flatMap(n=>[n,...Array.from(n.querySelectorAll('span,div,p')).slice(0,16)]))].slice(0,600),found=[];
 const excluded=forbidden+',header,nav,footer,aside,h1,h2,h3,a,button,[role="button"],[hidden],[aria-hidden="true"]';
 function binding(node,id){
  for(let parent=node.parentElement,depth=0;parent&&depth<7;parent=parent.parentElement,depth++){
   if(/^(?:BODY|MAIN|HTML)$/.test(parent.tagName)||parent.getAttribute?.('role')==='feed'||parent.closest(excluded))break;
   const anchors=Array.from(parent.querySelectorAll('a[href]'));if(anchors.length>100)break;
   const posts=anchors.filter(a=>!a.closest(forbidden)&&postLink(a.href));
   if(posts.length){if(onePost(parent,proof)===id)return parent;return null;}
   const own=linked.filter(p=>parent.contains(p.card));
   if(own.length){if(own.every(p=>p.id===id)&&own.some(p=>p.mediaBound.owned()))return parent;return null;}
  }
  return null;
 }
 for(const node of nodes){
  if(node.isConnected===false||node.closest(excluded)||node.querySelector('img,svg,video,iframe,article,[role="article"],a,button,[role="button"],'+forbidden))continue;
  const source=()=>node.innerText?.trim()||'',text=source(),box=node.getBoundingClientRect();
  if(box.width<200||box.height<20||text.length<25||text.length>12000||normalize(preview.ownMessageNodeText(node,node.parentElement))!==normalize(text))continue;
  const part=normalize(text).replace(/(?:…|\.{3})\s*$/u,'').trim(),prefix=part.length>=80&&part.split(' ').length>=12;
  const matching=eligible.filter(({full})=>part===full||prefix&&full.startsWith(part));if(matching.length!==1)continue;
  const record=matching[0].record,id=record.postId,card=binding(node,id);if(!card)continue;
  const owned=()=>node.isConnected!==false&&source()===text&&!node.closest(excluded)&&binding(node,id)===card;
  found.push({card,id,textBound:{node,textPreview:true,ownText:structuredText(record),source,owned}});
 }
 // Nested copies nominate their outer text node; disjoint copies remain ambiguous.
 const outer=found.filter(p=>!found.some(other=>other!==p&&other.id===p.id&&other.textBound.node.contains(p.textBound.node)));
 return outer.filter(p=>outer.filter(other=>other.id===p.id).length===1);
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
// Preserve short-lived inline payloads before Facebook removes their nodes.
// This is an isolated-world DOM observer, not a page-message or network bridge.
function scriptQueue(w,live){
 const queue=[],seen=new WeakMap();let bytes=0,total=0,nodes=0,observer=null,closed=false;
 const add=node=>{
  if(closed||!node||nodes>=256||total>=8388608)return;
  const candidates=[];
  if(String(node.nodeName||'').toUpperCase()==='SCRIPT')candidates.push(node);
  if(node.querySelectorAll)candidates.push(...Array.from(node.querySelectorAll('script:not([src])')).slice(0,64));
  for(const candidate of candidates){
   if(nodes>=256||queue.length>=128)break;
   if(candidate.hasAttribute?.('src'))continue;
   const text=candidate.textContent||'';
   if(!text||! /"(?:post_id|postId|story_fbid|__typename)"\s*:/.test(text)||text.length>2097152||bytes+text.length>4194304||total+text.length>8388608||seen.get(candidate)===text)continue;
   seen.set(candidate,text);queue.push({node:candidate,text});bytes+=text.length;total+=text.length;nodes++;
  }
 };
 if(typeof w.MutationObserver==='function'){
  observer=new w.MutationObserver(records=>{
   if(closed||!live()){close();return;}
   for(const record of records.slice(0,128)){
    const target=record.target?.nodeType===3?record.target.parentElement:record.target;
    if(String(target?.nodeName||'').toUpperCase()==='SCRIPT')add(target);
    for(const node of [...Array.from(record.addedNodes||[]),...Array.from(record.removedNodes||[])].slice(0,64))add(node);
   }
  });
  observer.observe(w.document.documentElement||w.document,{childList:true,subtree:true,characterData:true});
 }
 function close(){closed=true;observer?.disconnect();queue.length=0;bytes=0;}
 return {take(){if(!live()){close();return [];}const entries=queue.splice(0);bytes=0;return entries;},close};
}
async function run(w,m,fields,preview,send,network=async()=>null){
 const stats=preview.zero(),rows=new Map(),texts=new Map(),captured=new Set(),structured=new Map(),scripts=new WeakMap(),realigned=new Set();let textBytes=0,alignments=0;
 const stop=reason=>({sourceId:m.sourceId,status:'STOP',reason,rows:[],postTexts:[],stats});
 if(m.consent!==true||!sourceId(m.sourceId)||!/^[-a-f0-9]{36}$/.test(m.nonce||''))return stop('PROFILE_CONTEXT_REJECTED');
 const origin=w.performance.timeOrigin,{proof,diagnostics}=await waitIdentity(w,m.sourceId,m.fixture===true);if(!proof){Object.assign(stats,diagnostics);return stop(diagnostics.profileIdReason===9?'PROFILE_LOGIN_REQUIRED':diagnostics.profileIdReason===10?'PROFILE_MODAL_BLOCKED':'PROFILE_IDENTITY_NOT_CONFIRMED');}
 const live=()=>w.performance.timeOrigin===origin&&w.location.href===proof.href&&identity(w,m.sourceId,m.fixture===true,{},proof)!==null;
 const request=value=>send({type:'desktopViewportRequest',nonce:m.nonce,...value});
 const initial=await request({action:'probe'});if(!live()||initial?.accepted!==true)return stop('PROFILE_VIEWPORT_NOT_READY');
 const pendingScripts=scriptQueue(w,live);let streamArmed=false;
 const streamMessage=type=>({type,nonce:m.nonce,consent:true,verified:true,sourceId:m.sourceId,fixture:m.fixture===true});
 try{
 try{streamArmed=(await network(streamMessage('profileStreamArm')))?.status==='ARMED';}catch{}
 stats.verified=1;stats.desktop=1;stats.viewportModule=1;stats.viewportGranted=1;stats.viewportReady=1;stats.textExpandArmed=0;stats.scrollFast=1;stats.scrollCadenceMs=750;
 const start=w.performance.now(),end=start+90000;
 for(let step=0;step<120&&w.performance.now()<end&&rows.size<50;step++){
  if(!live())return stop('PROFILE_CONTEXT_REJECTED');
  const modal=()=>Array.from(w.document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).some(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0);if(modal()){
    for(let i=0;i<10&&modal()&&live()&&w.performance.now()<end;i++)await new Promise(resolve=>w.setTimeout(resolve,200));
    if(!live())return stop('PROFILE_CONTEXT_REJECTED');
    if(modal())return stop('PROFILE_MODAL_BLOCKED');
  }
  stats.pageVisible=Math.max(stats.pageVisible,Number(w.document.visibilityState==='visible'&&!w.document.hidden));stats.pageFocused=Math.max(stats.pageFocused,Number(w.document.hasFocus()));
  let bytes=0;
  for(const {node,text} of [...pendingScripts.take(),...Array.from(w.document.querySelectorAll('script:not([src])')).slice(0,120).map(node=>({node,text:node.textContent||''}))]){if(!text||text.length>2097152||bytes+text.length>4194304)continue;bytes+=text.length;
   if(scripts.get(node)===text)continue;scripts.set(node,text);
   for(const r of structuredRecords(text,m.sourceId,root.FlipFacebookCollectorCore)){
    if(structured.size>=50&&!structured.has(r.postId))break;
    if(r.sourceType==='PROFILE'&&r.sourceId===m.sourceId&&r.permalink===`https://www.facebook.com/${m.sourceId}/posts/${r.postId}/`)structured.set(r.postId,{...r,__profileMedia:mergeProfileMedia(structured.get(r.postId),r,m.sourceId)});
   }
  }
  if(streamArmed){try{
   const snapshot=await network(streamMessage('profileStreamSnapshot'));
   if(snapshot?.status==='OK'){
    const c=snapshot.counts||{};Object.assign(stats,{network:c.responseExactIds||0,requests:c.responseRequestsSeen||0,bytes:c.responseBytes||0,filtered:c.responseFiltered||0,completed:c.responseCompleted||0,streamErrors:c.responseStreamErrors||0,decodeErrors:c.responseDecodeErrors||0,oversize:c.responseOversize||0,limitSkipped:c.responseLimitSkipped||0});
    for(const record of snapshot.records||[]){
     if(record.__profileAuthorBound!==true||record.sourceType!=='PROFILE'||record.sourceId!==m.sourceId||record.permalink!==`https://www.facebook.com/${m.sourceId}/posts/${record.postId}/`)continue;
     if(structured.size<50||structured.has(record.postId))structured.set(record.postId,{...record,__profileMedia:mergeProfileMedia(structured.get(record.postId),record,m.sourceId),__profileNetwork:true});
    }
   }
  }catch{}}
  // Text from the exact numeric root author does not need a painted card.
  // Photos still require the existing DOM post binding and geometry checks.
  for(const [id,record]of structured){
   if(record.__profileAuthorBound!==true)continue;
   const text=structuredText(record);if(!text)continue;
   if((!rows.has(id)&&rows.size<50)||(rows.has(id)&&text.length>(texts.get(id)?.length||0))){const r=row(id,m.sourceId,text,fields,preview);r.layer=record.__profileNetwork?'NETWORK':'HYDRATION';rows.set(id,r);if(!record.__profileNetwork)stats.hydration++;}
   if(rows.has(id)&&!texts.has(id)&&textBytes+text.length<=64000){texts.set(id,text.slice(0,12000));textBytes+=text.length;}
  }
  Object.assign(stats,preview.viewportMetrics(w));
  bindProfileAliases(proof,structured.values());
  const selected=cards(w,proof);stats.articles=Math.max(stats.articles,selected.length);
  stats.photoDocumentNodes=Math.max(stats.photoDocumentNodes,[...structured.values()].reduce((sum,r)=>sum+profileMedia(r,m.sourceId).length,0));
  const linked=mediaCards(w,structured.values(),m.sourceId,preview,m.fixture===true);stats.mediaBindingPosts=Math.max(stats.mediaBindingPosts,new Set(linked.map(p=>p.id)).size);
  selected.push(...linked);
  selected.push(...renderedTextCards(w,structured.values(),proof,preview,fields,linked));
  // Integer-only diagnostics distinguish missing card wrappers, missing post
  // links and SVG photos on the phone without exporting page content or URLs.
  const anchors=Array.from(w.document.querySelectorAll('a[href]')).slice(0,500).filter(n=>!n.closest?.(forbidden));
  stats.photoNetworkAnchors=Math.max(stats.photoNetworkAnchors,anchors.filter(n=>{const id=link(n.href,proof);return id&&structured.has(id);}).length);
  stats.photoAnchorRejected=Math.max(stats.photoAnchorRejected,anchors.filter(n=>{const id=postLink(n.href)?.post;return id&&structured.has(id)&&!link(n.href,proof);}).length);
  stats.photoRawImg=Math.max(stats.photoRawImg,Array.from(w.document.images||[]).slice(0,500).filter(n=>{const r=n.getBoundingClientRect?.();return !n.closest?.(forbidden)&&n.complete===true&&n.naturalWidth>=60&&n.naturalHeight>=60&&r?.width>=200&&r?.height>=100;}).length);
  stats.photoRawSvg=Math.max(stats.photoRawSvg,Array.from(w.document.querySelectorAll('svg image')).slice(0,500).filter(n=>!n.closest?.(forbidden)).length);
  for(const {card,id,mediaBound,textBound}of selected){
   if(!live())return stop('PROFILE_CONTEXT_REJECTED');
   const text=ownText(card,preview);stats.textCardsBound++;stats.textMessageNodes+=messages(card,preview).length+Number(!!textBound);
   let numeric=id;try{const ft=JSON.parse(card.getAttribute('data-ft')||'{}');if(String(ft.content_owner_id_new)===m.sourceId&&/^\d{5,30}$/.test(String(ft.top_level_post_id)))numeric=String(ft.top_level_post_id);}catch{}
   const record=structured.get(id)||structured.get(numeric),fallback=structuredText(record);
   const boundText=text||textBound?.ownText||fallback,r=row(id,m.sourceId,boundText,fields,preview);if(!text&&fallback){r.layer='HYDRATION';stats.hydration++;}if(rows.size<50||rows.has(id)){
    const old=rows.get(id);if(!old||boundText.length>(texts.get(id)?.length||0))rows.set(id,r);stats.dom++;
    if(boundText&&!texts.has(id)&&textBytes+boundText.length<=64000){texts.set(id,boundText.slice(0,12000));textBytes+=boundText.length;}
   }
   if(m.photosConsent===false||captured.has(id)||!rows.has(id))continue;
   const candidates=mediaBound?[mediaBound]:textBound?[textBound]:photoNodes(card,preview,m.fixture===true);
   const media=new Set((record?.media||[]).filter(p=>p.exactAssociation===true&&p.exactPostId===numeric).map(p=>preview.imageURL(p.url)).filter(Boolean));
   if(media.size){for(const node of Array.from(w.document.images||[]).slice(0,500)){
    const key=preview.imageURL(node.currentSrc||node.src);
    if(key&&media.has(key)&&node.complete&&node.naturalWidth>=60&&node.naturalHeight>=60&&!node.closest(forbidden)&&!candidates.some(p=>p.node===node))candidates.push({node,source:()=>node.currentSrc||node.src,owned:()=>media.has(preview.imageURL(node.currentSrc||node.src))});
   }}
   candidates.sort((a,b)=>Number(!!a.textPreview)-Number(!!b.textPreview));
   candidates.push(...plainTextPreview(card,preview,fields));
   for(const p of candidates){
    const n=p.node,source=p.source();let box=n.getBoundingClientRect(),v=viewport(w);
    // Bounded forward-only retry on a positively owned sale image. No new
    // document, link, credentials or identity relaxation is involved.
    if(!p.textPreview&&r.intent==='SELL_PROPERTY'&&r.usable&&alignments<4&&!realigned.has(id)&&typeof n.scrollIntoView==='function'&&p.owned()&&(!mediaBound?onePost(card,proof)===id:true)&&box.top>=v.top&&box.top-v.top<=v.height*2&&box.height<=v.height*.95&&box.width<=v.width&&(box.bottom>v.top+v.height||box.right>v.left+v.width)){
     realigned.add(id);alignments++;n.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
     await new Promise(resolve=>w.setTimeout(resolve,150));if(!live())return stop('PROFILE_CONTEXT_REJECTED');
     box=n.getBoundingClientRect();v=viewport(w);
    }
    const {width,height,left,top}=v;
    const x=Math.max(0,box.left-left),y=Math.max(0,box.top-top),right=Math.min(width,box.right-left),bottom=Math.min(height,box.bottom-top);
    // A tall, positively owned source can never fit 60% of its area onscreen.
    // Permit only a substantial visible fragment, with the same five-point
    // occlusion and before/after ownership checks as a complete crop.
    const fragment=box.height>v.height*.95&&right-x>=200&&right-x>=box.width*.8&&bottom-y>=180;
    const edge=fragment ? 0.01 : 0.1;
    stats.photoSources++;if(right-x<60||bottom-y<(p.textPreview?20:60)||!fragment&&(right-x)*(bottom-y)<box.width*box.height*.6){stats.photoGeometryRejected++;continue;}
    const stable=()=>{if(!live()||n.isConnected===false||!p.owned()||!mediaBound&&!textBound&&onePost(card,proof)!==id||p.source()!==source)return false;const r=n.getBoundingClientRect(),v=viewport(w);
     return ['width','height','left','top'].every(k=>Math.abs(v[k]-({width,height,left,top})[k])<1)&&Math.abs(r.left-box.left)<1&&Math.abs(r.top-box.top)<1&&Math.abs(r.width-box.width)<1&&Math.abs(r.height-box.height)<1&&[[.5,.5],[edge,edge],[1-edge,edge],[edge,1-edge],[1-edge,1-edge]].every(([px,py])=>{
      const cx=left+x+(right-x)*px,cy=top+y+(bottom-y)*py,hit=w.document.elementFromPoint(cx,cy);
      return hit&&!hit.closest(forbidden+',header,nav,aside,[role="menu"]')&&(hit===n||n.contains(hit)||root.FlipDesktopViewport.delegatedHit(w,n,hit,cx,cy));
     });};
    if(!stable()){stats.photoOccluded++;continue;}
    const saved=await capturePhoto(request,{action:'photos',width,height,tiles:[{postId:id,slot:0,x,y,width:right-x,height:bottom-y,...(p.textPreview?{textPoster:true}:{})}]},stable,ms=>new Promise(resolve=>w.setTimeout(resolve,ms)),()=>live()&&w.performance.now()<end-8500);
    if(saved){captured.add(id);stats.photoPreviewFrames++;stats.photoPreviews++;stats.photoSelected++;if(p.textPreview)stats.textRecognized++;break;}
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
 if(!live())return stop('PROFILE_CONTEXT_REJECTED');stats.scrollElapsedMs=Math.min(90000,Math.round(w.performance.now()-start));stats.candidates=rows.size;stats.mediaBindingPosts=captured.size;
 const result=[...rows.values()];for(const r of result)r.photos=Number(captured.has(r.postId));
 return {sourceId:m.sourceId,status:'OK',reason:'DONE',rows:result,stats,postTexts:[...texts].filter(([id])=>rows.has(id)).map(([postId,text])=>({postId,permalink:`https://www.facebook.com/${m.sourceId}/posts/${postId}/`,text}))};
 }finally{pendingScripts.close();if(streamArmed){try{await Promise.race([network(streamMessage('profileStreamStop')),new Promise(resolve=>w.setTimeout(resolve,500))]);}catch{}}}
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
// Dedicated opt-in instance of the same bounded, pass-through response reader.
// Only exact numeric-author records leave its private memory; never raw bodies.
function createStream(api,core,factory,timers=root){
 let state=null;const revoked=new Set();
 const net=factory.create(api,core,timers,{desktop:true,profile:true,onRecord(record){
  if(!state||record.__profileAuthorBound!==true)return;
  if(state.records.size>=50&&!state.records.has(record.postId))return;
  const own={postId:record.postId,permalink:record.permalink,text:String(record.text||'').slice(0,12000),sourceType:'PROFILE',sourceId:state.sourceId,identityConfidence:'EXACT',__profileAuthorBound:true,__profileAliases:profileAliases(record,state.sourceId),__profileMedia:profileMedia(record,state.sourceId),__structuredDiagnostics:record.__structuredDiagnostics};
  const old=state.records.get(own.postId);
  const merged=mergeProfileMedia(old,own,state.sourceId);
  state.records.set(own.postId,{...(old&&old.text.length>=own.text.length?old:own),__profileMedia:merged});
 },onRelease(){if(state){revoked.add(state.nonce);while(revoked.size>32)revoked.delete(revoked.values().next().value);state.records.clear();state=null;}}});
 const valid=(m,sender)=>state&&m.nonce===state.nonce&&m.sourceId===state.sourceId&&sender?.tab?.id===state.tab&&sender.frameId===0&&sender.url===state.url;
 return {
  arm(m,sender){
   if(m?.consent!==true||m.verified!==true||!/^[a-f0-9-]{36}$/.test(m.nonce||'')||revoked.has(m.nonce)||!candidateURL(sender?.url,m.sourceId,m.fixture===true)||sender?.frameId!==0||!Number.isInteger(sender?.tab?.id)||sender.tab.id<0)return {status:'STOP'};
   if(state)return {status:'BUSY'};
   state={nonce:m.nonce,sourceId:m.sourceId,url:sender.url,tab:sender.tab.id,records:new Map()};
   const result=net.arm({...m,groupId:m.sourceId,reloadConsent:false,documentConsent:false,beaconConsent:false,autoScrollConsent:false,windowMs:90000},sender);
   if(result.status!=='ARMED')state=null;return {status:result.status};
  },
  snapshot(m,sender){if(!valid(m,sender))return {status:'STOP',records:[]};const result=net.peek(m,sender);if(result.status!=='OK')return {status:'STOP',records:[]};return {status:'OK',records:[...state.records.values()],counts:result.counts};},
  stop(m,sender){if(valid(m,sender))net.abort();return {status:'STOP',records:[]};}
 };
}
const api={renderedTextCards,plainTextPreview,photoNodes,rootMedia,profileMedia,mergeProfileMedia,mediaCards,bindProfileAliases,createStream,candidateURL,scriptQueue,initialEvidence,postIdentity,structuredRecords,structuredText,identity,waitIdentity,link,onePost,cards,row,run,postId,ocr,capturePhoto,viewport};if(typeof module!=='undefined')module.exports=api;root.FlipProfileReader=api;
root.FlipResponseFactory?.installProfileStream?.(api);

})(globalThis);
