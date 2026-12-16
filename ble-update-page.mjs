import {downloadAppBin} from './firmware-package.mjs?v=1.15.0';
import {firmwarePicker} from './firmware-picker.mjs?v=1.15.0';
import {BleOta,OTA_UUIDS} from './ble-ota.mjs?v=1.15.0';
import {Ble,pickConsole} from './serial.mjs?v=1.15.0';
import {mountUpgradeBackup} from './upgrade-backup.mjs?v=1.15.0';
const $=id=>document.getElementById(id);
let pkg=null,device=null,ota=null,busy=false,uploading=false,preparing=false,cancelRequested=false,picker=null;
let onDrop=null,readyTimer=null,readyUntil=0;
const backup=mountUpgradeBackup(()=>act(()=>backup.capture(new Ble(device?{device,disconnectOnClose:false}:{}))));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const message=s=>$('otaMessage').textContent=s;
function render(){
 backup.setDisabled(busy||!!ota?.ready);
 $('otaConnect').disabled=busy||!!device||!pkg||!$('otaConfirm').checked||!navigator.bluetooth||!isSecureContext;
 $('otaUpload').disabled=busy||!ota||ota.ready||!pkg;$('otaReboot').disabled=busy||!ota?.ready;
 $('otaCancel').disabled=!uploading;$('otaDisconnect').disabled=busy||!device;
 $('otaBin').disabled=busy||!pkg;
 for(const id of ['otaFile','otaConfirm','otaBattery','otaClear'])$(id).disabled=busy||!!device;
 picker?.setDisabled(busy||!!device);
}
async function act(fn){if(busy)return;busy=true;render();try{await fn();}catch(e){message(`未完成：${e.message}。未确认升级成功。`);}finally{busy=false;uploading=false;render();}}
function disconnect(){
 clearTimeout(readyTimer);
 if(onDrop)device?.removeEventListener('gattserverdisconnected',onDrop);
 onDrop=null;ota?.cancel();device?.gatt.disconnect();device=null;ota=null;$('otaDevice').textContent='未连接';
}
$('otaConfirm').onchange=render;
picker=firmwarePicker({fileId:'otaFile',infoId:'otaPackage',onChange(p){
 pkg=p;$('otaProgress').value=0;render();
},onError(e){pkg=null;message(e.message);render();}});
const options=()=>({requireBattery:$('otaBattery').checked,clearParameters:$('otaClear').checked});
$('otaBin').onclick=()=>downloadAppBin(pkg);
async function attach(selected,resume=false){
 const server=await selected.gatt.connect(),s=await server.getPrimaryService(OTA_UUIDS.service),chars={};
 for(const id of ['control','data','status','info'])chars[id]=await s.getCharacteristic(OTA_UUIDS[id]);
 const active=new BleOta(chars);
 const info=resume?await active.authorize(pkg,options()):await active.inspect(pkg);
 if(device!==selected||!selected.gatt.connected)throw Error('设备已断开，请重新连接');
 ota=active;$('otaDevice').textContent=`${selected.name||'调参设备'}\n当前 ${info.firmware}\nOTA协议 ${info.ota_protocol}`;
 return active;
}
$('otaConnect').onclick=()=>act(async()=>{
 try{
  device=await pickConsole([OTA_UUIDS.service]);
  const selected=device;
  onDrop=()=>{
   if(device!==selected)return;
   if(preparing){ota?.cancel();ota=null;$('otaDevice').textContent='预擦除重启中…';}
   else{
    disconnect();$('otaDevice').textContent='已断开';
    if(!busy)message('蓝牙已断开，请重新连接检查。未自动提交升级。');
   }
   render();
  };
  device.addEventListener('gattserverdisconnected',onDrop);
  $('otaProgress').value=0;
  await attach(device);message('只读检查通过，尚未启动升级。点击开始后才会请求授权和预擦除。');
 }catch(e){disconnect();throw e;}
});
$('otaUpload').onclick=()=>act(async()=>{if(!confirm(`通过蓝牙升级为 ${pkg.version}？\n${$('otaBattery').checked?'要求电量大于50%':'已关闭电量门槛，请保持供电'}\n${$('otaClear').checked?'将清除调参配置、时钟校准和默认备份（不可撤销）；整片首刷仍会清除全部记录。':'保留参数'}\n升级期间停止输出。`))return;
 uploading=true;cancelRequested=false;render();const selected=device;
 try{
  if(backup.enabled)await backup.capture(new Ble({device:selected,disconnectOnClose:false}));
  if(cancelRequested)throw Error('已取消，未开始预擦除');
  // No commands are sent during inspection. Start the session only after backup.
  await ota.authorize(pkg,options());
  if(cancelRequested){await ota.release();throw Error('已取消，未开始预擦除');}
  preparing=true;
  await ota.prepare();
  message('正在重启并预擦除备用分区，将自动重连。保持供电；按键版若一直按住按钮，请松手。');
  await sleep(5000);let active,lastError;
  for(let attempt=0;attempt<8&&!active;attempt++){
   if(cancelRequested)throw Error('已取消：预擦除可能已经完成，但不会写入或切换固件');
   try{active=await attach(selected,true);}catch(e){lastError=e;selected.gatt.disconnect();await sleep(1500);}
  }
  if(!active)throw lastError||Error('预擦除后无法重连，请确认设备已开机');
  preparing=false;
  if(cancelRequested){await active.release();throw Error('已取消，未切换固件');}
  message('正在写入备用应用分区…');const started=performance.now();
  await active.upload((n,total)=>{
    $('otaProgress').value=n/total*100;const elapsed=(performance.now()-started)/1000,rate=elapsed>0?n/elapsed:0;
    const remaining=rate>0?Math.ceil((total-n)/rate):0;
    message(`已传输 ${n} / ${total} 字节（${(100*n/total).toFixed(1)}%）\n${(rate/1024).toFixed(1)} KB/s · 已用 ${Math.floor(elapsed)} 秒${elapsed>3?' · 预计剩余 '+remaining+' 秒':''}`);
  });message('SHA-256和镜像校验通过；尚未切换启动分区，请在30秒内点击重启。');
  readyUntil=Date.now()+30000;
  readyTimer=setTimeout(()=>{
   if(ota===active&&active.ready&&!busy){
    disconnect();message('校验会话已过期，未切换启动分区。请重新连接升级。');render();
   }
  },30000);
 }catch(e){disconnect();throw e;}finally{preparing=false;}
});
$('otaCancel').onclick=()=>{cancelRequested=true;ota?.cancel();message('正在等待当前包或预擦除结束并取消，不切换启动分区…');};
$('otaReboot').onclick=()=>act(async()=>{
 try{
  if(Date.now()>=readyUntil)throw Error('校验会话已过期，未提交切换');
  await ota.reboot();message('已提交切换并请求重启；若勾选清除参数，新固件首次启动时清除。请重连调参页核对实际版本和参数状态。');
 }finally{disconnect();}
});
$('otaDisconnect').onclick=()=>act(async()=>{
 try{if(ota?.ready)await ota.release();}
 finally{disconnect();}
 message('已断开；未切换启动分区。');
});
addEventListener('beforeunload',e=>{if(busy||device){e.preventDefault();e.returnValue='';}});render();
