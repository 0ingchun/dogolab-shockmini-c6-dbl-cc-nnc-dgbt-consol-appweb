import {Usb,Ble,Client} from './serial.mjs?v=1.15.0';
import {OTA_ERRORS} from './ble-ota.mjs?v=1.15.0';
import {estimateHz,validHz,sources} from './clock.mjs?v=1.15.0';
import {fields,isCleared,decode,encode,importConfig,leadFields,alarmState,reportsLeadOnly,outputLed,loadLabel} from './profile.mjs?v=1.15.0';
import {deviceConfigExport,downloadDeviceConfig} from './upgrade-backup.mjs?v=1.15.0';
import {mountPreview} from './lead-preview.mjs?v=1.15.0';
import {autoLead,supportsLiveTuning} from './firmware-version.mjs?v=1.15.0';

const $=id=>document.getElementById(id);
const showPreview=mountPreview($('leadPreview'));
const controls={};
const groups=['mode','smooth','smooth','wave','wave','wave','wave','charging',
 'batteryFields','batteryFields','batteryFields','batteryFields','batteryFields','batteryFields','radio','radio','radio',
 'offsets','offsets','offsets','offsets','radio','leadSwitch','leadFields','leadFields','leadFields','leadFields'];
const leadModes=['双检测','仅高检测','仅低检测'];
const channels=['范围未知','仅 CH1 参与检测','仅 CH2 参与检测','双路参与，无法定位到单路'];
function detectorParams(mode,high,low,delay){
 return leadModes[mode]+' · 高 '+high+' / 低 '+low+' · 延时 '+delay+' ticks';
}
function ackBlock(r){
 if(r.systemFault)return '系统故障未解除。';
 if(r.blocked)return r.gate==='wait_zero'?'正在等待双路归零。':'充电或维护期间无法确认。';
 if(r.buttonHeld)return '请先松开电源键。';
 if(r.en===0)return '输出芯片未启用，暂时无法确认。';
 return '';
}
function detectorView(){
 showPreview(last);
 const enabled=!!last;
 controls.leadCustom.disabled=!enabled;
 $('leadFields').hidden=!enabled||!controls.leadCustom.checked;
 for(const key of ['leadMode','leadHigh','leadLow','leadDelay']){
   const disabled=$('leadFields').hidden||(key==='leadLow'&&controls.leadMode.value==='1')||
     (key==='leadHigh'&&controls.leadMode.value==='2');
   controls[key].disabled=disabled;
   if(controls[key].slider)controls[key].slider.disabled=disabled;
 }
 $('leadChannels').hidden=!enabled;
 $('alarmSummary').hidden=!enabled;
 $('leadNotice').hidden=!reportsLeadOnly(last)||!last.lead.active;
 const automatic=autoLead(last?.firmware);
 $('liveLoad').hidden=!automatic;
 $('leadAck').hidden=automatic;
 if(automatic)for(const [i,id] of ['loadA','loadB'].entries()){
   $(id).textContent=loadLabel(last,i);
   $(id).classList.toggle('bad',[1,3].includes(last.channelStatus?.[i]));
 }
 $('leadAck').disabled=automatic||$('leadNotice').hidden||busy||!!ackBlock(last);
 if(!enabled){
   $('leadStatus').classList.remove('bad');
   $('leadStatus').textContent='请连接设备查看脱落检测状态';
   for(const id of ['leadA','leadB','leadHistory','leadEvent','systemFault','leadNow'])$(id).textContent='';
   return;
 }
 const h=last.lead;
 const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(2,'0');
 const {system,alarm}=alarmState(last);
 const light=outputLed(last);
 $('outputLed').dataset.color=light;
 $('outputLed').textContent={off:'熄灭',red:'红灯 · 脱落报警',green:'绿灯 · 有效波形',unknown:'未读到灯色'}[light];
 $('boostState').textContent=last.boost===1?'开启':last.boost===0?'关闭':'未知';
 if(!$('leadNotice').hidden){
   $('leadHint').textContent=automatic?'运行中自动复查。持续未再报警后红灯自动解除，历史记录保留。':'脱落报警已锁存。红灯不表示停机，确认只清除当前报警，保留历史记录。'+ackBlock(last);
 }
 $('systemFault').textContent=system?(fault[system]||'未知')+' ('+system+')':'无';
 $('systemFault').classList.toggle('bad',!!system);
 $('leadNow').textContent=alarm?'报警 · '+channels[h.tripMask]:
   h.trips?'当前无报警 · 历史 '+h.trips+' 次':'当前无报警';
 $('leadNow').classList.toggle('bad',alarm);
 $('leadStatus').classList.toggle('bad',alarm);
 $('leadStatus').textContent=(alarm?'脱落报警 · '+channels[h.tripMask]:'当前无脱落报警')+
   ' ｜ 本次开机报警 '+h.trips+' 次'+(h.trips?' · 最近：'+channels[h.tripMask]+
   ' · 事件 '+hex(h.flags)+' / 模拟状态 '+hex(h.analog):'');
 for(const [i,id] of ['leadA','leadB'].entries()){
   const scope=!alarm?'':h.tripMask===3||!h.tripMask?' · 来源未确定':
     h.tripMask===(1<<i)?' · 单路检测报警':' · 未参与本次检测';
   const state=last.running?.[i];
   $(id).textContent='CH'+(i+1)+' · '+(state===1?'运行中':state===0?'未运行':'状态未知')+scope;
 }
 $('leadEvent').textContent=!h.trips?'':h.tripAt===undefined?'该固件未记录报警时参数':
   '最近报警：开机后 '+(h.tripAt/1000).toFixed(2)+' 秒 · '+detectorParams(h.tripMode,h.tripHigh,h.tripLow,h.tripDelay);
 $('leadHistory').textContent=h.mask?'最近一次装载：'+['无','CH1','CH2','CH1 + CH2'][h.mask]+' · '+
   detectorParams(h.mode,h.high,h.low,h.delay):'本次开机尚未装载非零波形';
}
let client,wireless=false,busy=false,last=null,edit=0,timer,dirty=false,editorBase=null;
let previousBle=null;
let polling=false,disconnectRequested=false,nextPoll=0;
function pollDelay(){return autoLead(last?.firmware)?(wireless?1000:500):2500;}
const fault=['无','初始化','SPI','电极脱落','欠压','主循环超时','定时器'];
const states={charging:'充电中',done:'已充满',both_active:'双信号异常',no_indication:'无指示'};
const messages={READ:'参数已读回',SAVE:'开机参数已保存',REVERT:'已恢复到保存值',DEFAULT:'默认备份已记录',
 RESTORE:'已载入默认备份，尚未保存',CLEAR:'已清除调参、时钟校准和默认备份',OFF:'关机请求已接受',REBOOT:'重启请求已接受'};
