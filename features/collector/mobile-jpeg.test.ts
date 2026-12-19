import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {verifyMobileJpeg,inspectMobileJpeg,mobilePhotoStoragePath} from "./mobile-jpeg.ts";
test("a real JPEG graphic containing text counts as a stored offer image",async()=>{
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="192" height="144"><rect width="192" height="144" fill="white"/><text x="8" y="60" font-size="15">SPRZEDAM MIESZKANIE</text><text x="8" y="95">42 m2, 430000 zl</text></svg>');
  await verifyMobileJpeg(await sharp(svg).jpeg().toBuffer());
});
test("native caption bands are retained as image previews but excluded from the photographic storage namespace",async()=>{
  for(const height of [36,144]){
    const body=height-16;
    const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="192" height="${height}"><rect width="192" height="${height}" fill="white"/><text x="5" y="12" font-size="10">SPRZEDAM MIESZKANIE 37m2</text><rect y="${body}" width="192" height="16" fill="#181818"/><text x="96" y="${body+12}" text-anchor="middle" fill="white" font-size="11">Zrzut ogłoszenia</text></svg>`);
    const jpeg=await sharp(svg).jpeg({quality:72}).toBuffer();
    assert.equal((await inspectMobileJpeg(jpeg)).textPreview,true);
    await verifyMobileJpeg(jpeg);
  }
  const photo=await sharp({create:{width:192,height:144,channels:3,background:'#1080e0'}}).jpeg().toBuffer();
  assert.equal((await inspectMobileJpeg(photo)).textPreview,false);
  assert.equal(mobilePhotoStoragePath('device','post','hash',true),'android-text/device/post/hash.jpg');
  assert.equal(mobilePhotoStoragePath('device','post','hash',false),'android/device/post/hash.jpg');
});
test("dark scenes and a blank border alone are not mistaken for an explicit text caption",async()=>{
  for(const fill of ['#181818','white']){
    const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="192" height="144"><rect width="192" height="144" fill="${fill}"/><rect y="128" width="192" height="16" fill="#181818"/></svg>`);
    assert.equal((await inspectMobileJpeg(await sharp(svg).jpeg().toBuffer())).textPreview,false);
  }
});
test("JPEG-looking garbage and oversized images cannot satisfy the one-photo requirement",async()=>{
  const fake=Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,0,144,0,192,1,1,0x11,0,0xff,0xd9]);
  await assert.rejects(()=>verifyMobileJpeg(fake));
  const large=await sharp({create:{width:1080,height:1920,channels:3,background:'white'}}).jpeg().toBuffer();
  await assert.rejects(()=>verifyMobileJpeg(large));
});
