# 六维工作流平台本机小助手

装在设计师 Windows 电脑上的托盘程序，把「SU 建模」任务交给本机的 Codex 桌面版和 SketchUp，再把成果传回平台。Go 编写，只用标准库，单个 exe，不需要安装运行环境。

## 使用

1. 网页右上角「本机未连接」→「下载小助手」，双击运行并确认
2. SketchUp 或 Codex 正开着的话各重启一次
3. 在「SU 建模」里选「我的电脑」并运行，Codex 会打开并填好要求，由设计师点发送

小助手会改动三处，卸载时（托盘图标 → 卸载小助手）全部撤销：SketchUp 插件目录里的 `liuwei_connector.rb`、Codex `config.toml` 里带标记的一段（首次改动前备份为 `config.toml.liuwei-backup`）、当前用户的开机启动项。任务文件放在用户目录的「六维工作流平台」。

## 结构

| 文件 | 内容 |
|---|---|
| `install.go` | 绑定、安装、卸载，读写 Codex 设置，查找 SketchUp 和 CAD2SU |
| `work.go` | 同步、领取任务、下载资料、打开 Codex |
| `mcp.go` | 提供给 Codex 的工具：`read_task`、`sketchup_start`、`sketchup_run_ruby`、`sketchup_look`、`submit_result` |
| `sketchup.go`、`liuwei_connector.rb` | 与 SketchUp 之间通过用户目录下的文件收发指令，不开网络端口 |
| `api.go` | 与平台通信，只信任系统证书和随程序下发的那一张 |
| `windows.go` | 弹窗、托盘、链接等系统调用；`other.go` 仅供非 Windows 上跑测试 |
| `AGENTS.md` | 写进任务文件夹、给 Codex 看的建模要求 |

- 建模复用 [CAD2SU](https://github.com/bugjiang82/cad2su)：在 `CAD2SU_HOME`、`D:\SU`、`D:\cad2su`、`C:\cad2su` 或用户目录下找到就接上，它的插件与本插件互不影响
- 插件只操作本任务的模型文件；设计师有没保存的模型时拒绝开始
- 程序没有代码签名，Windows 会提示「无法识别的应用」

## 测试

```bash
go test ./...
GOOS=windows CGO_ENABLED=0 go build -ldflags "-s -w -H windowsgui" -o LiuweiHelper.exe .
```
