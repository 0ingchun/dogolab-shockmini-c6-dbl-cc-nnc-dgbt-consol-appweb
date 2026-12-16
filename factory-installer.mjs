import {parseFactoryPackage,factoryDocument} from './factory-package.mjs?v=1.15.0';
import {md5} from './raw-firmware.mjs?v=1.15.0';
export class FactoryInstaller {
 constructor(loader,notify=()=>{}){this.loader=loader;this.notify=notify;this.ready=false;this.started=false;this.verified=false;}
 async checkDevice(){
  const l=this.loader;
  if(l.chip?.CHIP_NAME!=='ESP32-C6')throw Error('芯片不是ESP32-C6，禁止首刷');
  if(l.secureDownloadMode||!l.IS_STUB)throw Error('需要普通下载模式和RAM烧录助手；不支持安全下载');
  const security=await l.getSecurityInfo(false);
  if(!Number.isInteger(security?.flags)||security.flags<0||security.flags>0xffffffff||!Number.isInteger(security.flashCryptCnt)||security.flashCryptCnt<0||security.flashCryptCnt>255)throw Error('无法确认芯片安全状态，未擦除');
  const encrypted=security.flashCryptCnt.toString(2).replace(/0/g,'').length%2===1;
  if(security.flags&5||encrypted)throw Error('芯片启用了安全启动、Flash加密或安全下载，禁止首刷');
  if(security.chipId!=null&&security.chipId!==13)throw Error('安全信息中的芯片型号不符');
  const flash=await l.detectFlashSize();if(flash!=='4MB')throw Error(`首刷包只支持4MB Flash，检测到${flash||'未知容量'}`);
  return {mac:await l.chip.readMac(l),flash};
 }
 async inspect(pkg){
  this.ready=false;this.verified=false;this.started=false;
  // Validate and own a fresh snapshot; do not trust a caller's decoded fields.
  this.pkg=await parseFactoryPackage(JSON.stringify(factoryDocument(pkg)));
  this.notify('检查芯片、安全状态和Flash容量；不要求已有分区，不擦除');
  this.info=await this.checkDevice();this.ready=true;return this.info;
 }
 async install({eraseConfirmed=false}={},progress=()=>{}){
  if(!this.ready||this.started)throw Error('请重新连接并检查首刷目标');
  if(eraseConfirmed!==true)throw Error('必须明确确认清空整片Flash');
  this.ready=false;this.started=true;this.verified=false;
  this.pkg=await parseFactoryPackage(JSON.stringify(factoryDocument(this.pkg)));
  const current=await this.checkDevice();if(current.mac!==this.info.mac)throw Error('目标芯片已改变，未擦除');
  this.notify('正在擦除整片4MB Flash：旧固件、参数、绑定、文件系统均将清除；不要断电');
  await this.loader.eraseFlash();
  const emptyHash=md5(new Uint8Array(this.pkg.flash_bytes).fill(255));
  if((await this.loader.flashMd5sum(0,this.pkg.flash_bytes)).toLowerCase()!==emptyHash)throw Error('整片擦除校验失败，未开始写入');
  for(let i=0;i<this.pkg.parts.length;i++){
   const p=this.pkg.parts[i];this.notify(`写入并校验 ${p.name} @ 0x${p.offset.toString(16)}`);
   await this.loader.writeFlash({fileArray:[{data:p.bytes,address:p.offset}],flashMode:'keep',flashFreq:'keep',flashSize:'keep',eraseAll:false,compress:true,
    calculateMD5Hash:()=>p.md5,reportProgress:(_,written,total)=>progress(i,written,total)});
   if((await this.loader.flashMd5sum(p.offset,p.size)).toLowerCase()!==p.md5)throw Error(`${p.name}写后校验失败；不自动重启`);
  }
  if((await this.loader.flashMd5sum(0x9000,0x5000)).toLowerCase()!==md5(new Uint8Array(0x5000).fill(255)))throw Error('首刷后的参数区不是空白，停止并保留现场');
  this.verified=true;this.notify('四个区段校验通过，参数区空白；尚未重启。启动后使用出厂默认参数。');
 }
 async reboot(){if(!this.verified)throw Error('首刷未校验通过，禁止重启');await this.loader.after('hard_reset');}
}
