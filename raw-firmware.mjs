import {requireFirmware} from './firmware-version.mjs?v=1.15.0';
import {parsePackage,sha256,PACKAGE_LIMIT} from './firmware-package.mjs?v=1.15.0';
export const APP_LIMIT=0x140000;
const targets={production:'esp32c6_dgbt',held_key_bench:'esp32c6_dgbt_held'};
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
// MD5 is only the esptool transport checksum, never authentication.
export function md5(bytes){
 const length=Math.ceil((bytes.length+9)/64)*64,b=new Uint8Array(length);b.set(bytes);b[bytes.length]=0x80;
 const view=new DataView(b.buffer);view.setUint32(length-8,(bytes.length*8)>>>0,true);view.setUint32(length-4,Math.floor(bytes.length/0x20000000),true);
 const shifts=[[7,12,17,22],[5,9,14,20],[4,11,16,23],[6,10,15,21]],state=[0x67452301,0xefcdab89,0x98badcfe,0x10325476];
 const k=Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*2**32)>>>0);
 for(let base=0;base<length;base+=64){
  let [a,c1,c2,d]=state;
  for(let i=0;i<64;i++){
   let f,g;
   if(i<16){f=(c1&c2)|(~c1&d);g=i;}
   else if(i<32){f=(d&c1)|(~d&c2);g=(5*i+1)%16;}
   else if(i<48){f=c1^c2^d;g=(3*i+5)%16;}
   else{f=c2^(c1|~d);g=(7*i)%16;}
   const n=(a+f+k[i]+view.getUint32(base+g*4,true))>>>0,s=shifts[i>>4][i%4];
   const next=(c1+((n<<s)|(n>>>(32-s))))>>>0;a=d;d=c2;c2=c1;c1=next;
  }
  [a,c1,c2,d].forEach((v,i)=>state[i]=(state[i]+v)>>>0);
 }
 const out=new Uint8Array(16),o=new DataView(out.buffer);state.forEach((v,i)=>o.setUint32(i*4,v,true));return hex(out);
}
function base64(bytes){let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(text);}
export async function validateEspImage(input,{application=true,limit=APP_LIMIT}={}){
 const bytes=input instanceof ArrayBuffer?new Uint8Array(input.slice(0)):new Uint8Array(input);
 if(bytes[0]===0x7f&&bytes[1]===0x45&&bytes[2]===0x4c&&bytes[3]===0x46)throw Error('这是ELF文件，请选择应用firmware.bin');
 if(bytes.length<256||bytes.length>limit||bytes.length%16)throw Error('BIN大小无效；不接受整片合并镜像');
 if(bytes[0]!==0xe9||bytes[12]!==13||bytes[13]!==0)throw Error('不是ESP32-C6应用镜像');
 const view=new DataView(bytes.buffer),count=bytes[1];
 if(count<1||count>16||(application&&view.getUint32(32,true)!==0xabcd5432))throw Error('缺少应用描述信息；不要选择bootloader、分区表或整片BIN');
 let offset=24,checksum=0xef;
 for(let i=0;i<count;i++){
  if(offset+8>bytes.length)throw Error('BIN段头被截断');
  const size=view.getUint32(offset+4,true);offset+=8;
  if(size%4||size>bytes.length-offset)throw Error('BIN段长度无效或文件被截断');
  for(const value of bytes.subarray(offset,offset+size))checksum^=value;
  offset+=size;
 }
 const checkAt=offset|15;
 if(checkAt>=bytes.length||bytes[checkAt]!==checksum)throw Error('BIN内部校验失败');
 // Require the standard hashed, unsigned ESP-IDF application output used here.
 if(bytes[23]!==1||checkAt+33!==bytes.length)throw Error('需要带SHA-256的原始应用BIN；不支持合并、签名或额外拼接数据');
 if(await sha256(bytes.subarray(0,checkAt+1))!==hex(bytes.subarray(checkAt+1)))throw Error('BIN内部SHA-256校验失败');
 return bytes;
}
export async function parseRawBin(input){
 const bytes=await validateEspImage(input);
 const versions=[...new Set(new TextDecoder('latin1').decode(bytes).match(/20\d{2}-\d{2}-\d{2}-(?:full|bench)-c6dgbt-config-\d+-ble[\d.]+-dglab[\d.]+(?=\0)/g)||[])];
 if(versions.length!==1)throw Error('无法唯一识别DOGOLAB C6可配置固件版本；不接受其他项目BIN');
 requireFirmware(versions[0]);
 const version=versions[0],mode=version.includes('-full-')?'production':'held_key_bench';
 return {format:'dogolab-c6-dgbt-app',schema:1,chip:'ESP32-C6',mode,target:targets[mode],version,
  parts:[{name:'application',offset:0x10000,size:bytes.length,sha256:await sha256(bytes),md5:md5(bytes),bytes}]};
}
export function packageDocument(pkg){
 if(pkg?.format!=='dogolab-c6-dgbt-usb'||pkg.parts?.length!==2)throw Error('生成通用升级JSON需要匹配的完整升级包模板');
 const p={};for(const key of ['format','schema','chip','mode','target','version','partition_md5','partition_sha256','bootloader_md5','bootloader_size'])p[key]=pkg[key];
 p.parts=pkg.parts.map(x=>({name:x.name,offset:x.offset,size:x.size,sha256:x.sha256,md5:x.md5,data:base64(x.bytes)}));return p;
}
export async function buildPackageFromBin(input,templateText){
 const [raw,template]=await Promise.all([parseRawBin(input),parsePackage(templateText)]);
 const pkg={...template,mode:raw.mode,target:raw.target,version:raw.version,parts:[raw.parts[0],template.parts[1]]};
 pkg.parts[1]={...pkg.parts[1],md5:md5(pkg.parts[1].bytes)};
 return parsePackage(JSON.stringify(packageDocument(pkg)));
}
export function downloadFirmwareJson(pkg){
 const blob=new Blob([JSON.stringify(packageDocument(pkg),null,2)+'\n'],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=pkg.version+'.dogolab-fw.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function readFirmwareFile(file){
 if(file.size>PACKAGE_LIMIT)throw Error('固件文件过大');
 if(/\.bin$/i.test(file.name))return parseRawBin(new Uint8Array(await file.arrayBuffer()));
 if(/\.elf$/i.test(file.name))throw Error('ELF不是本页升级格式，请选择firmware.bin');
 const pkg=await parsePackage(await file.text());
 for(const part of pkg.parts)if(md5(part.bytes)!==part.md5)throw Error('区段 MD5 不匹配');
 const identity=await parseRawBin(pkg.parts[0].bytes);
 if(identity.version!==pkg.version||identity.mode!==pkg.mode)throw Error('应用镜像与升级包目标不一致');
 return pkg;
}
