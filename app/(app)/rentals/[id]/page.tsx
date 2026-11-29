import {RentalsPage} from '@/features/rentals/rentals-page';
export const metadata={title:'Mieszkanie na wynajem'};
export default async function Page({params}:{params:Promise<{id:string}>}){const{id}=await params;return <RentalsPage key={id} initialId={id}/>;}