function notify(msg,bad=false){
 $('status').textContent=msg;$('status').classList.toggle('bad',bad);
 $('log').textContent=(new Date().toLocaleTimeString()+'  '+msg+'\n'+$('log').textContent).slice(0,5000);
}
function build(){
 [...fields,['alias',null,0,24,'板子别名',''],...leadFields].forEach(([key,,min,max,title,unit],i)=>{
   const label=document.createElement('label');
   label.textContent=title+(unit?' · '+unit:'');
   const check=max===1 && key!=='mode';
   const c=controls[key]=document.createElement(['mode','leadMode'].includes(key)?'select':'input');c.id='field-'+key;
   if(key==='leadMode')leadModes.forEach((name,i)=>c.add(new Option(name,String(i))));
   else if(key==='mode')c.innerHTML='<option value="0">郊狼 TENS · 矩形双相</option><option value="1">平滑 · 包络与脉冲整形</option>';
   else if(key==='alias'){c.type='text';c.maxLength=24;c.placeholder='dogoLabDblCcC6-XXXXXX';}
   else if(check)c.type='checkbox';
   else {
     c.type='number';c.min=min;c.max=max;c.step=1;
     const slider=document.createElement('input');slider.type='range';slider.min=min;slider.max=max;
     slider.setAttribute('aria-label',title+' 滑块');label.append(slider);c.slider=slider;
     slider.oninput=()=>{c.value=slider.value;changed();};
     slider.onwheel=e=>{
       if(document.activeElement!==slider)return;
       e.preventDefault();e.deltaY<0?slider.stepUp():slider.stepDown();slider.oninput();
     };
   }
   c.oninput=()=>{if(c.slider)c.slider.value=c.value;changed();};
   label.append(c);$(groups[i]).append(label);
 });
}
function form(){
 return Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,c.type==='checkbox'?+c.checked:k==='alias'?c.value:c.value===''?NaN:Number(c.value)]));
}
function fill(p){
 for(const [k,c] of Object.entries(controls)){
   if(c.type==='checkbox')c.checked=!!p[k];else c.value=p[k];
   if(c.slider)c.slider.value=p[k];
 }
 draw();
}
function draw(){
 detectorView();
 const p=form();$('smooth').hidden=!p.mode;
 $('explain').textContent=p.mode?'两个独立调节项：包络控制上升速度，半正弦混合从矩形过渡到圆滑脉冲。':'按 App 周期和幅度生成一对正负等宽脉冲。不是原机低频脉冲组的逐点复刻。';
 $('limits').textContent='标称电流上限 A / B：'+p.limitA/2+' / '+p.limitB/2+' mA。实际还受 App 限制和负载影响，非电流实测。';
 const hz=last?.clockHz||2000000;
 const point=Math.floor(Math.floor(2*p.width*hz/2000000)/16);
 const phase=16*point*1e6/hz,gap=p.gap,factor=370/Math.max(1,2*phase+gap);
 const skipped=point*14*1e6<hz*50;
 if(skipped)$('explain').textContent+=' 当前设置即使满幅也会因有效脉宽过短被跳过。';
 let pulse='M10 66';
 for(let side=0;side<2;side++){
   const base=15+side*(phase+gap)*factor;
   pulse+=' L'+base+' 66';
   for(let j=0;j<16;j++){
     const mix=p.mode?p.shape/100:0;
     const amp=skipped||j===0||j===15?0:1-mix+mix*Math.sin((j+.5)*Math.PI/16);
     pulse+=' L'+(base+j/16*phase*factor)+' '+(66+(side?1:-1)*49*amp)+' H'+(base+(j+1)/16*phase*factor);
   }
   pulse+=' L'+(base+phase*factor)+' 66';
 }
 if(!pulse.includes('NaN'))$('pulse').setAttribute('d',pulse+' H400');
 if(Number.isFinite(p.ramp))$('rising').setAttribute('d','M441 114 L'+(441+(p.mode?p.ramp*.61:0))+' 18 H750');
}
function refresh(){
 $('usb').disabled=$('bleLink').disabled=!!client||busy;
 $('reconnect').hidden=!previousBle || !!client;
 $('reconnect').disabled=busy;
 $('disconnect').disabled=!client||(busy&&!polling)||disconnectRequested;
 $('disconnect').textContent=disconnectRequested?'正在断开…':'断开';
 document.querySelectorAll('[data-cmd],#file').forEach(b=>b.disabled=!client||busy||(wireless&&b.dataset.cmd==='CAL'));
 controls.ble.disabled=wireless;
 detectorView();
 const supported=!!last;
 for(const id of ['clockInput','clockTarget','clockMeasured'])$(id).disabled=!supported;
 for(const id of ['clockCalc','clockApply','clockSave','clockUndo','clockReset'])
   $(id).disabled=!supported||busy;
 if(supported){
   $('clockSave').disabled=busy||last.savedClockHz===last.clockHz||$('clockInput').valueAsNumber!==last.clockHz;
 }else{
   $('clockState').textContent='请连接设备查看本板时钟';
   $('clockInput').value=$('clockMeasured').value='';
 }
}
function show(r,overwrite=false){
 {
   const format=hz=>hz?hz+' Hz':'标称 2 MHz';
   const trim=r.trimSource?' · 修调码 '+r.oscTrim:'';
   $('clockState').textContent='修调来源：'+sources[r.trimSource]+trim+' ｜ 生效：'+format(r.clockHz)+' ｜ 已保存：'+format(r.savedClockHz);
   if(last?.clockHz!==r.clockHz){
     $('clockMeasured').value='';
     $('clockInput').value=r.clockHz;
   }
 }
 last=r;
 nextPoll=performance.now()+pollDelay();
 const live=supportsLiveTuning(r.firmware);
 $('tuningMode').textContent=live?'支持播放中调参 · 编辑后约 0.6 秒临时应用，保存后下次开机生效。':
   '当前固件仅支持空闲调参。升级至 config-17 可在播放中修改参数。';
 $('version').textContent=r.firmware+' · 协议匹配 · '+(r.firmware.includes('-bench-')?'按键保持测试版':
   '正式版 · '+(r.buttonHeld?'按键正按下':r.buttonArmed?'按键已就绪':'按键状态待确认'));
 if(r.otaState!==undefined){
   const phase=['空闲','握手','计划','已授权','传输中','已校验待重启','失败','已提交','预擦除'][r.otaState]||'未知';
   $('version').textContent+=' · OTA '+phase+(r.otaError?'：'+(OTA_ERRORS[r.otaError]||r.otaError):'');
 }
 if(r.rxFrames!==undefined)$('version').textContent+=' · 本次开机 B0 收帧 '+r.rxFrames;
 $('links').hidden=r.appLink===undefined;
 const link=on=>on?'已连接':'未连接';
 $('links').textContent='郊狼 '+link(r.appLink)+' ｜ 爪印 '+(r.paw?link(r.pawLink):'未启用')+' ｜ 调参 '+r.debugName+' · '+
   (r.debugLink?'已连接':r.debugAdv?'广播中':decode(r.active).ble?'等待广播':'已关闭');
 $('battery').textContent=r.battery+'%';
 $('voltage').textContent=(r.mv==null?'—':r.mv+' mV')+' · 原始 '+(r.raw??'—');
 $('charge').textContent=states[r.charge]||'未知';
 $('pins').textContent='ING '+r.ing+' · OK '+r.ok+(r.blocked?' · 已阻止输出':'');
 $('channels').textContent=r.strength.map((v,i)=>v+' 档'+(r.running[i]?' ▶':'')).join(' / ');
 const gates={wait_zero:'等待新的双路归零帧',charging:'充电联锁',disconnected:'主机未连接',
   no_fresh_wave:'等待新波形',zero_strength_or_invalid_wave:'零强度或无效帧',pulse_too_short:'短脉冲已跳过',
   fault:'等待故障状态刷新',running:'运行中',button_held:'按键按下',initializing:'初始化中',
   lead_stop:'两路输出已停止',lead_wait_start:'等待重新启动',boot:'启动中',maintenance:'维护中',
   shutdown:'关机中',cut_pending:'正在停止',boost_warmup:'升压准备中',wait_quiet:'等待波形切换',
   waiting_next_slot:'等待下个周期',zero_segment_boost_held:'零幅度片段，升压保持'};
 const {system,alarm}=alarmState(r);
 $('gate').textContent=system?'系统故障：'+(fault[system]||system):
   (alarm?(r.fault===3?'脱落报警 · ':'脱落报警（仅上报） · '):'')+(gates[r.gate]||r.gate||'等待读取')+
   (r.shortMask?' · '+['','CH1','CH2','CH1 + CH2'][r.shortMask]+' 脉宽过短':'');
 $('imu').textContent=r.imu?(r.paw?'爪印在线':'传感器在线'):'未就绪';
 $('xyz').textContent=r.xyz.join(' / ')+' mg';
 if(overwrite){fill(decode(r.active));dirty=false;editorBase=r.active;}
 else if(editorBase && editorBase!==r.active && !dirty && !$('status').classList.contains('bad'))
   notify('设备参数已从其他入口修改，请先读取全部参数。',true);
}
function disconnected(){
 nextPoll=0;clearTimeout(timer);client=null;wireless=false;last=null;dirty=false;editorBase=null;
 for(const id of ['battery','voltage','charge','pins','channels','gate','imu','xyz'])$(id).textContent='—';
 $('version').textContent='已断开 · 编辑器仅预览';refresh();
 $('tuningMode').textContent='config-17 起支持播放中调参，config-18 支持报警自动恢复。';
 $('links').hidden=true;
}
async function run(fn){
 if(busy)return;
 busy=true;refresh();
 try{await fn();}catch(e){notify(e.message,true);}
 finally{busy=false;refresh();if(dirty&&client&&timer===null)schedule();}
}
function connect(ble,device=null){
 run(async()=>{
   wireless=ble;
   const c=client=new Client({onLost:e=>{if(client===c){disconnected();notify(e.message,true);}}});
   try{
     const transport=ble?new Ble({device}):new Usb();
     try{show(await c.connect(transport),true);}
     catch(e){
       if(e.name==='NotFoundError'&&!device&&!transport.device&&!transport.port){
         disconnected();notify('已取消选择设备，未连接。');return;
       }
       throw e;
     }
     if(ble){
       previousBle=transport.device;
       $('reconnect').textContent='重连 '+(previousBle.name||'上次蓝牙设备');
     }
     notify('已连接 · '+(last.active===last.saved?'与保存值一致':'有未保存的临时参数'));
   }catch(e){
     disconnected();
     if(device)throw Error(e.message+'；重连未成功，可点击“连接蓝牙”重新选择设备。');
     throw e;
   }
 });
}

