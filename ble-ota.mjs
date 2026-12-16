import {requireFirmware} from './firmware-version.mjs?v=1.15.0';
export const OTA_UUIDS=Object.freeze({advertised:'c0de0001-1210-4000-8000-000000000006',
 service:'c0de0010-1210-4000-8000-000000000006',control:'c0de0011-1210-4000-8000-000000000006',
 data:'c0de0012-1210-4000-8000-000000000006',status:'c0de0013-1210-4000-8000-000000000006',
 info:'c0de0015-1210-4000-8000-000000000006'});
export const OTA_ERRORS=['无错误','旧鉴权错误，请使用USB更新固件','旧鉴权错误，请使用USB更新固件','命令或队列错误','请断开App和爪印连接','镜像尺寸/状态错误','数据偏移不一致','Flash读写失败','SHA-256不一致','固件镜像无效或芯片不符','30秒无操作超时','连接已断开','内部错误','需先重启预擦除备用分区','电量必须大于50%；请充电，或明确关闭电量门槛后重新开始'];
export function status(view){
 if(view.byteLength!==20||view.getUint8(0)!==3)throw Error('仅支持 C6 DGBT config-13 至 18 的 BLE OTA 3');
 return {protocol:view.getUint8(0),state:view.getUint8(1),error:view.getUint8(2),authenticated:!!view.getUint8(3),received:view.getUint32(4,true),
 total:view.getUint32(8,true),payload:view.getUint16(12,true),running:view.getUint8(14),target:view.getUint8(15),sequence:view.getUint32(16,true)};
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export class BleOta {
 constructor(chars){this.chars=chars;this.cancelled=false;this.ready=false;}
 async read(){const r=status(await this.chars.status.readValue());if(r.error)throw Error(OTA_ERRORS[r.error]||`OTA错误${r.error}`);return r;}
 async wait(predicate,timeout=20000,afterSequence=null){const end=Date.now()+timeout;while(Date.now()<end){const r=status(await this.chars.status.readValue());
  if(afterSequence===null||r.sequence!==afterSequence){if(r.error)throw Error(OTA_ERRORS[r.error]||`OTA错误${r.error}`);if(predicate(r))return r;}
  await sleep(15);}throw Error('OTA应答超时，不自动重发数据');}
 async command(text,expected){const before=status(await this.chars.status.readValue());
  const bytes=new TextEncoder().encode(text+'\n');for(let i=0;i<bytes.length;i+=20)await this.chars.control.writeValueWithResponse(bytes.slice(i,i+20));
  return await this.wait(r=>expected===undefined||r.state===expected,20000,before.sequence);
 }
 async inspect(pkg){
  const app=pkg.parts[0];
  const raw=new TextDecoder().decode(await this.chars.info.readValue());
  if(!raw.startsWith('{'))throw Error('蓝牙调参未启用，请先通过 USB 启用并保存');
  const info=JSON.parse(raw);
  requireFirmware(info.firmware);
  requireFirmware(pkg.version);
  if(info.ota_protocol!==3)throw Error('仅支持 BLE OTA 3');
  if(!Number.isInteger(info.slot_size)||info.slot_size<app.size)throw Error('应用分区不足或无效');
  return info;
 }
 async authorize(pkg,options={requireBattery:true,clearParameters:false}){
  this.ready=false;this.cancelled=false;this.pkg=null;const app=pkg.parts[0];
  const info=await this.inspect(pkg);
  await this.command('HELLO',1);
  await this.command(`OPTIONS ${Number(options.requireBattery!==false)} ${Number(!!options.clearParameters)}`,1);
  await this.command(`PLAN ${app.size} ${app.sha256}`,3);
  this.pkg=pkg;return info;
 }
 async prepare(){if(!this.pkg)throw Error('请先连接检查');await this.command('PREPARE',8);this.ready=false;}
 async upload(progress=()=>{}){
  if(!this.pkg)throw Error('请先连接并完成升级检查');
  this.ready=false;this.cancelled=false;let r=await this.command('START',4);
  const bytes=this.pkg.parts[0].bytes;
  if(r.payload<16||r.payload>240)throw Error('设备报告的分包大小无效');
  try{
   while(r.received<bytes.length){
    if(this.cancelled)await this.checkCancelled();
    const offset=r.received,n=Math.min(r.payload,bytes.length-offset),packet=new Uint8Array(n+4);
    new DataView(packet.buffer).setUint32(0,offset,true);packet.set(bytes.subarray(offset,offset+n),4);
    await this.chars.data.writeValueWithResponse(packet);
    r=await this.wait(x=>x.received===offset+n);progress(r.received,bytes.length);
   }
   await this.checkCancelled();
   await this.command('END',5);
   await this.checkCancelled();
   this.ready=true;
  }catch(e){this.ready=false;throw e;}
 }
 cancel(){this.cancelled=true;}
 async release(){
  await this.command('CANCEL',0);
  this.ready=false;this.pkg=null;
 }
 async checkCancelled(){
  if(!this.cancelled)return;
  await this.release();throw Error('已取消，未切换启动分区');
 }
 async reboot(){
  if(!this.ready)throw Error('镜像尚未通过设备校验');
  this.ready=false;
  if((await this.read()).state!==5)throw Error('校验会话已失效，请重新连接检查');
  await this.command('REBOOT',7);this.pkg=null;
 }
}
