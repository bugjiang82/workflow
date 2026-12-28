//go:build !windows

package main

import (
	"fmt"
	"os"
	"time"
)

// 非 Windows 只用于自动测试：不弹窗，链接写到标准错误
func alert(text string)                 { fmt.Fprintln(os.Stderr, text) }
func confirm(string) bool               { return os.Getenv("LIUWEI_TEST") != "" }
func openURL(url string) error          { fmt.Fprintln(os.Stderr, "OPEN", url); return nil }
func codexInstalled() bool              { return true }
func singleInstance(time.Duration) bool { return true }
func setAutostart(bool) error           { return nil }
func runTray()                          { select {} }
