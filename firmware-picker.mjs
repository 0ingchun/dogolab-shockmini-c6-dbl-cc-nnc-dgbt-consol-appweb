import {PACKAGE_LIMIT} from './firmware-package.mjs?v=1.14.0';
import {firmwareLabel} from './firmware-version.mjs?v=1.14.0';
import {readFirmwareFile,buildPackageFromBin,downloadFirmwareJson} from './raw-firmware.mjs?v=1.14.0';

// Shared local-only file workflow. Never connects to hardware or starts updates.
export function firmwarePicker({fileId,infoId,requireUsb=false,onChange,onError}){
 const $=id=>document.getElementById(id),file=$(fileId),template=$('firmwareTemplate'),confirm=$('firmwareTemplateConfirm'),exportButton=$('firmwareJson');
 let generation=0,disabled=false,exportable=null;
 function controls(){for(const el of [file,template,confirm])el.disabled=disabled;exportButton.disabled=disabled||!exportable;}
 async function refresh(){
  if(disabled)return;
  const gen=++generation;exportable=null;onChange(null);controls();$(infoId).textContent='正在本地校验…';
  try{
   const f=file.files[0];if(!f){$(infoId).textContent='尚未选择';return;}
   let pkg=await readFirmwareFile(f),raw=pkg.format==='dogolab-c6-dgbt-app',notice='';
   if(raw){
    const t=template.files[0];
    if(t&&confirm.checked){
     if(t.size>PACKAGE_LIMIT)throw Error('模板文件过大');
     pkg=await buildPackageFromBin(pkg.parts[0].bytes,await t.text());notice='已用模板生成通用升级包：仅替换应用，不包含板上配置。';
    }else notice=requireUsb?'USB使用BIN须选择匹配JSON模板并确认布局；当前不可刷写。':'原始应用BIN可直接蓝牙升级；要导出通用JSON，请选择匹配模板并确认布局。';
   }
   if(gen!==generation)return;
   exportable=pkg.format==='dogolab-c6-dgbt-usb'?pkg:null;
   $(infoId).textContent=`${pkg.version}\n${firmwareLabel(pkg)}\n应用 ${pkg.parts[0].size} 字节\nSHA-256 ${pkg.parts[0].sha256}\n${notice||'完整升级包校验通过。'}\n尚未连接或写入。`;
   onChange(requireUsb&&!exportable?null:pkg);
  }catch(e){if(gen!==generation)return;exportable=null;$(infoId).textContent=e.message;onError(e);}
  finally{if(gen===generation)controls();}
 }
 file.onchange=refresh;template.onchange=()=>{confirm.checked=false;refresh();};confirm.onchange=refresh;
 exportButton.onclick=()=>{if(!disabled&&exportable)downloadFirmwareJson(exportable);};
 controls();return {setDisabled(value){disabled=value;controls();}};
}
