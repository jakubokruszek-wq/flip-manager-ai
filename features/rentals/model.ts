export const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const expenseKinds={purchase:'Zakup i formalności',renovation:'Remont',furnishing:'Wyposażenie',operating:'Opłaty i utrzymanie',tax:'Podatki',finance:'Kredyt i finansowanie'} as const;
export type Lease={id:string;tenant:string;contact:string;start:string;end:string;rent:number;fees:number;dueDay:number;deposit:number;notes:string};
export type Renovation={id:string;name:string;start:string;end:string;notes:string};
export type Expense={id:string;date:string;description:string;amount:number;kind:keyof typeof expenseKinds;paid:boolean;renovationId:string|null};
export type Charge={id:string;leaseId:string;period:string;dueDate:string;kind:'rent'|'fees';amount:number;description:string};
export type Payment={id:string;chargeId:string;date:string;amount:number;notes:string};
export type Deposit={id:string;leaseId:string;date:string;kind:'in'|'out'|'deduction';amount:number;notes:string};
export type Rental={schema:1;name:string;address:string;area:number|null;purchasePrice:number|null;purchaseDate:string;status:'vacant'|'occupied'|'renovation'|'archived';notes:string;leases:Lease[];renovations:Renovation[];expenses:Expense[];charges:Charge[];payments:Payment[];deposits:Deposit[]};
export type RentalRecord={id:string;version:number;data:Rental;updated_at:string;coverUrl?:string|null};
export type RentalFile={id:string;name:string;category:string;mime:string;url:string|null;renovation_id:string|null;created_at:string};
export const fileKinds={viewing:'Mieszkanie',before:'Przed remontem',during:'W trakcie remontu',after:'Po remoncie',deed:'Umowy i protokoły',invoice:'Faktury',document:'Inne dokumenty'};
export function emptyRental():Rental{return{schema:1,name:'',address:'',area:null,purchasePrice:null,purchaseDate:'',status:'vacant',notes:'',leases:[],renovations:[],expenses:[],charges:[],payments:[],deposits:[]};}
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function money(value:number|null){return value===null?'—':new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(value/100);}
export function amount(text:string):number{const s=text.replace(/\s/g,'').replace(',','.');if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('Wpisz poprawną kwotę, np. 2500,50.');const [a,b='']=s.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n>100_000_000_000)throw Error('Kwota jest za duża.');return n;}
export function isoDate(value:unknown,optional=false):string{if(optional&&value==='')return '';if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>'2199-12-31'||!Number.isFinite(Date.parse(value+'T12:00:00Z'))||new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value)throw Error('Wpisz prawidłową datę.');return value;}
export function parseRental(input:unknown):Rental{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Nieprawidłowe dane mieszkania.');const v=input as Rental;
 const text=(x:unknown,max=200,required=false)=>{if(typeof x!=='string'||x.length>max||required&&!x.trim())throw Error('Uzupełnij nazwę i poprawne pola tekstowe.');return x.trim();};
 const cents=(n:unknown)=>{if(!Number.isSafeInteger(n)||Number(n)<0||Number(n)>100_000_000_000)throw Error('Nieprawidłowa kwota.');return n as number;};
 const id=(x:unknown)=>{if(typeof x!=='string'||!UUID.test(x))throw Error('Nieprawidłowy identyfikator wpisu.');return x;};
 const rows=<T extends {id:string}>(x:unknown,parse:(r:T)=>T):T[]=>{if(!Array.isArray(x)||x.length>1500)throw Error('Za dużo wpisów.');const out=x.map(r=>parse(r));if(new Set(out.map(r=>r.id)).size!==out.length)throw Error('Powtórzony identyfikator wpisu.');return out;};
 if(v.schema!==1||!['vacant','occupied','renovation','archived'].includes(v.status))throw Error('Nieprawidłowy status mieszkania.');
 if(v.area!==null&&(typeof v.area!=='number'||!Number.isFinite(v.area)||v.area<=0||v.area>10000))throw Error('Nieprawidłowy metraż.');
 const leases=rows<Lease>(v.leases,r=>{if(!Number.isInteger(r.dueDay)||r.dueDay<1||r.dueDay>28)throw Error('Dzień płatności: od 1 do 28.');const start=isoDate(r.start),end=isoDate(r.end,true);if(end&&end<start)throw Error('Koniec najmu musi być po początku.');return{id:id(r.id),tenant:text(r.tenant,200,true),contact:text(r.contact,300),start,end,rent:cents(r.rent),fees:cents(r.fees),dueDay:r.dueDay,deposit:cents(r.deposit),notes:text(r.notes,4000)};});
 const sorted=[...leases].sort((a,b)=>a.start.localeCompare(b.start));for(let i=1;i<sorted.length;i++)if(!sorted[i-1].end||sorted[i].start<=sorted[i-1].end)throw Error('Okresy najmu nie mogą na siebie nachodzić.');
 const renovations=rows<Renovation>(v.renovations,r=>{const start=isoDate(r.start),end=isoDate(r.end,true);if(end&&end<start)throw Error('Popraw daty remontu.');return{id:id(r.id),name:text(r.name,200,true),start,end,notes:text(r.notes,4000)};});
 const ref=(value:string,items:{id:string}[])=>{id(value);if(!items.some(x=>x.id===value))throw Error('Wpis odwołuje się do nieistniejącego najmu lub remontu.');return value;};
 const expenses=rows<Expense>(v.expenses,r=>{if(!Object.hasOwn(expenseKinds,r.kind)||typeof r.paid!=='boolean')throw Error('Nieprawidłowy wydatek.');return{id:id(r.id),date:isoDate(r.date),description:text(r.description,300,true),amount:cents(r.amount),kind:r.kind,paid:r.paid,renovationId:r.renovationId===null?null:ref(r.renovationId,renovations)};});
 const charges=rows<Charge>(v.charges,r=>{if(!['rent','fees'].includes(r.kind)||!/^\d{4}-\d{2}$/.test(r.period))throw Error('Nieprawidłowa należność.');isoDate(r.period+'-01');return{id:id(r.id),leaseId:ref(r.leaseId,leases),period:r.period,dueDate:isoDate(r.dueDate),kind:r.kind,amount:cents(r.amount),description:text(r.description,300)};});
 const payments=rows<Payment>(v.payments,r=>({id:id(r.id),chargeId:ref(r.chargeId,charges),date:isoDate(r.date),amount:cents(r.amount),notes:text(r.notes,1000)}));
 const deposits=rows<Deposit>(v.deposits,r=>{if(!['in','out','deduction'].includes(r.kind))throw Error('Nieprawidłowy ruch kaucji.');return{id:id(r.id),leaseId:ref(r.leaseId,leases),date:isoDate(r.date),kind:r.kind,amount:cents(r.amount),notes:text(r.notes,1000)};});
 for(const lease of leases){const moves=deposits.filter(d=>d.leaseId===lease.id).sort((a,b)=>a.date.localeCompare(b.date));let balance=0;for(const move of moves){balance+=move.kind==='in'?move.amount:-move.amount;if(balance<0)throw Error('Zwrot i potrącenia nie mogą przekraczać otrzymanej kaucji.');}}
 return{schema:1,name:text(v.name,200,true),address:text(v.address,300),area:v.area,purchasePrice:v.purchasePrice===null?null:cents(v.purchasePrice),purchaseDate:isoDate(v.purchaseDate,true),status:v.status,notes:text(v.notes,10000),leases,renovations,expenses,charges,payments,deposits};
}
export function chargeBalance(r:Rental,c:Charge,asOf=today()){const paid=r.payments.filter(p=>p.chargeId===c.id&&p.date<=asOf).reduce((s,p)=>s+p.amount,0);return{paid,remaining:Math.max(0,c.amount-paid),credit:Math.max(0,paid-c.amount)};}
export function rentalTotals(r:Rental,month=today().slice(0,7),asOf=today()){
 const paid=r.payments.filter(p=>p.date<=asOf&&p.date.startsWith(month));const rent=paid.filter(p=>r.charges.find(c=>c.id===p.chargeId)?.kind==='rent').reduce((s,p)=>s+p.amount,0);const fees=paid.filter(p=>r.charges.find(c=>c.id===p.chargeId)?.kind==='fees').reduce((s,p)=>s+p.amount,0);
 const running=r.expenses.filter(e=>e.paid&&e.date<=asOf&&e.date.startsWith(month)&&['operating','tax','finance'].includes(e.kind)).reduce((s,e)=>s+e.amount,0);
 const invested=r.purchasePrice===null?null:r.purchasePrice+r.expenses.filter(e=>e.paid&&e.date<=asOf&&['purchase','renovation','furnishing'].includes(e.kind)).reduce((s,e)=>s+e.amount,0);
 const arrears=r.charges.filter(c=>c.dueDate<asOf).reduce((s,c)=>s+chargeBalance(r,c,asOf).remaining,0);const deposits=r.deposits.filter(d=>d.date<=asOf).reduce((s,d)=>s+(d.kind==='in'?d.amount:-d.amount),0);
 return{rent,fees,running,cash:rent+fees-running,invested,arrears,deposits,unpaidExpenses:r.expenses.filter(e=>!e.paid).reduce((s,e)=>s+e.amount,0)};
}
export function monthCharges(r:Rental,leaseId:string,month:string):Charge[]{isoDate(month+'-01');const l=r.leases.find(x=>x.id===leaseId);if(!l)throw Error('Wybierz najem.');const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);if(l.start>last||l.end&&l.end<month+'-01')throw Error('Umowa nie obejmuje tego miesiąca.');return(['rent','fees'] as const).filter(kind=>!r.charges.some(c=>c.leaseId===leaseId&&c.period===month&&c.kind===kind)).map(kind=>({id:crypto.randomUUID(),leaseId,period:month,dueDate:month+'-'+String(l.dueDay).padStart(2,'0'),kind,amount:kind==='rent'?l.rent:l.fees,description:kind==='rent'?'Czynsz najmu':'Administracja i media'})).filter(c=>c.amount>0);}

export function rentalStatus(r:Rental,asOf=today()):Rental['status'] {if(r.status==='archived'||r.status==='renovation'||!r.leases.length)return r.status;return r.leases.some(l=>l.start<=asOf&&(!l.end||l.end>=asOf))?'occupied':'vacant';}
