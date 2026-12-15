import Link from 'next/link';
import {readWorkspace} from '@/features/property-workspace/server';
import {isInvestment} from '@/features/property-workspace/model';
import {InvestmentReportView} from '@/features/property-workspace/investment-report';
import {ReportPrintButton} from '@/features/property-workspace/report-print';
import {notFound} from 'next/navigation';
export const dynamic = 'force-dynamic';
export const metadata = {title:'Podsumowanie inwestycji',robots:{index:false,follow:false}};
export default async function Page({params}: {params: Promise<{id:string}>}) {
  const {id} = await params, initial = await readWorkspace(id);
  if (!isInvestment(initial.data.stage)) notFound();
  return <main className="mx-auto max-w-4xl p-3 sm:p-6 print:max-w-none print:p-0"><div className="ir-no-print mb-6 space-y-3"><Link className="inline-block min-h-11 text-primary underline" href={`/investments/${id}`}>← Wróć do inwestycji</Link><h1 className="text-2xl font-bold">Podsumowanie inwestycji</h1><p className="text-sm text-muted-foreground">Raport na podstawie zapisanych danych. W oknie drukowania wybierz „Zapisz jako PDF”. Sprawdź zdjęcia i kompletność kosztów przed udostępnieniem.</p><ReportPrintButton/></div><InvestmentReportView data={initial.data} property={initial.property} files={initial.files}/></main>;
}
