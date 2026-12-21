import { SmsPage } from "@/features/sms/sms-page";
export const metadata = { title: "Rozmowy SMS" };
export default async function Page({searchParams}:{searchParams:Promise<{listing?:string;new?:string;topic?:string}>}) {
  const query=await searchParams;
  const listing=typeof query.listing==="string"?query.listing:undefined;
  const topic=typeof query.topic==="string"?query.topic.slice(0,200):"";
  return <SmsPage key={`${listing??"manual"}:${query.new??"existing"}:${topic}`} listingId={listing} startNew={query.new==="1"} initialTopic={topic}/>;
}
