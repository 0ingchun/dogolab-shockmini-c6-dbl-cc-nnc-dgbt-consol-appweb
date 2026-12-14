// Pure workflow: the UI supplies esptool-js, tests supply an instrumented fake.
export class UsbUpdater {
  constructor(loader,notify=()=>{}){this.loader=loader;this.notify=notify;this.ready=false;this.verified=false;this.started=false;}
  async inspect(pkg){
    this.ready=false;this.verified=false;this.started=false;
    if(pkg?.format!=='dogolab-c6-dgbt-usb'||pkg.parts?.length!==2)throw Error('USB更新需要完整升级包；原始BIN必须先使用匹配模板打包');
    if(this.loader.chip?.CHIP_NAME!=='ESP32-C6')throw Error('芯片不是 ESP32-C6，禁止写入');
    if(this.loader.secureDownloadMode)throw Error('不支持安全下载模式设备');
    this.notify('检查分区（不写 Flash）');
    const actual=await this.loader.flashMd5sum(0x8000,3072);
    if(actual.toLowerCase()!==pkg.partition_md5)throw Error('设备分区与升级包不一致；请使用 PlatformIO 核对，未写入');
    if((await this.loader.flashMd5sum(0,pkg.bootloader_size)).toLowerCase()!==pkg.bootloader_md5)throw Error('启动程序版本不一致；本页不会覆盖启动程序，请使用 PlatformIO 完整升级');
    this.nvsBefore=await this.loader.flashMd5sum(0x9000,0x5000);
    this.pkg=pkg;this.ready=true;
    return {mac:await this.loader.chip.readMac(this.loader),nvs:this.nvsBefore};
  }
  async install(progress=()=>{}){
    if(!this.ready||this.started)throw Error('请先重新连接并检查设备');
    this.started=true;this.ready=false;this.verified=false;
    // Application first, OTA selector last. Never erase-all, never touch NVS.
    for(let i=0;i<this.pkg.parts.length;i++){
      const p=this.pkg.parts[i];this.notify(`写入并校验 ${p.name}`);
      await this.loader.writeFlash({fileArray:[{data:p.bytes,address:p.offset}],flashSize:'keep',
        flashMode:'keep',flashFreq:'keep',eraseAll:false,compress:true,
        calculateMD5Hash:()=>p.md5,reportProgress:(_,written,total)=>progress(i,written,total)});
      // Explicit verification also catches adapters that omit the callback.
      if((await this.loader.flashMd5sum(p.offset,p.size)).toLowerCase()!==p.md5)throw Error(`${p.name} 写后校验不一致，不自动重启`);
    }
    if((await this.loader.flashMd5sum(0x9000,0x5000)).toLowerCase()!==this.nvsBefore.toLowerCase())throw Error('参数区校验改变，停止并保留现场');
    this.verified=true;this.notify('写入及校验完成，参数区未变；尚未重启');
  }
  async reboot(){
    if(!this.verified)throw Error('尚未通过写后校验，禁止自动重启');
    await this.loader.after('hard_reset');this.notify('已发送重启；请重新连接调参页核对实际固件版本');
  }
}
