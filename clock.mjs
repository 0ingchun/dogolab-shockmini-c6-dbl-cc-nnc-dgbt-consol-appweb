export const nominalHz=2000000;
export const sources=['未取得','库默认值','硬件寄存器','OTP 副本'];
export function validHz(hz){
 return Number.isInteger(hz) && (hz===0 || (hz>=1800000 && hz<=2300000));
}
export function checkClock(r){
 if(!validHz(r.clockHz)||!validHz(r.savedClockHz)||!Number.isInteger(r.trimSource)||
    !sources[r.trimSource]||!Number.isInteger(r.oscTrim)||r.oscTrim<0||r.oscTrim>255)
   throw Error('时钟校准回读无效，请重新连接');
}
export function estimateHz(current,ms,us){
 if(!validHz(current)||!Number.isInteger(ms)||ms<10||ms>1000||
    (ms>100 && ms%(ms>600?10:5))||!Number.isFinite(us)||us<=0)
   throw Error('请填写协议实际周期（10–1000 ms）和示波器实测的同极性周期（µs）');
 const ticks=Math.round((current||nominalHz)*ms/1000);
 const hz=Math.round(ticks*1e6/us);
 if(!hz||!validHz(hz))throw Error('估算超出 1,800,000–2,300,000 Hz，请核对单位和周期，未应用');
 return hz;
}
