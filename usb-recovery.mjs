// A reset acknowledgement is not proof of boot, and reset failure cannot undo
// a completed flash verification. Keep this separate from the write workflow.
export const c6ResetConstructors={hardReset:transport=>({async reset(){
  const port=transport.device,info=port?.getInfo?.();
  if(info?.usbVendorId!==0x303a||info.usbProductId!==0x1001)throw Error('只支持已识别的ESP原生USB复位；请手动重新开机');
  // esptool-js 0.7.1 HardReset omits RTS assertion. Its setRTS wrapper also
  // sends a second DTR request, which may hit a disappearing USB endpoint.
  // Match the Python esptool hard-reset pulse, setting both bits atomically.
  await port.setSignals({dataTerminalReady:false,requestToSend:true});
  await new Promise(resolve=>setTimeout(resolve,200));
  await port.setSignals({dataTerminalReady:false,requestToSend:false});
  await new Promise(resolve=>setTimeout(resolve,200));
}})};

export async function bounded(operation,ms,label){
  let timer;
  try{return await Promise.race([Promise.resolve().then(operation),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms);})]);}
  finally{clearTimeout(timer);}
}
export function startupHint(mode){return mode==='held_key_bench'?'按键保持测试版会自动启动，可继续按住电源键。':'正式版请长按电源键约 1 秒后松开。已按住超过 1 秒的，直接松开即可。';}
export async function releaseDownload(transport,{timeout=5000}={}){
  if(!transport)return '';
  try{await bounded(()=>transport.disconnect(),timeout,'关闭旧串口超时；请拔插USB并重新选择串口');return '';}
  catch(error){return `旧下载连接释放未确认：${error.message}；必要时拔插USB后重连，不要重复烧录。`;}
}
export async function rebootVerified(updater,transport,{timeout=5000}={}){
  if(!updater?.verified)throw Error('写后校验尚未通过，不能请求重启');
  let resetAcknowledged=false,resetWarning='';
  try{await bounded(()=>updater.reboot(),timeout,'重启控制超时');resetAcknowledged=true;}
  catch(error){resetWarning=`重启控制未确认：${error.message}`;}
  const releaseWarning=await releaseDownload(transport,{timeout});
  return {resetAcknowledged,bootVerified:false,warning:[resetWarning,releaseWarning].filter(Boolean).join('\n')};
}
export function bootVersion(r,expected){
  if(r?.result!=='ok'||r.firmware!==expected)throw Error(`设备运行版本 ${r?.firmware||'未知'} 与目标 ${expected} 不一致；未清除参数，也未重新烧录`);
  return `新固件启动已确认：${r.firmware}`;
}
export function bootSummary(r,expected){
  return `${bootVersion(r,expected)}\n当前配置：${r.active===r.saved?'与保存值一致':'临时值'}；设备默认备份：${r.backup?'存在':'无'}。本次验证只读取，不清参。`;
}
