// Shared gate for running firmware, configuration exports and flash images.
export const supportsLiveTuning=version=>!!version?.includes('-config-17-');
export const leadReportOnly=version=>supportsLiveTuning(version)||!!version?.includes('-config-16-');
export function firmwareLabel(pkg){
  const mode=pkg.mode==='production'?'正式版 · 长按电源键约 1 秒后松开启动':'按键保持测试版 · 自动锁存供电，忽略正常开关机按键';
  const tuning=supportsLiveTuning(pkg.version)?'支持播放中调参':'仅空闲时可调参';
  return mode+'\n'+tuning+' · '+(leadReportOnly(pkg.version)?'脱落仅报警，输出按波形指令继续':'脱落报警会停止两路输出');
}
export function requireFirmware(version,flavor){
  const match=typeof version==='string'&&/^20\d{2}-\d{2}-\d{2}-(full|bench)-c6dgbt-config-1[3-7]-ble5-dglab3$/.exec(version);
  if(!match||match[0]!==version||(flavor&&flavor!==match[1]))
    throw Error('固件不匹配：仅支持 C6 DGBT config-13 至 17（BLE 5 / DG-LAB 3）按键版和按键保持测试版');
}
