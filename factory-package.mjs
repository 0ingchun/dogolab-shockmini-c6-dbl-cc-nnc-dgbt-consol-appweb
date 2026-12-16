import {parsePackage,sha256,PACKAGE_LIMIT} from './firmware-package.mjs?v=1.14.0';
import {md5,parseRawBin,validateEspImage} from './raw-firmware.mjs?v=1.14.0';
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const expected=[['bootloader',0,4096,0x8000],['partitions',0x8000,3072,3072],['application',0x10000,256,0x140000],['ota-selector',0xe000,8192,8192]];
export const FACTORY_REGIONS=Object.freeze(expected.map(([name,offset,min,max])=>Object.freeze({name,offset,min,max})));
function base64(bytes){let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(text);}
// Same strict validator as a JSON package; never infer missing sections or offsets.
export async function buildFactoryFromBins(inputs){
 const parts=[];
 for(const {name,offset,min,max} of FACTORY_REGIONS){
  const input=inputs?.[name];
  if(!(input instanceof Uint8Array||input instanceof ArrayBuffer))throw Error(`缺少 ${name} BIN`);
  const bytes=new Uint8Array(input instanceof ArrayBuffer?input.slice(0):input);
  if(bytes.length<min||bytes.length>max)throw Error(`${name} BIN大小不符（${min}–${max} 字节）`);
  parts.push({name,offset,size:bytes.length,data:base64(bytes),sha256:await sha256(bytes),md5:md5(bytes),bytes});
 }
 const [boot,table,app]=parts,identity=await parseRawBin(app.bytes);
 const pkg={format:'dogolab-c6-dgbt-factory',schema:1,chip:'ESP32-C6',flash_bytes:0x400000,
  version:identity.version,mode:identity.mode,target:identity.target,bootloader_size:boot.size,bootloader_md5:boot.md5,
  partition_md5:table.md5,partition_sha256:table.sha256,parts};
 return parseFactoryPackage(JSON.stringify(factoryDocument(pkg)));
}
export function downloadFactoryPackage(pkg){
 const blob=new Blob([JSON.stringify(factoryDocument(pkg),null,2)+'\n'],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=pkg.version+'.dogolab-factory.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function factoryDocument(pkg){
 const p={};for(const key of ['format','schema','chip','flash_bytes','mode','target','version','partition_md5','partition_sha256','bootloader_md5','bootloader_size'])p[key]=pkg[key];
 p.parts=pkg.parts?.map(x=>{const part={};for(const k of ['name','offset','size','sha256','md5','data'])part[k]=x[k];return part;});return p;
}
export function validateFactoryTable(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const entries=[[1,2,0x9000,0x5000,'nvs'],[1,0,0xe000,0x2000,'otadata'],[0,16,0x10000,0x140000,'app0'],[0,17,0x150000,0x140000,'app1'],[1,130,0x290000,0x160000,'spiffs'],[1,3,0x3f0000,0x10000,'coredump']];
 if(bytes.length!==3072)throw Error('首刷分区表大小不符');
 entries.forEach(([type,subtype,offset,size,label],i)=>{
  const at=i*32,name=new TextDecoder().decode(bytes.subarray(at+12,at+28)).replace(/\0+$/,'');
  if(v.getUint16(at,true)!==0x50aa||bytes[at+2]!==type||bytes[at+3]!==subtype||v.getUint32(at+4,true)!==offset||v.getUint32(at+8,true)!==size||name!==label||v.getUint32(at+28,true)!==0)throw Error('首刷包分区布局不支持');
 });
 if(v.getUint16(192,true)!==0xebeb||!bytes.subarray(194,208).every(b=>b===255)||md5(bytes.subarray(0,192))!==hex(bytes.subarray(208,224))||!bytes.subarray(224).every(b=>b===255))throw Error('分区表内部MD5或结束标记不正确');
}
export async function parseFactoryPackage(text){
 if(typeof text!=='string'||text.length>PACKAGE_LIMIT)throw Error('首刷包过大');
 let p;try{p=JSON.parse(text);}catch{throw Error('不是有效的首刷包JSON');}
 if(p?.format!=='dogolab-c6-dgbt-factory'||p.schema!==1||p.chip!=='ESP32-C6'||p.flash_bytes!==0x400000)throw Error('请选择4MB DOGOLAB C6完整首刷包；普通升级JSON/应用BIN不能首刷');
 if(!Array.isArray(p.parts)||p.parts.length!==4)throw Error('首刷包必须包含启动程序、分区表、应用、启动选择四个区段');
 const parts=[];
 for(let i=0;i<4;i++){
  const x=p.parts[i],[name,offset,min,max]=expected[i];
  if(!x||x.name!==name||x.offset!==offset||!Number.isInteger(x.size)||x.size<min||x.size>max)throw Error('首刷区段地址/大小不允许');
  if(typeof x.data!=='string'||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(x.data)||!(/^[0-9a-f]{64}$/).test(x.sha256)||!(/^[0-9a-f]{32}$/).test(x.md5))throw Error('首刷包区段编码/校验字段错误');
  const bytes=Uint8Array.from(atob(x.data),c=>c.charCodeAt(0));
  if(bytes.length!==x.size||await sha256(bytes)!==x.sha256||md5(bytes)!==x.md5)throw Error(`${name}校验失败`);
  parts.push({...x,bytes});
 }
 const [boot,table,app,selector]=parts;
 if(boot.size!==p.bootloader_size||boot.md5!==p.bootloader_md5||table.md5!==p.partition_md5||table.sha256!==p.partition_sha256)throw Error('首刷包兼容性字段与真实区段不一致');
 const ordinary=await parsePackage(JSON.stringify({...p,format:'dogolab-c6-dgbt-usb',parts:[p.parts[2],p.parts[3]]}));
 const application=await parseRawBin(app.bytes);if(application.version!==ordinary.version||application.mode!==ordinary.mode)throw Error('应用身份不一致');
 await validateEspImage(boot.bytes,{application:false,limit:0x8000});
 if(boot.bytes[3]>>4!==2||app.bytes[3]>>4!==2)throw Error('启动程序/应用不是4MB配置');
 validateFactoryTable(table.bytes);
 return {...factoryDocument(p),parts};
}