async function apply(alreadyRead=false){
 clearTimeout(timer);timer=undefined;
 const line=encode(form()),rev=edit;
 // The editor can be stale even before the next poll. SAVE/DEFAULT already read.
 if(!alreadyRead && line!==last.active){
   show(await client.send('READ'));
   if(rev!==edit)return;
 }
 if(last.active!==editorBase && last.active!==line)throw Error('设备参数已改变，请先读取全部参数，未覆盖设备');
 if(last.active!==line){
   const r=await client.send('SET '+line);
   if(r.active!==line)throw Error('设备应答与编辑值不符，请重新读取');
   editorBase=r.active;show(r);
 }
 if(rev!==edit)throw Error('编辑值又有变化，未继续保存');
 dirty=false;
 notify(line===last.saved?'与保存值一致':'已临时应用，尚未保存');
}
function schedule(){
 clearTimeout(timer);
 timer=setTimeout(()=>{timer=null;if(client&&dirty&&!busy)run(apply);},600);
}
function changed(){
 draw();edit++;dirty=true;
 if(client){$('status').classList.remove('bad');$('status').textContent='等待应用…';schedule();}
}
async function action(cmd){
 // Non-mutating actions and cancelled confirmations must leave the debounce intact.
 if(cmd==='LEADACK'){
   if(!reportsLeadOnly(last)||!last.lead.active||ackBlock(last))return;
   // Keep pending edits and their debounce intact. The device may reassert the alarm.
   try{show(await client.send(cmd));}
   catch(e){if(e.reply)show(e.reply);throw e;}
   const fresh=await client.send('READ');
   show(fresh);
   if(alarmState(fresh).alarm)throw Error('设备仍报告脱落，报警保持。');
   notify('已确认脱落报警，历史记录保留。');
   return;
 }
 if(cmd==='CAL'){
   if(wireless)throw Error('静置校准请通过 USB 连接；无线可查看和调整偏移');
   if(dirty)throw Error('请先应用或撤销未完成的修改');
   const rev=edit,rows=[];
   for(let i=0;i<32;i++){
     const r=await client.send('READ');
     if(!r.imu||r.strength.some(Boolean)||r.running.some(Boolean)||rev!==edit)throw Error('校准中断，请归零并检查 IMU 和编辑状态');
     rows.push([...r.xyz,r.gyroZ]);show(r);
     $('status').textContent='请保持静止 '+(i+1)+'/32';
     await new Promise(resolve=>setTimeout(resolve,65));
   }
   const p=form();
   ['ax','ay','az','gz'].forEach((k,i)=>{
     const a=rows.map(row=>row[i]);
     if(Math.max(...a)-Math.min(...a)>(i===3?1000:50))throw Error('运动过大，请静置后重试');
     p[k]=Math.round(a.reduce((sum,v)=>sum+v,0)/a.length)-(i===2?1000:0);
   });
   if(rev!==edit)throw Error('校准期间参数发生变化，未应用');
   encode(p);fill(p);changed();await apply();return;
 }
 if(cmd==='CLEAR'&&prompt('永久清除调参配置、时钟校准和独立默认备份，无法撤销。请输入“清除”确认。')!=='清除'){
   notify('已取消清除，未删除参数。');return;
 }
 if(['DEFAULT','OFF','REBOOT'].includes(cmd)&&!confirm({
   DEFAULT:'覆盖设备上的独立默认备份？',
   OFF:'关闭设备？未保存的修改会丢失。',REBOOT:'立即重启？未保存的修改会丢失。'
 }[cmd]))return;
 if(cmd==='EXPORT'){
   const r=await client.send('READ');show(r);
   downloadDeviceConfig(deviceConfigExport(r));notify('已导出设备实际读回值，未发送的编辑不在其中');return;
 }
 clearTimeout(timer);timer=undefined;
 if(['SAVE','DEFAULT'].includes(cmd)){
   // Do not persist a different client's value while the editor shows ours.
   const beforeEdit=edit;
   const fresh=await client.send('READ');
   show(fresh);
   if(beforeEdit!==edit)throw Error('读取期间发生编辑，请确认后重试');
   if(fresh.active!==editorBase)throw Error('其他入口已更改临时参数，请先读取全部参数，未保存');
   if(dirty)await apply(true);
   if(beforeEdit!==edit)throw Error('应用期间发生编辑，未保存，请确认后重试');
 }
 const rev=edit,r=await client.send(cmd);
 show(r,rev===edit);
 if(cmd==='SAVE'&&r.saved!==r.active)throw Error('保存未确认');
 if(cmd==='CLEAR'&&!isCleared(r))
   throw Error('清参未确认，请读回核对');
 notify(messages[cmd]);
 if(cmd==='REBOOT'||cmd==='OFF'||(wireless&&!decode(r.active).ble)){
   await client.close();disconnected();
 }
}
async function clockAction(id){
 if(!last)throw Error('请先连接设备');
 if(id==='clockCalc'){
   $('clockInput').value=estimateHz(last.clockHz,$('clockTarget').valueAsNumber,$('clockMeasured').valueAsNumber);
   notify('已填入估值，尚未修改设备');return;
 }
 if(dirty)throw Error('请先处理普通参数的未完成编辑');
 const save=id==='clockSave';
 const hz=id==='clockReset'?0:id==='clockUndo'?last.savedClockHz:$('clockInput').valueAsNumber;
 if(!validHz(hz))throw Error('时钟请填 0 或 1,800,000–2,300,000 之间的整数 Hz');
 if(save&&last.clockHz!==hz)throw Error('请先临时应用并复测');
 const prev=last,fresh=await client.send('READ');
 show(fresh);
 if(fresh.clockHz!==prev.clockHz||fresh.savedClockHz!==prev.savedClockHz||fresh.trimSource!==prev.trimSource||fresh.oscTrim!==prev.oscTrim)
   throw Error('设备时钟已改变，已更新读回值，请核对后重试');
 const r=await client.send((save?'CLOCKSAVE ':'CLOCK ')+hz);
 show(r);
 if(r.clockHz!==hz || r.savedClockHz!==(save?hz:prev.savedClockHz))
   throw Error('时钟校准回读与预期不符，请重新读取');
 $('clockInput').value=hz;
 notify(save?'已单独保存本板时钟':r.clockHz===r.savedClockHz?'时钟与保存值一致':'时钟已临时应用，未写入 Flash');
}
build();fill({...Object.fromEntries([...fields,...leadFields].map(([k,v])=>[k,v])),alias:''});refresh();
$('clockInput').oninput=refresh;
for(const id of ['clockCalc','clockApply','clockSave','clockUndo','clockReset'])
 $(id).onclick=()=>run(()=>clockAction(id));
