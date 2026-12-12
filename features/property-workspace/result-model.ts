import {categories,totals,type Category,type Workspace} from './model';
export type ResultPlan={purchasePrice:number|null;salePrice:number|null;targetDate:string;budgets:Record<Category,number|null>;capturedAt:string};
export function captureResultPlan(w:Workspace,at=new Date().toISOString()):ResultPlan{
 let targetDate=w.targetDate;const months=w.assessment.running.months;
 if(!targetDate&&validDate(w.purchaseDate)&&months!==null&&months>0){const date=new Date(w.purchaseDate+'T00:00:00Z'),day=date.getUTCDate();date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+months);const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();date.setUTCDate(Math.min(day,last));targetDate=date.toISOString().slice(0,10);}
 return{purchasePrice:w.offerPrice??w.purchasePrice,salePrice:w.expectedSalePrice,targetDate,budgets:{...w.budgets},capturedAt:at};
}
export function parseResultPlan(value:unknown):ResultPlan|undefined{
 if(value===undefined)return;
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Nieprawidłowy zapis planu flipa.');
 const p=value as ResultPlan;const cents=(v:unknown)=>{if(v===null)return null;if(!Number.isSafeInteger(v)||Number(v)<0||Number(v)>100_000_000_000)throw Error('Nieprawidłowa kwota planu.');return Number(v);};
 if(typeof p.targetDate!=='string'||p.targetDate&&!validDate(p.targetDate)||typeof p.capturedAt!=='string'||!Number.isFinite(Date.parse(p.capturedAt))||!p.budgets)throw Error('Nieprawidłowa data planu.');
 return{purchasePrice:cents(p.purchasePrice),salePrice:cents(p.salePrice),targetDate:p.targetDate,capturedAt:p.capturedAt,budgets:Object.fromEntries(Object.keys(categories).map(k=>[k,cents(p.budgets[k as Category])])) as ResultPlan['budgets']};
}
function validDate(s:string){return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
export function dayDifference(start:string,end:string){return validDate(start)&&validDate(end)?Math.round((Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000):null;}
export function flipResult(w:Workspace){
 const t=totals(w),p=w.resultPlan;const completePlan=!!p&&p.purchasePrice!==null&&p.salePrice!==null&&Object.values(p.budgets).every(v=>v!==null);
 const plannedCost=completePlan?p!.purchasePrice!+Object.values(p!.budgets).reduce<number>((s,n)=>s+(n??0),0):null;
 const plannedProfit=plannedCost===null?null:p!.salePrice!-plannedCost;
 const actualProfit=w.stage==='sold'?t.profit:null;
 const days=dayDifference(w.purchaseDate,w.saleDate),plannedDays=p?dayDifference(w.purchaseDate,p.targetDate):null;
 const roi=actualProfit!==null&&t.cost!==null&&t.cost>0?actualProfit/t.cost*100:null;
 return{plan:p,plannedCost,plannedProfit,actualProfit,cost:t.cost,unpaid:t.unpaid,days:days!==null&&days>=0?days:null,delay:days!==null&&plannedDays!==null?days-plannedDays:null,roi,annualRoi:roi!==null&&days!==null&&days>0?roi*365/days:null,profitVariance:actualProfit!==null&&plannedProfit!==null?actualProfit-plannedProfit:null,byCategory:t.byCategory,renovationOverrun:p?.budgets.renovation!==null&&p?.budgets.renovation!==undefined?t.byCategory.renovation-p.budgets.renovation:null};
}
