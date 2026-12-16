import {downloadAppBin} from './firmware-package.mjs?v=1.15.0';
import {firmwarePicker} from './firmware-picker.mjs?v=1.15.0';
import {UsbUpdater} from './usb-updater.mjs?v=1.15.0';
import {Client,Usb} from './serial.mjs?v=1.15.0';
import {isCleared} from "./profile.mjs?v=1.15.0";
async function clearParameters(client){
  await client.send('CLEAR');const r=await client.send('READ');
  if(!isCleared(r))throw Error('清参未确认，请读回核对');
}
import {mountUpgradeBackup} from './upgrade-backup.mjs?v=1.15.0';
import {rebootVerified,releaseDownload,bootSummary,c6ResetConstructors,startupHint} from './usb-recovery.mjs?v=1.15.0';
let pendingClear=false;
const $=id=>document.getElementById(id);
let pkg=null,transport=null,updater=null,busy=false,logs=[],picker=null;
let receipt=null,bootVerified=false;
const backup=mountUpgradeBackup(()=>act(()=>backup.capture(new Usb())));
function log(value){logs.push({time:new Date().toISOString(),message:String(value)});if(logs.length>500)logs.shift();$('updateLog').textContent=logs.map(x=>`${x.time} ${x.message}`).join('\n');}
function message(value){$('message').textContent=value;log(value);}
function render(){
  backup.setDisabled(busy||!!transport);
  $('usbBin').disabled=busy||!pkg;
  $('clearAfterUsb').disabled=busy||!!transport||!pendingClear;
  $('cancelUsbClear').disabled=busy||!pendingClear;
  $('verifyUpdate').disabled=busy||!!transport||!(receipt||pkg)||!navigator.serial;
  $('updateState').textContent=receipt?`写入校验：已通过（${receipt.version}）\n启动验证：${bootVerified?'已通过':'尚未确认，请连接验证'}\n清参：${pendingClear?'待单独确认，可取消':'无待执行清参；保留参数'}`:'尚无本页写入校验记录。可选择升级包后只连接验证，不必重复烧录。';
  const supported=!!navigator.serial&&isSecureContext;
  $('connectUpdate').disabled=busy||!!transport||!pkg||!supported||!$('disconnected').checked||!$('powered').checked;
  const missing=[];
  if(!supported)missing.push('请用桌面Chrome/Edge，经HTTPS或localhost打开（需要Web Serial）');
  if(!pkg)missing.push('请先选择并校验升级JSON；原始BIN还需匹配JSON模板和布局确认');
  if(!$('disconnected').checked)missing.push('勾选App及其他连接已断开确认');
  if(!$('powered').checked)missing.push('勾选稳定供电确认');
  $('connectUpdateHint').textContent=busy?'正在处理，请稍候。':transport?'已连接下载会话；更换文件前先断开。':missing.length?'暂不可连接：'+missing.join('；')+'。清参不是连接条件。':'已就绪，点击“连接并检查设备”。无需勾选清参，默认保留参数。';
  $('installUpdate').disabled=busy||!updater?.ready;
  $('rebootUpdate').disabled=busy||!updater?.verified;
  $('disconnectUpdate').disabled=busy||!transport;
  for(const id of ['packageFile','disconnected','powered','usbClear'])$(id).disabled=busy||!!transport;
  picker?.setDisabled(busy||!!transport);
}
async function act(fn){if(busy)return;busy=true;render();try{await fn();}catch(e){message(`${receipt?'上次固件写入校验已通过，记录保留；本次操作未完成':'操作未完成'}：${e.message}。不会自动重试、重刷或清参。`);if(updater)updater.ready=false;}finally{busy=false;render();}}
async function release(){const old=transport;transport=null;updater=null;$('deviceInfo').textContent='已退出旧下载会话';const warning=await releaseDownload(old);if(warning)log(warning);return warning;}
picker=firmwarePicker({fileId:'packageFile',infoId:'packageInfo',requireUsb:true,onChange(p){
 pkg=p;if(!receipt)$('updateProgress').value=0;render();
 if(p)message(receipt?`新选择 ${p.version}，仅完成本地校验，尚未写入此文件。上次已写入 ${receipt.version} 的记录及进度保留；“验证版本”仍核对上次已写入版本。`:'升级文件本地校验通过；尚未连接或写入。');
},onError(e){pkg=null;message(e.message);render();}});
for(const id of ['disconnected','powered'])$(id).onchange=render;
$('usbClear').onchange=()=>{if(!$('usbClear').checked&&pendingClear){pendingClear=false;message('已取消待执行清参，保留当前调参配置、时钟校准和默认备份。');}render();};
$('connectUpdate').onclick=()=>act(async()=>{
  if(!receipt)$('updateProgress').value=0;
  // Obtain the port directly in the user gesture; all code is served locally.
  const port=await navigator.serial.requestPort({filters:[{usbVendorId:0x303a,usbProductId:0x1001}]});
  // A cancelled/failed connection must not erase the last verified write receipt.
  try{
    if(backup.enabled)await backup.capture(new Usb({port}));
    const {ESPLoader,Transport}=await import('./vendor/esptool-js-0.7.1.js');
    transport=new Transport(port,false);
    const loader=new ESPLoader({transport,baudrate:115200,resetConstructors:c6ResetConstructors,terminal:{clean(){},write:log,writeLine:log},debugLogging:false});
    message('进入下载模式并识别芯片；可能需要保持电源键按住。');
    await loader.main('usb_reset');updater=new UsbUpdater(loader,message);
    const info=await updater.inspect(pkg);$('deviceInfo').textContent=`ESP32-C6 · MAC ${info.mac}\n分区一致，参数区已记录校验值。`;
    message('设备检查通过。尚未写入，请核对版本后点“开始写入固件”。');
  }catch(e){await release();throw e;}
});
$('installUpdate').onclick=()=>act(async()=>{
  if(!confirm(`向当前设备写入 ${pkg.version}\n${pkg.mode==='production'?'正式版 · 正常按键开关机':'按键保持测试版'}\n请保持供电，确认开始？`))return;
  receipt=null;bootVerified=false;pendingClear=false;$('updateProgress').value=0;render();
  await updater.install((i,written,total)=>{$('updateProgress').value=i===0?Math.round(written/total*90):90+Math.round(written/total*10);});
  pendingClear=$('usbClear').checked;
  receipt={version:pkg.version,mode:pkg.mode};bootVerified=false;
  $('updateProgress').value=100;
  message('固件写入及参数区校验已通过；尚未验证启动。重启后点击“连接设备并验证版本（不清参）”。'+(pendingClear?' 你勾选了清参，但尚未执行；如需保留参数，请点击“取消清参，保留参数”。':' 保存的参数保持不变，无需清参。'));
});
$('rebootUpdate').onclick=()=>act(async()=>{
  if(!updater?.verified)throw Error('写后校验尚未通过');
  const active=updater,old=transport;transport=null;updater=null;
  const result=await rebootVerified(active,old);
  $('deviceInfo').textContent='已退出旧下载会话；请选择重新枚举的串口';
  message(`固件写入校验已通过。${result.resetAcknowledged?'重启请求已发送，启动尚待验证。':'重启控制未确认，可能是USB重新枚举，不代表写入失败。'}\n${result.warning}\n${startupHint(receipt?.mode)}再点击“连接设备并验证版本（不清参）”。无需重新烧录，尚未清除任何参数。`);
});
$('disconnectUpdate').onclick=()=>act(async()=>{const warning=await release();message(`${receipt?'写入校验记录保留；':''}已退出旧下载会话；未再次发送重启。可正常开机后连接验证。${warning}`);});
$('verifyUpdate').onclick=()=>act(async()=>{
  const expected=receipt?.version||pkg?.version;
  const client=new Client({timeout:6000});
  bootVerified=false;
  try{const r=await client.connect(new Usb({onWarning:log}));const summary=bootSummary(r,expected);bootVerified=true;message(summary+(pendingClear?'\n仍有待确认的清参选项；如需保留参数，请取消清参。':''));}
  finally{await client.close();}
});
$('cancelUsbClear').onclick=()=>{if(busy)return;pendingClear=false;$('usbClear').checked=false;message('已取消升级后的清参选项，保存的调参配置、时钟校准和默认备份不删除。');render();};
$('usbBin').onclick=()=>downloadAppBin(pkg);
$('clearAfterUsb').onclick=()=>act(async()=>{
  if(!pendingClear||!confirm('清除调参配置、时钟校准和默认备份，不可撤销；整片首刷仍会清除全部记录。输出保持暂停，其他配对记录保留。确认？'))return;
  bootVerified=false;
  const client=new Client({timeout:5000});
  try{
    const r=await client.connect(new Usb({onWarning:log}));
    bootSummary(r,receipt?.version);bootVerified=true;
    await clearParameters(client);pendingClear=false;message('新固件版本已确认；参数已清除并读回核对，输出保持暂停。');
  }finally{await client.close();}
});
$('saveUpdateLog').onclick=()=>{
  const data={updater:'1.1',written:receipt,boot_verified:bootVerified,pending_clear:pendingClear,package:pkg?{version:pkg.version,mode:pkg.mode,sha256:pkg.parts[0].sha256}:null,logs};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download='dogolab-usb-update-log.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
addEventListener('beforeunload',e=>{if(busy||transport){e.preventDefault();e.returnValue='';}});
if(!navigator.serial||!isSecureContext)message('请用桌面 Chrome/Edge，从 localhost 或 HTTPS 打开；当前浏览器不支持 Web Serial。');
render();
