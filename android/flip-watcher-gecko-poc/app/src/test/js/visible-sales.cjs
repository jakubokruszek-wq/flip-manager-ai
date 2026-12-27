// Offline comparison only. Labels must come from independent observation of the
// same visible feed during a scan, including posts absent from the reader output.
// Input JSON: {cycle, groups:[{groupId, sales:[{postId,poster:true}]}], reports:[...]}
// reports = raw mobile report objects for that cycle. No titles or image data needed.
function measure({cycle,groups,reports}){
 if(!cycle||!Array.isArray(groups)||!groups.length||!Array.isArray(reports))throw Error('Missing reference or cycle');
 const reference=new Map(),observed=new Map(),scope=new Set(),versions=new Set();
 for(const {groupId,sales} of groups){
  if(!groupId||scope.has(groupId)||!Array.isArray(sales))throw Error('Invalid group');
  scope.add(groupId);
  for(const {postId,poster=false} of sales){
   if(typeof postId!=='string'||!/^\d{5,30}$/.test(postId)||typeof poster!=='boolean')throw Error('Invalid reference');
   const key=groupId+'/'+postId;if(reference.has(key))throw Error('Repeated label');
   reference.set(key,poster);
  }
 }
 if(!reference.size)throw Error('No independently confirmed sales');
 const seen=new Set();
 for(const r of reports){
  if(r.cycle!==cycle||!r.appVersion||!Array.isArray(r.posts)||!scope.has(r.groupId)||seen.has(r.groupId))throw Error('Mismatched or repeated report');
  seen.add(r.groupId);versions.add(r.appVersion);
  for(const p of r.posts){
   const key=r.groupId+'/'+p.postId;
   if(observed.has(key))throw Error('Repeated post');
   observed.set(key,p);
  }
 }
 if(versions.size>1)throw Error('Mixed versions');
 const missing=[],unclassified=[],withoutPhoto=[],extra=[];
 let posters=0,postersWithPhoto=0;
 for(const [key,poster] of reference){
  const row=observed.get(key);
  if(poster)posters++;
  if(!row)missing.push(key);
  else if(row.intent!=='SELL_PROPERTY')unclassified.push(key);
  else if(!(row.photos>0))withoutPhoto.push(key);
  else if(poster)postersWithPhoto++;
 }
 for(const [key,row] of observed)if(row.intent==='SELL_PROPERTY'&&!reference.has(key))extra.push(key);
 const total=reference.size,detected=total-missing.length-unclassified.length;
 return {total,detected,recall:detected/total,meets90:detected*10>=total*9,
  posters,postersWithPhoto,missing,unclassified,withoutPhoto,extra,
  missingReports:[...scope].filter(group=>!seen.has(group))};
}
module.exports=measure;
if(require.main===module)console.log(JSON.stringify(measure(JSON.parse(require('node:fs').readFileSync(0,'utf8'))),null,2));
