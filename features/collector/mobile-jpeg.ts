import sharp from "sharp";
import { MobileInputError } from "./facebook-mobile";

/** Decode actual pixels before storage. A fabricated JPEG header is not a photo. */
export async function verifyMobileJpeg(bytes:Buffer):Promise<void>{
  await inspectMobileJpeg(bytes);
}

/** The native text preview has a 16px dark caption band. Conservatively keep
 * captioned thumbnails out of photographic matching; the image itself stays
 * visible and retained. This never changes sale qualification or ownership. */
export async function inspectMobileJpeg(bytes:Buffer):Promise<{textPreview:boolean}>{
  try{
    if(bytes.length>96*1024||bytes.length<5||bytes[0]!==0xff||bytes[1]!==0xd8)throw new Error();
    const {data,info}=await sharp(bytes,{limitInputPixels:192*144,failOn:"warning"}).removeAlpha().raw().toBuffer({resolveWithObject:true});
    if(info.width<1||info.width>192||info.height<1||info.height>144)throw new Error();
    if(info.width<120||info.height<17)return{textPreview:false};
    let dark=0,light=0,bottomDark=0,edgeDark=0;
    for(let y=info.height-16;y<info.height;y++)for(let x=0;x<info.width;x++){
      const offset=(y*info.width+x)*info.channels;
      const channels=info.channels===1?[data[offset]]:[data[offset],data[offset+1],data[offset+2]];
      const isDark=channels.every(v=>v<60);if(isDark)dark++;
      if(channels.every(v=>v>140))light++;
      if(y>=info.height-2&&isDark)bottomDark++;
      if((x<2||x>=info.width-2)&&isDark)edgeDark++;
    }
    const pixels=info.width*16;
    return{textPreview:dark/pixels>=.60&&light/pixels>=.008&&light/pixels<=.20&&bottomDark/(info.width*2)>=.90&&edgeDark/64>=.80};
  }catch{throw new MobileInputError("INVALID_MOBILE_JPEG");}
}

/** Separate path namespace is deliberately not accepted as a property-photo
 * fingerprint by visual-reposts. Public images and ordinary uploads are unchanged. */
export function mobilePhotoStoragePath(device:string,postId:string,hash:string,textPreview:boolean){
  return `${textPreview?'android-text':'android'}/${device}/${postId}/${hash}.jpg`;
}
