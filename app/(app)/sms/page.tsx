import { SmsPage } from "@/features/sms/sms-page";
export const metadata = { title: "Rozmowy SMS" };
export default async function Page({searchParams}:{searchParams:Promise<{listing?:string}>}) {
  const {listing}=await searchParams;
  return <SmsPage listingId={typeof listing==="string"?listing:undefined}/>;
}
