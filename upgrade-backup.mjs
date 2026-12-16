import {Client} from './serial.mjs?v=1.14.0';
import {decode} from './profile.mjs?v=1.14.0';
export function deviceConfigExport(r){
  return {format:'dogolab-c6-dgbt-complete-config',schema:1,device_identity:{firmware:r.firmware},
    board_clock:{active_hz:r.clockHz,saved_hz:r.savedClockHz,trim_source:r.trimSource,osc_trim:r.oscTrim},
    exported_at:new Date().toISOString(),active:decode(r.active),saved:decode(r.saved),backup:r.backup?decode(r.backup):null};
}
export async function readDeviceConfig(t){
 const client=new Client({timeout:6000});
 try{return deviceConfigExport(await client.connect(t));}finally{await client.close();}
}
export function downloadDeviceConfig(data){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  try{
    const a=document.createElement('a');a.href=url;
    a.download=`dogolab-c6-dgbt-${data.format==='dogolab-c6-dgbt-complete-config'?'complete-config':'config-before-upgrade'}-${data.exported_at.replace(/[:.]/g,'-')}.json`;
    a.click();
  }finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
}

export function mountUpgradeBackup(onExport){
  const panel=document.getElementById('upgradeBackup');
  panel.innerHTML='<h2>升级前导出配置</h2><label><input id="backupBeforeUpgrade" type="checkbox" checked> 升级前自动导出当前设备配置（推荐）</label><div class="actions"><button id="exportUpgradeConfig">导出当前设备配置</button></div><p id="backupStatus" class="readout" role="status" aria-live="polite">尚未导出。需要设备正常开机并支持调参协议；请先断开App及其他调参连接。</p><p class="muted">仅发送读取命令，不启停输出。USB 在进入下载模式前、蓝牙在预擦除前导出。文件仅保存在本机，请确认浏览器已保存。导出失败会中止升级。救援刷机时，可明确取消自动导出。空芯片请使用<a href="usb-install.html">新设备首刷</a>。</p>';
  const enabled=panel.querySelector('#backupBeforeUpgrade'),button=panel.querySelector('#exportUpgradeConfig'),status=panel.querySelector('#backupStatus');
  const scope=document.createElement('p');scope.className='muted';scope.textContent='包含当前值、保存值和独立默认备份，不包括蓝牙绑定和整片 Flash。另记录本板时钟，导入预设不会替换时钟。';panel.append(scope);
  button.onclick=onExport;
  return {
    get enabled(){return enabled.checked;},
    setDisabled(value){enabled.disabled=value;button.disabled=value;},
    async capture(transport){
      status.textContent='正在读取设备当前配置…';
      try{const data=await readDeviceConfig(transport);downloadDeviceConfig(data);status.textContent=`已读取 ${data.device_identity.firmware}，并发起配置JSON下载；请确认文件已保存。`;return data;}
      catch(error){status.textContent=`导出失败：${error.message}。未继续升级；可排除问题后重试，或明确取消自动导出。`;throw error;}
    }
  };
}
