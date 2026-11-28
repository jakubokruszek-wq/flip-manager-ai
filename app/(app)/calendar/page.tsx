import { CalendarPage } from '@/features/calendar/calendar-page';
export const metadata = { title: 'Kalendarz' };
export default async function Page({searchParams}:{searchParams:Promise<{google?:string|string[]}>}) {
  const query=await searchParams;
  return <CalendarPage connectionResult={typeof query.google==='string'?query.google:undefined} />;
}
