import {requireFirmware} from './firmware-version.mjs?v=1.15.0';
export const PACKAGE_LIMIT=2_000_000;
const hex=(s,n)=>typeof s==='string'&&new RegExp(`^[0-9a-f]{${n}}$`).test(s);
const fail=message=>{throw Error(message);};
export async function sha256(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function parsePackage(text){
  if(typeof text!=='string'||text.length>PACKAGE_LIMIT)fail('升级包过大');
  let p;try{p=JSON.parse(text);}catch{fail('不是有效的 DOGOLAB 升级包 JSON');}
  if(p?.format==='dogolab-c6-dgbt-factory')fail('这是完整首刷包，请进入“新设备／空芯片首次烧录”；当前升级模式不会整片擦除');
  if(p?.format!=='dogolab-c6-dgbt-usb'||p.schema!==1||p.chip!=='ESP32-C6')fail('升级包类型不兼容，仅支持 DOGOLAB C6');
  const targets={production:'esp32c6_dgbt',held_key_bench:'esp32c6_dgbt_held'};
  if(!Object.hasOwn(targets,p.mode)||p.target!==targets[p.mode])fail('正式/测试目标信息不一致');
  const flavor=p.mode==='production'?'full':'bench';
  requireFirmware(p.version,flavor);
  if(!hex(p.partition_md5,32)||!hex(p.partition_sha256,64))fail('缺少分区校验值');
  if(!hex(p.bootloader_md5,32)||!Number.isInteger(p.bootloader_size)||p.bootloader_size<4096||p.bootloader_size>0x8000)fail('缺少启动程序兼容性信息');
  if(!Array.isArray(p.parts)||p.parts.length!==2)fail('升级包必须只有应用和启动选择两个区段');
  const parts=[];
  for(let i=0;i<2;i++){
    const x=p.parts[i],app=i===0;
    if(!x||x.name!==(app?'application':'ota-selector')||x.offset!==(app?0x10000:0xe000))fail('禁止写入未知地址或参数区');
    if(!Number.isInteger(x.size)||(app?(x.size<256||x.size>0x140000||x.size%4!==0):x.size!==8192))fail('区段大小不正确');
    if(!hex(x.sha256,64)||!hex(x.md5,32)||typeof x.data!=='string'||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(x.data))fail('区段编码/校验字段错误');
    let bytes;try{bytes=Uint8Array.from(atob(x.data),c=>c.charCodeAt(0));}catch{fail('Base64 编码错误');}
    if(bytes.length!==x.size||await sha256(bytes)!==x.sha256)fail('升级包 SHA-256 校验失败');
    if(!app&&x.sha256!=='f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0')fail('不支持的启动选择信息');
    if(app){
      if(bytes[0]!==0xe9||bytes[12]!==13||bytes[13]!==0)fail('应用不是 ESP32-C6 镜像');
      if(!new TextDecoder('latin1').decode(bytes).includes(p.version+'\0'))fail('镜像内固件版本与包信息不一致');
    }
    parts.push({...x,bytes});
  }
  return {...p,parts};
}

export function downloadAppBin(pkg){
  if(!pkg?.parts?.[0]?.bytes)throw Error('请先选择并校验升级包');
  const url=URL.createObjectURL(new Blob([pkg.parts[0].bytes],{type:'application/octet-stream'}));
  const a=document.createElement('a');a.href=url;a.download=pkg.version+'-firmware.bin';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
