// 六维工作流平台本机小助手。只用 Go 标准库，单个 exe，不需要安装运行环境。
//
//	双击下载的程序   安装、绑定账号，然后常驻托盘（install.go）
//	LiuweiHelper run 常驻：同步状态、领取任务、打开 Codex（work.go）
//	LiuweiHelper mcp 由 Codex 启动，提供建模和提交工具（mcp.go）
package main

import (
	"os"
	"time"
)

const (
	appVersion = "0.1.0"
	appName    = "六维小助手"
)

func main() {
	mode := ""
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	switch mode {
	case "mcp":
		serveMCP(os.Stdin, os.Stdout)
	case "run":
		if singleInstance(25 * time.Second) {
			go syncLoop()
			runTray()
		}
	default:
		install()
	}
}