$('usb').onclick=()=>connect(false);$('bleLink').onclick=()=>connect(true);
$('reconnect').onclick=()=>connect(true,previousBle);
async function disconnectNow(){
 clearTimeout(timer);
 await client.close();disconnected();notify('已断开，未保存的临时值保留至设备重启');
}
$('disconnect').onclick=()=>{
 if(!polling)return run(disconnectNow);
 disconnectRequested=true;
 clearTimeout(timer);refresh();
};
document.querySelectorAll('[data-cmd]').forEach(b=>b.onclick=()=>run(()=>action(b.dataset.cmd)));
$('file').onchange=()=>run(async()=>{
 const file=$('file').files[0];$('file').value='';
 if(!file)return;
 if(file.size>16000)throw Error('请选择配置文件，不是固件包');
 const p=importConfig(JSON.parse(await file.text()),$('source').value);
 if(wireless && !p.ble)throw Error('此配置关闭蓝牙，请通过 USB 导入');
 if(!confirm('导入后将覆盖当前临时参数，不会自动保存。继续？'))return;
 fill(p);changed();await apply();
});
setInterval(()=>{
 if(client&&last&&!busy&&$('poll').checked&&performance.now()>=nextPoll){
   nextPoll=performance.now()+pollDelay();
   polling=true;
   run(async()=>{
     try{show(await client.send('READ'));}
     finally{
       polling=false;
       const close=disconnectRequested;
       disconnectRequested=false;
       if(close&&client){refresh();await disconnectNow();}
     }
   });
 }
},250);
