/* Only bounded, explicitly delimited Facebook feed units. Identity still requires exact post links. */
(function(root){'use strict';
const article='[role="article"],article',unit='[data-pagelet^="FeedUnit_"],[data-testid="post_container"]';
// Facebook can put only the header in an article and the own message beside it.
// Use the surrounding named feed unit only with one exact post identity across it.
// Cache only within one synchronous read. Never retain evidence across a scroll,
 // a native screenshot, or an async boundary.
let pass=null;
function snapshot(fn){
 const prior=pass;pass=new WeakMap();
 try{return fn();}finally{pass=prior;}
}
function checked(node,read){
 if(!node||typeof node!=='object')return false;
 if(!pass)return read(node);
 let facts=pass.get(node);if(!facts){facts=new Map();pass.set(node,facts);}
 if(!facts.has(read))facts.set(read,read(node));
 return facts.get(read);
}
function completeUnit(n){return checked(n,readUnit);}
function readUnit(n){
 const core=root.FlipFacebookCollectorCore;if(!n?.querySelectorAll||!core)return false;
 const anchors=n.querySelectorAll('a[href]');if(anchors.length>100)return false;
 const links=Array.from(anchors).map(a=>core.parsePostLink(a.href,core.canonicalSource(a.href))).filter(Boolean);
 return links.length>0&&links.every(p=>p.sourceType==='GROUP')&&new Set(links.map(p=>p.sourceId+'/'+p.postId)).size===1;
}
// A direct child of a semantic feed may have no article or named FeedUnit.
 // Require one visible, canonical group post and reject mixed/nested stories.
const plain='[role="feed"] > div';
function readPlain(n){
 if(!n?.matches?.(plain)||!n.isConnected||n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false)return false;
 if(n.closest('aside,nav,header,form,[role="dialog"],[role="comment"],[role="complementary"]')||
    n.querySelector(article+','+unit+',[role="feed"],[role="comment"],[data-testid*="comment"]:not([data-testid="commentable_feed_story"]),[data-ad-rendering-role*="shared"],[data-testid*="shared"],blockquote,video'))return false;
 if(!completeUnit(n))return false;
 const core=root.FlipFacebookCollectorCore;
 let own=null;const albums=new Set();
 for(const a of n.querySelectorAll('a[href]')){
  let u;try{u=new URL(a.href);}catch{continue;}
  if(u.hash||['comment_id','reply_comment_id'].some(k=>u.searchParams.has(k)))return false;
  const p=core.parsePostLink(a.href);
  if(p&&p.sourceType==='GROUP'&&/^\/groups\/[^/]+\/(?:posts|permalink)\/\d{5,30}\/?$/.test(u.pathname)&&a.getClientRects?.().length&&a.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})!==false)own=p.postId;
  if(/^\/photo(?:\.php)?\/?$/.test(u.pathname)){
   const sets=u.searchParams.getAll('set');
   if(sets.length>1||u.searchParams.has('story_fbid'))return false;
   const parent=/^(?:gm|pcb)\.(\d{5,30})$/.exec(sets[0]||'');
   if(parent)albums.add(parent[1]);
  }
 }
 return !!own&&[...albums].every(id=>id===own);
}
function plainUnit(n){return checked(n,readPlain);}
function owner(n){const enclosing=n?.closest?.(unit);if(completeUnit(enclosing))return enclosing;const semantic=n?.closest?.(article);if(semantic)return semantic;const candidate=n?.closest?.(unit);if(candidate)return !candidate.querySelector?.(article)?candidate:null;
 const wrapper=n?.closest?.(plain);return plainUnit(wrapper)?wrapper:null;}
function list(doc){
 const articles=Array.from(doc.querySelectorAll(article));
 if(articles.length>100)return articles.slice(0,101);
 const units=Array.from(doc.querySelectorAll(unit)).filter(n=>!articles.includes(n)&&(completeUnit(n)||!n.querySelector?.(article)));
 const extra=Array.from(doc.querySelectorAll(plain)).slice(0,100).filter(plainUnit);
 return [...articles,...units,...extra].filter((n,i,a)=>a.indexOf(n)===i&&!owner(n.parentElement)).slice(0,101);
}
const api={owner,list,completeUnit,plainUnit,snapshot};if(typeof module!=='undefined')module.exports=api;root.FlipPostContainers=api;
})(globalThis);
