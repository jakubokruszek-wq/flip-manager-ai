import { finderReturnHref } from "@/features/flip-finder/navigation";
import { notFound } from "next/navigation";
import { InvestmentDesk } from "@/features/investment-os/components/investment-desk";
import { isTestListingId } from "@/features/investment-os/test-identity";
export const metadata = { title: "Pokój transakcji · Flip Manager" };
export default async function DealRoomPage({params, searchParams}:{params:Promise<{listingId:string}>; searchParams: Promise<{returnTo?: string}>}) {
 const {listingId}=await params;if(isTestListingId(listingId))notFound();
 const {returnTo}=await searchParams;
 const returnHref = finderReturnHref(returnTo);
 return <InvestmentDesk result={{ id: listingId }} returnHref={returnHref} room />;
}
