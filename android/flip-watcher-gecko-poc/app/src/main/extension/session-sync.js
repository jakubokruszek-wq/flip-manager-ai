/* App-private session handoff between two Gecko profiles. No page entry point or network IO. */
(function(root){'use strict';
const MAX=128,LIMIT=65536;
function domain(d){return typeof d==='string'&&d.length<=253&&/^\.?([a-z0-9-]+\.)*facebook\.com$/.test(d);}
function normalize(c){
 if(!c||!domain(c.domain)||typeof c.name!=='string'||c.name.length<1||c.name.length>128||/[\x00-\x20\x7f;=]/.test(c.name)||typeof c.value!=='string'||c.value.length>8192||/[\x00-\x1f\x7f]/.test(c.value)||typeof c.path!=='string'||!c.path.startsWith('/')||c.path.length>2048||/[?#\\\x00-\x20\x7f]/.test(c.path))throw Error('SESSION_INVALID');
 const out={name:c.name,value:c.value,domain:c.domain,path:c.path,secure:c.secure===true,httpOnly:c.httpOnly===true,hostOnly:c.hostOnly===true,session:c.session===true,sameSite:c.sameSite||'unspecified'};
 if(!['unspecified','no_restriction','lax','strict'].includes(out.sameSite))throw Error('SESSION_INVALID');
 if(!out.session){if(typeof c.expirationDate!=='number'||!Number.isFinite(c.expirationDate)||c.expirationDate<0||c.expirationDate>1e11)throw Error('SESSION_INVALID');out.expirationDate=c.expirationDate;}
 if(c.firstPartyDomain){if(!domain(c.firstPartyDomain))throw Error('SESSION_INVALID');out.firstPartyDomain=c.firstPartyDomain;}
 if(c.partitionKey){let u;try{u=new URL(c.partitionKey.topLevelSite);}catch{throw Error('SESSION_INVALID');}if(u.protocol!=='https:'||!domain(u.hostname)||u.username||u.password||u.port)throw Error('SESSION_INVALID');out.partitionKey={topLevelSite:u.origin};}
 return out;
}
function key(c){return JSON.stringify([c.domain,c.path,c.name,c.firstPartyDomain||'',c.partitionKey?.topLevelSite||'']);}
function canonical(rows){if(!Array.isArray(rows)||rows.length>MAX)throw Error('SESSION_INVALID');const a=rows.map(normalize).sort((a,b)=>key(a).localeCompare(key(b)));if(new Set(a.map(key)).size!==a.length)throw Error('SESSION_INVALID');const raw=JSON.stringify(a);if(raw.length>LIMIT)throw Error('SESSION_INVALID');return raw;}
function fail(code){const e=new Error(code);e.code=code;return e;}
const failureCodes=new Set(['COOKIE_READ_FAILED','COOKIE_SNAPSHOT_INVALID','COOKIE_REMOVE_FAILED','COOKIE_WRITE_REJECTED','COOKIE_WRITE_EMPTY']);
function failureCode(e){return failureCodes.has(e?.code)?e.code:'COOKIE_SNAPSHOT_INVALID';}
function alive(c){return c.session||c.expirationDate>Date.now()/1000;}
async function read(api){let rows;try{rows=await api.getAll({domain:'facebook.com'});}catch{throw fail('COOKIE_READ_FAILED');}return canonical(rows);}
async function setCookie(api,c){
 // Gecko's cookies.set returns cookies.get(details): the lookup URL must match the cookie path.
 const d={url:'https://'+c.domain.replace(/^\./,'')+c.path,name:c.name,value:c.value,path:c.path,secure:c.secure,httpOnly:c.httpOnly,sameSite:c.sameSite};
 if(!c.hostOnly)d.domain=c.domain;if(!c.session)d.expirationDate=c.expirationDate;if(c.firstPartyDomain)d.firstPartyDomain=c.firstPartyDomain;if(c.partitionKey)d.partitionKey=c.partitionKey;
 let saved;try{saved=await api.set(d);}catch{throw fail('COOKIE_WRITE_REJECTED');}
 if(!saved){
  // Expiry can cross while the API is in flight. Otherwise verify actual stored bytes via getAll.
  if(!alive(c))return;
  const existing=JSON.parse(await read(api));
  if(!existing.some(row=>JSON.stringify(normalize(row))===JSON.stringify(normalize(c))))throw fail('COOKIE_WRITE_EMPTY');
 }
}
async function replace(api,raw){
 if(typeof raw!=='string'||raw.length>LIMIT)throw Error('SESSION_INVALID');
 const rows=JSON.parse(canonical(JSON.parse(raw))).filter(alive),existing=JSON.parse(await read(api));
 // Validate the entire incoming snapshot before changing either profile.
 const wanted=new Map(rows.map(c=>[key(c),c]));
 for(const c of existing){if(wanted.has(key(c)))continue;const d={url:'https://'+c.domain.replace(/^\./,'')+c.path,name:c.name};if(c.firstPartyDomain)d.firstPartyDomain=c.firstPartyDomain;if(c.partitionKey)d.partitionKey=c.partitionKey;try{await api.remove(d);}catch{throw fail('COOKIE_REMOVE_FAILED');}}
 for(const c of rows)await setCookie(api,c);
 return true;
}
async function merge(api,raw){
 if(typeof raw!=='string'||raw.length>LIMIT)throw Error('SESSION_INVALID');
 const rows=JSON.parse(canonical(JSON.parse(raw))).filter(alive),existing=new Map(JSON.parse(await read(api)).map(c=>[key(c),JSON.stringify(c)]));
 // The UI profile is authoritative: refresh changed values, never remove its login.
 for(const c of rows){if(existing.get(key(c))===JSON.stringify(c))continue;await setCookie(api,c);}
 return true;
}
const api={canonical,read,replace,merge,failureCode,mergeToProfile:raw=>merge(root.browser.cookies,raw),fromProfile:()=>read(root.browser.cookies),toProfile:raw=>replace(root.browser.cookies,raw)};if(typeof module!=='undefined')module.exports=api;root.FlipSessionSync=api;
})(globalThis);
