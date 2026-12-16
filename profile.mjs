import {requireFirmware,leadReportOnly} from './firmware-version.mjs?v=1.15.0';
export const fields=[
  ["mode",0,0,1,"刺激模式",""],
  ["ramp",75,0,500,"包络上升时间","ms"],
  ["shape",100,0,100,"半正弦混合","%"],
  ["width",100,10,100,"满幅单相宽度","µs"],
  ["gap",10,10,500,"正负相间隔","µs"],
  ["limitA",200,1,200,"A 通道上限","档"],
  ["limitB",200,1,200,"B 通道上限","档"],
  ["stopCharge",1,0,1,"充电时中止输出",""],
  ["brightness",12,0,255,"指示灯亮度",""],
  ["timeout",5,0,1440,"开机未连接自动关机","min"],
  ["gain",1000,900,1100,"电压增益","‰"],
  ["offset",0,-200,200,"电压偏移","mV"],
  ["low",3400,3100,3900,"低电量提醒","mV"],
  ["off",3000,3000,3500,"关机阈值","mV"],
  ["paw",1,0,1,"内置爪印",""],
  ["power",6,-12,9,"蓝牙发射功率","dBm"],
  ["ble",0,0,1,"启用蓝牙调参和 OTA",""],
  ["ax",0,-250,250,"X 零偏","mg"],
  ["ay",0,-250,250,"Y 零偏","mg"],
  ["az",0,-250,250,"Z 零偏","mg"],
  ["gz",0,-5000,5000,"Z 角速度零偏","m°/s"]
];
export function factoryLine(alias){
 return fields.map(f=>f[1]).concat(alias).join(',');
}
export function isCleared(r){
 // The advertising name can still be the previous one until restart.
 const alias=r.factoryAlias===undefined?'DogoLabC6':r.factoryAlias;
 if(typeof alias!=='string'||! /^(?:dogoLabDblCcC6-[0-9A-F]{6}|DogoLabC6)$/.test(alias))return false;
 return !r.backup&&r.active===r.saved&&r.active===factoryLine(alias)&&!r.clockHz&&!r.savedClockHz;
}
export const leadFields=[
 ['leadCustom',0,0,1,'自定义脱落检测参数',''],
 ['leadMode',0,0,2,'检测方式',''],
 ['leadHigh',240,1,4095,'高阈值','码'],
 ['leadLow',16,1,4095,'低阈值','码'],
 ['leadDelay',240,1,1200,'检测延时','ticks']
];
export function customLead(p){
 return leadFields.some(([k,d])=>p[k]!==d);
}
export function reportsLeadOnly(r){
 return leadReportOnly(r?.firmware);
}
export function loadLabel(r,i){
 const code=r.channelStatus?.[i];
 if(r.systemFault)return '系统故障';
 if(code===3)return '双路报警，来源未定';
 if(code===1)return '脱落报警';
 if(code===0)return '未检测';
 if(code===2)return '运行中，未报脱落';
 return '状态未知';
}
export function outputLed(r){
 const rgb=r?.led?.[1];
 if(rgb===0)return 'off';
 if(!Number.isInteger(rgb)||rgb<0||rgb>0xffffff)return 'unknown';
 if((rgb&0xffff)===0)return 'red';
 if((rgb&0xff00ff)===0)return 'green';
 return 'unknown';
}
export function alarmState(r){
 const legacy=r.fault??0;
 const system=legacy===3?0:legacy;
 const reportOnly=reportsLeadOnly(r);
 if(reportOnly||r.firmware?.includes('-config-15-')||r.systemFault!==undefined||r.lead?.active!==undefined){
   if(!Number.isInteger(r.fault)||legacy<0||legacy>6||r.systemFault!==system||
      ![0,1].includes(r.lead?.active)||(legacy===3&&(reportOnly||!r.lead.active))||
      (r.lead.active&&(!r.lead.trips||(!reportOnly&&!legacy))))
     throw Error('系统故障与脱落报警状态不一致，请重新读取');
   return {system,alarm:!!r.lead.active};
 }
 return {system,alarm:legacy===3};
}
export function checkLead(h){
 if(!h||!['mask','mode','high','low','delay','trips','tripMask','flags','analog'].every(k=>Number.isInteger(h[k])&&h[k]>=0)||
    h.mask>3||h.tripMask>3||h.mode>2||h.high>4095||h.low>4095||h.delay>1200||h.flags>255||h.analog>255)
   throw Error('脱落检测状态无效，请重新读取');
 const event={tripAt:0xffffffff,tripMode:2,tripHigh:4095,tripLow:4095,tripDelay:1200};
 if(Object.keys(event).some(k=>k in h)&&!Object.entries(event).every(([k,max])=>
     Number.isInteger(h[k])&&h[k]>=0&&h[k]<=max))throw Error('脱落报警记录不完整，请重新读取');
 const arrays={peakNa:100000000,tripPeakNa:100000000,vdac:1023,tripVdac:1023};
 if(Object.keys(arrays).some(k=>k in h)&&(!('tripAt' in h)||!Object.entries(arrays).every(([k,max])=>
    Array.isArray(h[k])&&h[k].length===2&&h[k].every(v=>Number.isInteger(v)&&v>=0&&v<=max))))
   throw Error('脱落诊断快照不完整，请重新读取');
}
export function encode(p){
  const values=fields.map(([k,,lo,hi,label])=>{
    if(!Number.isInteger(p[k])||p[k]<lo||p[k]>hi)throw Error(label+' 请填写 '+lo+'–'+hi+' 的整数');
    return p[k];
  });
  if(p.low<=p.off)throw Error('低电量提醒必须高于关机阈值');
  if(typeof p.alias!=='string'||!/^[A-Za-z0-9_-]{1,24}$/.test(p.alias))throw Error('别名限 1–24 个字母、数字、短横线或下划线');
  values.push(p.alias);
  if(customLead(p)){
    values.push('L1');
    for(const [k,,lo,hi,label] of leadFields){
      if(!Number.isInteger(p[k])||p[k]<lo||p[k]>hi)throw Error(label+' 请填写 '+lo+'–'+hi+' 的整数');
      values.push(p[k]);
    }
  }
  return values.join(',');
}
export function decode(line){
  const parts=line.split(',');
  const p=Object.fromEntries(fields.map(([k],i)=>[k,Number(parts[i])]));
  p.alias=parts[fields.length];
  const tail=parts.slice(fields.length+1);
  if(tail.length&&(tail.length!==leadFields.length+1||tail[0]!=='L1'))throw Error('脱落检测字段不匹配');
  leadFields.forEach(([key,d],i)=>p[key]=tail.length?Number(tail[i+1]):d);
  if(encode(p)!==line)throw Error('调参字段不匹配');
  return p;
}
export function importConfig(data,key){
  if(data.format!=='dogolab-c6-dgbt-complete-config'||data.schema!==1)throw Error('请选择 C6 DGBT 配置 JSON');
  requireFirmware(data.device_identity?.firmware);
  if(!data[key])throw Error('文件没有这项配置');
  return decode(encode(data[key]));
}
