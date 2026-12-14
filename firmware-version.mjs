// Shared gate for running firmware, configuration exports and flash images.
export function requireFirmware(version,flavor){
  const match=typeof version==='string'&&/^20\d{2}-\d{2}-\d{2}-(full|bench)-c6dgbt-config-13-ble5-dglab3$/.exec(version);
  if(!match||match[0]!==version||(flavor&&flavor!==match[1]))
    throw Error('固件不匹配：仅支持 C6 DGBT config-13（BLE 5 / DG-LAB 3）按键版和按键保持测试版');
}
