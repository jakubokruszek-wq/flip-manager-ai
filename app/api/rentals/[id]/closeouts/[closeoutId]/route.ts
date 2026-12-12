import sharp from "sharp";
import {requireOperator,operatorAuthorizationResponse} from '@/features/auth/operator';
import {rentalAccess,rentalError,UUID} from '@/features/rentals/server';
import {parseRental} from '@/features/rentals/model';
import {closeoutDocument} from '@/features/rentals/closeout-document';
import {PRIVATE_BUCKET} from '@/features/property-workspace/files';
export async function GET(request:Request,{params}:{params:Promise<{id:string;closeoutId:string}>}){
 let actor;try{actor=await requireOperator();}catch(e){return operatorAuthorizationResponse(e);}
 try{const {id,closeoutId}=await params;if(!UUID.test(closeoutId))return new Response('Nie znaleziono rozliczenia.',{status:404});
 const {db,record,operator}=await rentalAccess(id,actor),data=parseRental(record.data),c=data.closeouts?.find(c=>c.id===closeoutId);if(!c)return new Response('Nie znaleziono rozliczenia.',{status:404});
 const files:{name:string;image?:string}[]=[];if(c.fileIds.length){const result=await db.from('rental_files').select('id,name,mime,path,size').eq('rental_id',id).eq('owner_id',operator.id).in('id',c.fileIds);if(result.error||result.data?.length!==c.fileIds.length)throw Error('Nie udało się odczytać załączników.');for(const f of result.data){let image:string|undefined;if(['image/jpeg','image/png','image/webp'].includes(f.mime)){const object=await db.storage.from(PRIVATE_BUCKET).download(f.path);if(object.error||!object.data)throw Error('Nie udało się pobrać zdjęcia.');const bytes=Buffer.from(await object.data.arrayBuffer());if(bytes.length>12*1024*1024)throw Error('Zdjęcie jest za duże.');const preview=await sharp(bytes,{limitInputPixels:40_000_000}).rotate().resize({width:1400,height:1400,fit:'inside',withoutEnlargement:true}).jpeg({quality:78}).toBuffer();image=`data:image/jpeg;base64,${preview.toString('base64')}`;}files.push({name:f.name,...(image?{image}:{})});}}
 const download=new URL(request.url).searchParams.get('download')==='1';return new Response(closeoutDocument(data,c,files),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Content-Disposition':`${download?'attachment':'inline'}; filename="rozliczenie-najmu-${c.date}.html"`,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}});
 }catch(e){return rentalError(e);}
}
