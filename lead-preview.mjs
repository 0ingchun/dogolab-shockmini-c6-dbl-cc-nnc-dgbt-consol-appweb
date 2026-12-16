// Read-only counterpart of RAW lead-model.mjs. Inputs never enter the device profile.
export function digitalPreview(mask,mode,peaksNa){
 if(!mask||mode===2)return null;
 const active=peaksNa.filter((_,i)=>mask&(1<<i));
 const code=Math.floor(32*Math.min(...active)/1e6);
 return code>=1&&code<=4095?code:null;
}

export function analogPreview(peakNa,vdac,{sr,lsb,offset,ratio}){
 const valid=n=>Number.isFinite(n)&&n>0&&n<=1e6;
 if(!valid(sr))throw Error('请核对 SR 阻值');
 if(lsb===null)return {reason:'VDAC 未标定，不估算模拟门槛'};
 if(!valid(lsb)||!Number.isFinite(offset)||offset<0||offset>1e6)throw Error('请核对标定值');
 if(!valid(ratio)||ratio>=100)throw Error('比例需大于 0 且小于 100%');
 const toUa=code=>(offset+code*lsb)*1000/(18*sr);
 const loadedUa=toUa(vdac);
 const peakUa=peakNa/1000;
 const code=Math.round((peakUa*ratio/100*18*sr/1000-offset)/lsb);
 if(!Number.isFinite(loadedUa))throw Error('门槛超出计算范围');
 if(!(code>=0&&code<=1023))return {loadedUa,reason:'动态码超出 0–1023'};
 const targetUa=toUa(code);
 if(!(targetUa>0&&targetUa<peakUa))return {loadedUa,reason:'取整后门槛为零或不低于峰值'};
 return {loadedUa,code,targetUa};
}

export function mountPreview(root){
 const byId=id=>root.querySelector('#'+id);
 const fmt=n=>Number(n.toPrecision(6)).toString();
 const rows=[1,2].map(ch=>{
   const box=document.createElement('fieldset');
   box.innerHTML=`<legend>CH${ch}</legend>
     <label>板上 SR 电阻<select id="sr${ch}"><option value="1">1 Ω</option><option value="33">33 Ω</option><option value="custom">自定义</option></select></label>
     <label hidden>实装阻值 · Ω<input id="ohm${ch}" type="number" min="0" step="any"></label>
     <label>VDAC · mV/码<input id="lsb${ch}" type="number" min="0" step="any" placeholder="未标定留空"></label>
     <label>零码电压 · mV<input id="offset${ch}" type="number" min="0" step="any" value="0"></label>
     <p id="peak${ch}"></p><p id="analog${ch}" class="muted"></p>`;
   byId('previewChannels').append(box);
   return Object.fromEntries(['sr','ohm','lsb','offset','peak','analog'].map(k=>[k,byId(k+ch)]));
 });
 let history=null,identity=null;
 function render(){
   const h=history,trip=byId('snapshot').value==='trip';
   const mask=trip?h?.tripMask:h?.mask;
   const peaks=trip?h?.tripPeakNa:h?.peakNa;
   const mode=trip?h?.tripMode:h?.mode;
   const codes=trip?h?.tripVdac:h?.vdac;
   const unavailable=!h?'连接设备后读取诊断快照':!peaks?'峰值快照需要 config-14':
     trip&&!h.trips?'本次开机暂无报警':!mask?'没有参与检测的通道记录':'';
   const digital=unavailable?null:digitalPreview(mask,mode,peaks);
   byId('digitalPreview').textContent=unavailable||(mode===2?'仅低检测，不计算动态高阈值':
     '装载高阈值 '+(trip?h.tripHigh:h.high)+' 码 · 动态高阈值预览 '+(digital===null?'不可用':digital+' 码'));
   rows.forEach(({sr,ohm,lsb,offset,peak,analog},i)=>{
     ohm.parentElement.hidden=sr.value!=='custom';
     analog.textContent='';
     peak.textContent=unavailable?'':!(mask&(1<<i))?'未参与检测':!peaks[i]?'无有效峰值':
       '标称峰值 '+fmt(peaks[i]/1000)+' µA · 已装载 VDAC '+codes[i]+' 码';
     if(unavailable||!(mask&(1<<i))||!peaks[i])return;
     try{
       const r=analogPreview(peaks[i],codes[i],{sr:sr.value==='custom'?ohm.valueAsNumber:Number(sr.value),
         lsb:lsb.value===''&&!lsb.validity.badInput?null:lsb.valueAsNumber,offset:offset.valueAsNumber,ratio:byId('ratio').valueAsNumber});
       analog.textContent=(r.loadedUa===undefined?'':'已装载门槛约 '+fmt(r.loadedUa)+' µA · ')+
         (r.reason||'动态预览 '+r.code+' 码 ≈ '+fmt(r.targetUa)+' µA');
     }catch(e){analog.textContent=e.message;}
   });
 }
 root.addEventListener('input',render);
 return status=>{
   const board=status?.factoryAlias;
   if(board&&identity&&board!==identity){
     for(const e of root.querySelectorAll('input,select'))e.value=e.tagName==='SELECT'?e.options[0].value:e.defaultValue;
   }
   if(board)identity=board;
   history=status?.lead;
   render();
 };
}
