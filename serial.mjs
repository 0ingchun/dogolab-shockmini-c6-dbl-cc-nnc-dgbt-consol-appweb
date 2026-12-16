import {requireFirmware} from './firmware-version.mjs?v=1.15.0';
export class Usb {
  constructor({port=null,onWarning=()=>{}}={}){this.selectedPort=port;this.onWarning=onWarning;}
  async open(receive,lost){
    if(!globalThis.navigator?.serial)throw Error('请使用支持Web Serial的桌面Chrome或Edge，并从localhost或HTTPS打开');
    this.closing=false;this.closeTask=null;this.signalWarning='';this.port=this.selectedPort||await navigator.serial.requestPort();
    try{
      await this.port.open({baudRate:115200});
      try{await this.port.setSignals({dataTerminalReady:true,requestToSend:false});}
      catch(error){
        const info=this.port.getInfo?.();
        if(info?.usbVendorId!==0x303a||info.usbProductId!==0x1001||!this.port.readable||!this.port.writable||!['NetworkError','NotSupportedError'].includes(error.name))throw error;
        this.signalWarning=`USB控制信号未设置：${error.message}；尝试读取固件应答，只有有效应答才确认连接。`;
        this.onWarning(this.signalWarning);
      }
      this.writer=this.port.writable.getWriter();this.reader=this.port.readable.getReader();
      this.task=(async()=>{try{while(true){const {value,done}=await this.reader.read();if(done)break;receive(value);}}
        catch(e){if(!this.closing)lost(e);}finally{this.reader.releaseLock();if(!this.closing)lost(Error('USB连接已断开，App可能仍在输出'));}})();
    }catch(e){await this.close();throw e;}
  }
  async write(bytes){await this.writer.write(bytes);}
  close(){
    if(this.closeTask)return this.closeTask;this.closing=true;
    this.closeTask=this.closePort();return this.closeTask;
  }
  async closePort(){
    try{await this.reader?.cancel();await this.task;}catch{}
    try{this.writer?.releaseLock();}catch{}
    if(!this.signalWarning)try{await this.port?.setSignals({dataTerminalReady:false,requestToSend:false});}catch{}
    try{await this.port?.close();}catch{}
  }
}
export const BLE_UUIDS=Object.freeze({
  service:'c0de0001-1210-4000-8000-000000000006',
  rx:'c0de0002-1210-4000-8000-000000000006',
  tx:'c0de0003-1210-4000-8000-000000000006'
});
export function pickConsole(extra=[]){
  const filters=[{services:[BLE_UUIDS.service]}];
  return navigator.bluetooth.requestDevice({filters,optionalServices:[BLE_UUIDS.service,...extra]});
}
export class Ble {
  constructor({device=null,disconnectOnClose=true}={}){this.selectedDevice=device;this.disconnectOnClose=disconnectOnClose;}
  async open(receive,lost){
    if(!globalThis.navigator?.bluetooth)throw Error('请用支持Web Bluetooth的Chrome/Edge，从localhost或HTTPS打开');
    this.closing=false;
    this.device=this.selectedDevice||await pickConsole();
    this.onLost=()=>{if(!this.closing)lost(Error('蓝牙调参连接已断开；请检查App输出状态'));};
    this.device.addEventListener('gattserverdisconnected',this.onLost);
    try{
      const server=await this.device.gatt.connect(),service=await server.getPrimaryService(BLE_UUIDS.service);
      this.rx=await service.getCharacteristic(BLE_UUIDS.rx);this.tx=await service.getCharacteristic(BLE_UUIDS.tx);
      this.onValue=e=>{const v=e.target.value;receive(new Uint8Array(v.buffer,v.byteOffset,v.byteLength));};
      this.tx.addEventListener('characteristicvaluechanged',this.onValue);
      await this.tx.startNotifications();
    }catch(e){await this.close();throw e;}
  }
  async write(bytes){
    for(let i=0;i<bytes.length;i+=20){
      if(this.closing||!this.device?.gatt.connected)throw Error('蓝牙调参连接已关闭');
      await this.rx.writeValueWithResponse(bytes.slice(i,i+20));
    }
  }
  async close(){
    if(this.closing)return;this.closing=true;
    this.tx?.removeEventListener('characteristicvaluechanged',this.onValue);
    this.device?.removeEventListener('gattserverdisconnected',this.onLost);
    if(this.disconnectOnClose)this.device?.gatt.disconnect();
    else if(this.device?.gatt.connected)try{await this.tx?.stopNotifications();}catch{}
  }
}

