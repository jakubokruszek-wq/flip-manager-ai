import {isoDate,UUID,type Rental,type Lease} from './model';
import {leaseMonth} from './proration';
export type CloseoutLine={id:string;description:string;kind:'utilities'|'damage'|'other';direction:'debit'|'credit';amount:number};
export type MeterReading={id:string;name:string;unit:string;start:number|null;end:number|null};
export type Closeout={id:string;leaseId:string;endDate:string;date:string;status:'draft'|'final';notes:string;lines:CloseoutLine[];meters:MeterReading[];fileIds:string[]};
export function parseCloseouts(value:unknown,leases:Lease[]):Closeout[]{
 if(value===undefined)return[];if(!Array.isArray(value)||value.length>150)throw Error('Za dużo rozliczeń końcowych.');
 const text=(v:unknown,max:number)=>{if(typeof v!=='string'||v.length>max)throw Error('Nieprawidłowy opis rozliczenia.');return v.trim();};
 const id=(v:unknown)=>{if(typeof v!=='string'||!UUID.test(v))throw Error('Nieprawidłowy identyfikator rozliczenia.');return v;};
 const array=(v:unknown,max:number)=>{if(!Array.isArray(v)||v.length>max)throw Error('Za dużo pozycji rozliczenia.');return v;};
 const seen=new Set<string>(),leaseIds=new Set<string>();
 return value.map(raw=>{if(!raw||typeof raw!=='object')throw Error('Nieprawidłowe rozliczenie.');const c=raw as Closeout;
  if(!leases.some(l=>l.id===c.leaseId)||leaseIds.has(c.leaseId)||seen.has(c.id))throw Error('Umowa ma już rozliczenie lub nie istnieje.');seen.add(id(c.id));leaseIds.add(c.leaseId);
  const endDate=isoDate(c.endDate),date=isoDate(c.date),lease=leases.find(l=>l.id===c.leaseId)!;if(endDate<lease.start||date<endDate||!['draft','final'].includes(c.status))throw Error('Popraw datę zakończenia i rozliczenia najmu.');
  const lines:CloseoutLine[]=array(c.lines,100).map(l=>{if(!l||!['utilities','damage','other'].includes(l.kind)||!['debit','credit'].includes(l.direction)||!Number.isSafeInteger(l.amount)||l.amount<=0||l.amount>100_000_000_000)throw Error('Popraw kwotę potrącenia lub zwrotu.');const description=text(l.description,500);if(!description)throw Error('Wpisz opis rozliczenia.');return{id:id(l.id),description,kind:l.kind,direction:l.direction,amount:l.amount};});
  const meters:MeterReading[]=array(c.meters,20).map(m=>{const reading=(n:unknown)=>{if(n===null)return null;if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>1e12)throw Error('Popraw stan licznika.');return n;};const start=reading(m.start),end=reading(m.end),name=text(m.name,100);if(!name||start!==null&&end!==null&&end<start)throw Error('Popraw nazwę lub odczyty licznika. Przy wymianie licznika dodaj osobny wpis.');return{id:id(m.id),name,unit:text(m.unit,20),start,end};});
  if(new Set(lines.map(l=>l.id)).size!==lines.length||new Set(meters.map(m=>m.id)).size!==meters.length)throw Error('Powtórzona pozycja rozliczenia.');
  return{id:c.id,leaseId:c.leaseId,endDate,date,status:c.status,notes:text(c.notes,5000),lines,meters,fileIds:[...new Set(array(c.fileIds,8).map(id))]};
 });
}
export function leaseCloseout(r:Rental,c:Closeout){
 const lease=r.leases.find(l=>l.id===c.leaseId);if(!lease)throw Error('Nie znaleziono umowy.');
 const charges=r.charges.filter(x=>x.leaseId===c.leaseId&&x.period>=lease.start.slice(0,7)&&x.period<=c.endDate.slice(0,7));
 const chargeIds=new Set(charges.map(x=>x.id)),payments=r.payments.filter(p=>chargeIds.has(p.chargeId)&&p.date<=c.date);
 const due=charges.reduce((s,x)=>s+x.amount,0),received=payments.reduce((s,x)=>s+x.amount,0);
 const deposits=r.deposits.filter(d=>d.leaseId===c.leaseId&&d.date<=c.date),depositIn=deposits.filter(d=>d.kind==='in').reduce((s,d)=>s+d.amount,0),depositOut=deposits.filter(d=>d.kind==='out').reduce((s,d)=>s+d.amount,0),previousDeductions=deposits.filter(d=>d.kind==='deduction').reduce((s,d)=>s+d.amount,0);
 const availableDeposit=depositIn-depositOut-previousDeductions;
 const additions=c.lines.reduce((s,l)=>s+(l.direction==='debit'?l.amount:-l.amount),0);
 const balance=availableDeposit+received-due-additions;
 const missing:string[]=[];let month=lease.start.slice(0,7);for(let n=0;month<=c.endDate.slice(0,7)&&n<3600;n++){
  const expected=leaseMonth({...lease,end:c.endDate},month);for(const kind of ['rent','fees'] as const)if(expected[kind]>0&&!charges.some(x=>x.period===month&&x.kind===kind))missing.push(`${month} — ${kind==='rent'?'czynsz':'opłaty'}`);
  const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);month=d.toISOString().slice(0,7);
 }
 return{lease,charges,payments,due,received,arrears:Math.max(0,due-received),overpayment:Math.max(0,received-due),depositIn,depositOut,previousDeductions,availableDeposit,additions,balance,refund:Math.max(0,balance),toPay:Math.max(0,-balance),missing};
}
export function validateFinalCloseouts(r:Rental){for(const c of r.closeouts??[])if(c.status==='final'){
 const t=leaseCloseout(r,c);if(t.lease.end!==c.endDate)throw Error('Data końca umowy musi być zgodna z rozliczeniem końcowym.');if(t.missing.length)throw Error('Przed końcowym rozliczeniem uzupełnij należności: '+t.missing.slice(0,6).join(', '));
}}
