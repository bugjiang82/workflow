# ArchFlow Local Bridge（本机小助手）

装在设计师 Windows 电脑上的托盘程序，把服务器的建模/制图指令转给本机 SketchUp 与 AutoCAD。

**状态：Milestone 2 开发，目前只有目录占位。**

- 协议类型：`packages/shared-types/src/index.ts` 中的 `BridgeHeartbeat`、`BridgeCommandName`
- 复用对象：`D:\SU` 中的 CAD2SU 工程与 `su_extension/`（`cad2su_bridge.rbz`），只增量补 `export_scenes`，不重写
