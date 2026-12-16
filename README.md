# DOGOLAB C6 DGBT · Web 1.15.0

**仅台架验证，禁止连接人体。** CH1/CH2 幅度偏差和带载电极脱落检测尚未通过硬件验收。config-16 至 18 在脱落报警后仍可继续输出。config-17 起支持播放中调参。config-18 支持报警自动恢复，网页与 App 2A59 共用通道状态，双路合并报警无法定位到单路。未报警不能证明负载已接通。软件状态不代表负载实测值。

[打开调参页](https://0ingchun.github.io/dogolab-shockmini-c6-dbl-cc-nnc-dgbt-consol-appweb/) · [USB 升级](usb-update.html) · [蓝牙升级](ble-update.html) · [首刷](usb-install.html)

仅适配 DOGOLAB ESP32-C6 DGBT config-13 至 18，不适用于 C3、RAW 或原版设备。使用支持 Web Serial 或 Web Bluetooth 的浏览器。调参广播默认关闭。正常按键版开机长按约 0.85 秒后松开，关机长按约 1.5 秒。full 只表示正常按键构建。

首次烧录将清空整片 Flash，不用于保留参数的升级。仓库仅包含静态上位机，不提供固件和个人配置。第三方 esptool-js 许可见 [LICENSE-esptool-js](vendor/LICENSE-esptool-js)。
