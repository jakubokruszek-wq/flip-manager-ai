import {repriceGeneratedHistory} from './proration';
import {isFeeExpense,monthCharges,parseRental,today,type Expense,type Rental} from './model';
// Different from the charge UUID, stable across retries and concurrent workers.
function costId(seed:string){return (parseInt(seed[0],16)^8).toString(16)+seed.slice(1);}
export function repairHistoricalFees(r:Rental,asOf=today()):Rental{
 const manual=r.expenses.filter(e=>!e.autoFee);if(r.autoFeesPaid===false)return{...r,expenses:manual};
 const groups=new Map<string,{amount:number;seed:string}>();for(const p of r.payments){const c=r.charges.find(c=>c.id===p.chargeId);if(c?.kind!=='fees'||c.period>=asOf.slice(0,7)||p.date>asOf)continue;const g=groups.get(c.period)??{amount:0,seed:c.id};g.amount+=p.amount;groups.set(c.period,g);}
 const automatic:Expense[]=[];for(const [period,g]of groups){const details=manual.filter(e=>isFeeExpense(e)&&(e.settlementPeriod??e.date.slice(0,7))===period);if(details.length)continue;const due=r.charges.filter(c=>c.kind==='fees'&&c.period===period).reduce((sum,c)=>sum+c.amount,0);const remaining=Math.max(0,Math.min(g.amount,due));if(!remaining)continue;const year=Number(period.slice(0,4)),month=Number(period.slice(5));const date=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);automatic.push({id:costId(g.seed),date,description:'Opłaty historyczne '+period+' — zbiorczo, do rozpisania',amount:remaining,kind:'operating',paid:true,renovationId:null,settlementPeriod:period,coveredByFees:true,autoFee:true,recurringId:null});}
 return{...r,expenses:[...manual,...automatic]};
}
export function automateRental(value:unknown,asOf=today()):Rental{
 let r=repriceGeneratedHistory(parseRental(value));const period=asOf.slice(0,7);
 if(r.status!=='archived'&&r.automaticBilling!==false){
  for(const lease of r.leases){const last=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5)),0)).toISOString().slice(0,10);if(lease.start>last||lease.end&&lease.end<period+'-01')continue;const added=monthCharges(r,lease.id,period).map(c=>({...c,dueDate:c.dueDate<lease.start?lease.start:c.dueDate}));r={...r,charges:[...r.charges,...added]};}
  for(const cost of r.recurringCosts??[]){if(cost.from>period||cost.to&&cost.to<period||r.expenses.some(e=>e.recurringId===cost.id&&e.settlementPeriod===period))continue;r={...r,expenses:[...r.expenses,{id:crypto.randomUUID(),date:period+'-'+String(cost.dueDay).padStart(2,'0'),description:cost.name,amount:cost.amount,kind:cost.kind,paid:false,renovationId:null,settlementPeriod:period,coveredByFees:cost.coveredByFees,autoFee:false,recurringId:cost.id}]};}
 }
 return parseRental(repairHistoricalFees(r,asOf));
}