import {checkClock} from './clock.mjs?v=1.15.0';
import {decode,checkLead,alarmState} from './profile.mjs?v=1.15.0';
export class Client {
  constructor({timeout=5000,onLost=()=>{}}={}){this.timeout=timeout;this.onLost=onLost;}
  async connect(t){
    if(this.transport)throw Error('请先断开旧连接');
    this.transport=t;this.buffer='';const decoder=new TextDecoder();
    try{
      await t.open(data=>{
        if(this.transport!==t)return;
        const lines=(this.buffer+decoder.decode(data,{stream:true})).split('\n');
        this.buffer=lines.pop().slice(-4096);
        for(const s of lines){
          if(!s.startsWith('DGBT ')||!this.pending)continue;
          try {
            const r=JSON.parse(s.slice(5));
            requireFirmware(r.firmware);
            if(r.protocol!==1)throw Error('调参协议不匹配');
            checkClock(r);
            checkLead(r.lead);
            alarmState(r);
            if(!Number.isInteger(r.rxFrames)||r.rxFrames<0||r.rxFrames>0xffffffff||
               ![r.appLink,r.pawLink,r.debugLink,r.debugAdv].every(v=>v===0||v===1)||
               typeof r.debugName!=='string'||!r.debugName||!Number.isInteger(r.otaState)||!Number.isInteger(r.otaError))
              throw Error('蓝牙链路状态异常，请重新读取');
            decode(r.active);decode(r.saved);if(r.backup)decode(r.backup);
            const errors={not_idle:this.pending.command==='CLEAR'?'清空全部配置需要设备空闲':'固件未应用本次修改。播放中调参需要 config-17。',busy:'设备忙',storage:'参数存储失败',invalid:'参数范围或组合错误',usb_only:'请通过 USB 修改蓝牙开关',no_default:'没有独立备份'};
            errors.clock_changed='设备时钟估值已改变，请重新读取后再保存';
            Object.assign(errors,{no_lead_alarm:'当前没有待确认的脱落报警',lead_still_active:'设备仍报告脱落，报警保持。',
              blocked:'设备当前无法确认报警，请检查充电、按键和芯片状态。',
              spi_fault:'芯片通信故障，未清除报警',low_voltage:'设备欠压，未清除报警'});
            if(r.result!=='ok')this.pending.reject(Object.assign(Error(errors[r.result]||r.result),{reply:r}));
            else this.pending.resolve(r);
          }catch(e){this.pending.reject(e);}
        }
      },e=>{if(this.transport===t){this.close();this.onLost(e);}});
      return await this.send('READ');
    }catch(e){await this.close();throw e;}
  }
  send(line){
    if(!this.transport||this.pending||/[\r\n]/.test(line))return Promise.reject(Error('连接不可用或仍有命令在处理'));
    const t=this.transport;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        const e=Error('应答超时，状态未知。请核对设备、串口或蓝牙调参开关。');
        this.pending?.reject(e);this.close();this.onLost(e);
      },this.timeout);
      const settle=fn=>v=>{clearTimeout(timer);this.pending=null;fn(v);};
      const action=this.pending={command:line.split(' ',1)[0],resolve:settle(resolve),reject:settle(reject)};
      t.write(new TextEncoder().encode(line+'\n')).catch(e=>{
        if(this.pending===action){action.reject(e);this.close();this.onLost(e);}
      });
    });
  }
  async close(){
    const t=this.transport;this.transport=null;
    this.pending?.reject(Error('连接已关闭'));await t?.close();
  }
}
