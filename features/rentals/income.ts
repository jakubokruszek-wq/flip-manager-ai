import {leaseMonth} from './proration';
import {expenseKinds,feeAllocation,isoDate,today,type Rental,type RentalRecord} from './model';
export const TAX_SOURCE='https://podatki.gov.pl/podatki-osobiste/pit/informacje-podstawowe/co-jest-opodatkowane/dochody-z-najmu';
export const TAX_RULE_LAST_YEAR=2026; // Verified against MF on 2026-11-29.
export const TAX_LIMIT=10_000_000; // 100000 PLN, shared by all entered apartments per tax year.
export function estimatedTax(cents:number){return Math.round(Math.min(cents,TAX_LIMIT)*850/10000+Math.max(0,cents-TAX_LIMIT)*1250/10000);}
export type IncomeTotals={rent:number;fees:number;retainedFees:number;reservedFees:number;beforeTax:number;costs:number;renovations:number;purchaseCosts:number;purchasePrice:number;tax:number|null;taxPaid:number;net:number|null;afterPurchase:number|null};
type Flow={id:string;rentalId:string;date:string;kind:'rent'|'fees'|'costs'|'renovations'|'purchaseCosts'|'purchasePrice'|'taxPaid';amount:number;tax:number|null;reserved:number;retained:number};
const zero=():IncomeTotals=>({rent:0,fees:0,retainedFees:0,reservedFees:0,beforeTax:0,costs:0,renovations:0,purchaseCosts:0,purchasePrice:0,tax:0,taxPaid:0,net:0,afterPurchase:0});
export function incomeReport(records:Pick<RentalRecord,'id'|'data'>[],selectedYear:number,rentalId:string|null=null,asOf=today()){
 isoDate(asOf);if(!Number.isInteger(selectedYear)||selectedYear<1900||selectedYear>2199)throw Error('Nieprawidłowy rok.');
 const flows:Flow[]=[];const currentYear=Number(asOf.slice(0,4));
 for(const record of records){const r=record.data;const add=(id:string,date:string,kind:Flow['kind'],value:number)=>{if(date&&date<=asOf)flows.push({id,rentalId:record.id,date,kind,amount:value,tax:0,reserved:0,retained:0});};
  const allocations=feeAllocation(r,asOf);
  const charges=new Map(r.charges.map(c=>[c.id,c]));
  for(const p of r.payments){const c=charges.get(p.chargeId);if(c){add(p.id,p.date,c.kind,p.amount);const flow=flows.at(-1);if(flow?.id===p.id){flow.reserved=allocations.reserved.get(p.id)??0;flow.retained=allocations.retained.get(p.id)??0;}}}
  for(const e of r.expenses){if(!e.paid)continue;const kind=e.kind==='rentalTax'?'taxPaid':e.kind==='renovation'||e.kind==='furnishing'||e.kind==='appliances'?'renovations':e.kind==='purchase'?'purchaseCosts':'costs';add(e.id,e.date,kind,e.amount);}
  if(r.purchasePrice!==null)add('purchase:'+record.id,r.purchaseDate||'1900-01-01','purchasePrice',r.purchasePrice);
 }
 // Calculate once across the whole portfolio BEFORE filtering a property.
 // Each receipt receives its incremental share of that tax year's liability.
 const historicalConfirmed=new Set(records.filter(r=>r.data.historicalRyczaltConfirmed===true).map(r=>r.id));
 const basis=new Map<number,number>();flows.sort((a,b)=>a.date.localeCompare(b.date)||a.rentalId.localeCompare(b.rentalId)||a.id.localeCompare(b.id));
 for(const f of flows){const taxable=f.kind==='rent'?f.amount:0;if(!taxable)continue;const year=Number(f.date.slice(0,4));if(year<2020||year<2023&&!historicalConfirmed.has(f.rentalId)||year>Math.min(currentYear,TAX_RULE_LAST_YEAR)){f.tax=taxable?null:0;continue;}const before=basis.get(year)??0;f.tax=estimatedTax(before+taxable)-estimatedTax(before);basis.set(year,before+taxable);}
 const chosen=flows.filter(f=>!rentalId||f.rentalId===rentalId);
 const sum=(rows:Flow[])=>{const t=zero();for(const f of rows){t[f.kind]+=f.amount;t.reservedFees+=f.reserved;t.retainedFees+=f.retained;if(f.tax===null)t.tax=null;else if(t.tax!==null)t.tax+=f.tax;}t.beforeTax=t.rent+t.fees-t.costs-t.renovations-t.reservedFees;t.net=t.tax===null?null:t.beforeTax-t.tax;t.afterPurchase=t.net===null?null:t.net-t.purchasePrice-t.purchaseCosts;return t;};
 const yearly=sum(chosen.filter(f=>Number(f.date.slice(0,4))===selectedYear));const cumulative=sum(chosen);
 const months=Array.from({length:12},(_,i)=>{const period=`${selectedYear}-${String(i+1).padStart(2,'0')}`;return{period,...sum(chosen.filter(f=>f.date.startsWith(period)))};});
 const years=[...new Set([currentYear,...flows.filter(f=>!f.id.startsWith('purchase:')||f.date!=='1900-01-01').map(f=>Number(f.date.slice(0,4))),...records.flatMap(r=>r.data.leases.map(l=>Number(l.start.slice(0,4))))])].filter(y=>y<=currentYear).sort((a,b)=>b-a);
 const annual=years.map(year=>({year,...sum(chosen.filter(f=>Number(f.date.slice(0,4))===year))}));
 const byProperty=records.map(r=>({id:r.id,name:r.data.name,...sum(flows.filter(f=>f.rentalId===r.id&&Number(f.date.slice(0,4))===selectedYear))}));
 const missingPurchasePrices=records.filter(r=>(!rentalId||r.id===rentalId)&&r.data.purchasePrice===null).length;
 if(missingPurchasePrices)cumulative.afterPurchase=null;
 const missingPurchaseDates=records.filter(r=>(!rentalId||r.id===rentalId)&&r.data.purchasePrice!==null&&!r.data.purchaseDate).length;
 const expenseBreakdown=Object.entries(expenseKinds).filter(([kind])=>kind!=='rentalTax').map(([kind,label])=>{const selected=records.filter(r=>!rentalId||r.id===rentalId).flatMap(r=>r.data.expenses).filter(e=>e.paid&&e.date<=asOf&&e.kind===kind);return{kind,label,year:selected.filter(e=>Number(e.date.slice(0,4))===selectedYear).reduce((sum,e)=>sum+e.amount,0),total:selected.reduce((sum,e)=>sum+e.amount,0)};});
 return{yearly,cumulative,months,annual,byProperty,years,missingPurchaseDates,missingPurchasePrices,expenseBreakdown};
}
export function historicalPayments(r:Rental,leaseId:string,from:string,to:string,paymentDay:number,asOf=today()):Rental {
 isoDate(from+'-01');isoDate(to+'-01');if(from>to||!Number.isInteger(paymentDay)||paymentDay<1||paymentDay>28)throw Error('Popraw okres i dzień wpłaty (1–28).');const lease=r.leases.find(l=>l.id===leaseId);if(!lease)throw Error('Wybierz umowę najmu.');
 const start=Number(from.slice(0,4))*12+Number(from.slice(5))-1,end=Number(to.slice(0,4))*12+Number(to.slice(5))-1;if(end-start>=120)throw Error('Jednorazowo można uzupełnić maksymalnie 120 miesięcy.');
 const next={...r,charges:[...r.charges],payments:[...r.payments]};
 for(let n=start;n<=end;n++){const period=`${Math.floor(n/12)}-${String(n%12+1).padStart(2,'0')}`;const date=period+'-'+String(paymentDay).padStart(2,'0');if(date>asOf)throw Error('Nie można zapisać przyszłej wpłaty jako otrzymanej.');const last=new Date(Date.UTC(Math.floor(n/12),n%12+1,0)).toISOString().slice(0,10);if(lease.start>last||lease.end&&lease.end<period+'-01')throw Error('Wybrany okres wykracza poza umowę.');
  for(const kind of ['rent','fees'] as const){let charge=next.charges.find(c=>c.leaseId===leaseId&&c.period===period&&c.kind===kind);if(!charge){const value=kind==='rent'?lease.rent:lease.fees;if(!value)continue;charge={id:crypto.randomUUID(),leaseId,period,dueDate:period+'-'+String(lease.dueDay).padStart(2,'0'),kind,generated:true,amount:kind==='rent'?leaseMonth(lease,period).rent:leaseMonth(lease,period).fees,description:kind==='rent'?'Czynsz najmu — historia':'Opłaty — historia'};next.charges.push(charge);}
   if(next.payments.some(p=>p.chargeId===charge!.id&&p.date>asOf))throw Error('Istnieje wpłata przyszła. Najpierw popraw jej datę.');const paid=next.payments.filter(p=>p.chargeId===charge!.id).reduce((s,p)=>s+p.amount,0);const missing=charge.amount-paid;if(missing>0)next.payments.push({id:crypto.randomUUID(),chargeId:charge.id,date,amount:missing,generated:true,notes:'Potwierdzone wpłaty historyczne za '+period});
  }
 }
 return next;
}
