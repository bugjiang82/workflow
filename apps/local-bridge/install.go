package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
)

// 网页下载时附在程序末尾的内容：JSON + 4 字节长度 + 标记（见 apps/api 的 bridge/routes.ts）
const magic = "LIUWEI-HELPER-1"

type bundle struct{ Server, Cert, Code string }

func splitBundle(exe []byte) (program []byte, b bundle, err error) {
	tail := len(magic) + 4
	if len(exe) < tail || !bytes.HasSuffix(exe, []byte(magic)) {
		return exe, b, errors.New("没有绑定信息")
	}
	end := len(exe) - tail
	size := int(binary.LittleEndian.Uint32(exe[end:]))
	if size > end {
		return exe, b, errors.New("程序不完整，请重新下载")
	}
	return exe[:end-size], b, json.Unmarshal(exe[end-size:end], &b)
}

func installedExe() string { return filepath.Join(dataDir(), "LiuweiHelper.exe") }

func install() {
	self, _ := os.Executable()
	exe, err := os.ReadFile(self)
	if err != nil {
		alert("读取程序失败：" + err.Error())
		return
	}
	program, b, err := splitBundle(exe)
	if err != nil {
		if _, e := loadConfig(); e == nil && fileExists(installedExe()) {
			startInstalled()
			return
		}
		alert("请从六维工作流平台网页上下载小助手，再双击运行。")
		return
	}
	if !confirm("将把这台电脑绑定到你在六维工作流平台的账号，并做三件事：\n\n1. 给 SketchUp 装一个连接插件\n2. 在 Codex 设置里加一组建模工具\n3. 开机后自动在后台运行\n\n以后可以在右下角托盘图标里卸载。继续吗？") {
		return
	}
	if err := setup(program, b); err != nil {
		alert("安装没有完成：" + err.Error())
		return
	}
	startInstalled()
	msg := "安装好了，右下角托盘里能看到六维小助手。\n\n如果 SketchUp 或 Codex 正开着，请各重启一次。\n之后在网页的「SU 建模」里选「我的电脑」就能用。"
	if len(pluginDirs()) == 0 {
		msg += "\n\n注意：没有找到 SketchUp，装好并打开过一次后，请重新运行这个程序。"
	}
	if !codexInstalled() {
		msg += "\n\n注意：没有检测到 Codex 桌面版，请先安装并登录。"
	}
	alert(msg)
}

func setup(program []byte, b bundle) error {
	cfg := Config{Server: b.Server, Cert: b.Cert}
	var out struct{ Token, DisplayName string }
	if err := newClient(cfg).post("/api/bridge/pair", map[string]string{"code": b.Code, "deviceName": hostName(), "platform": runtime.GOOS}, &out); err != nil {
		return err
	}
	cfg.Token, cfg.User = out.Token, out.DisplayName
	if err := os.MkdirAll(dataDir(), 0o700); err != nil {
		return err
	}
	// 正在运行的程序不能覆盖，但可以改名
	old := installedExe() + ".old"
	os.Remove(old)
	os.Rename(installedExe(), old)
	if err := os.WriteFile(installedExe(), program, 0o755); err != nil {
		return err
	}
	for _, d := range pluginDirs() {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(d, connectorFile), connectorRB, 0o644); err != nil {
			return err
		}
	}
	if err := registerCodex(); err != nil {
		return err
	}
	if err := setAutostart(true); err != nil {
		return err
	}
	return writeJSON(configPath(), cfg)
}

func startInstalled() { exec.Command(installedExe(), "run").Start() }

// uninstall 撤销 setup 做过的改动，任务文件夹保留
func uninstall() {
	setAutostart(false)
	for _, d := range pluginDirs() {
		os.Remove(filepath.Join(d, connectorFile))
	}
	unregisterCodex()
	os.RemoveAll(suDir())
	os.RemoveAll(jobsDir())
	os.Remove(configPath())
}

/* ---------- Codex 设置 ---------- */

func codexConfig() string {
	dir := os.Getenv("CODEX_HOME")
	if dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, ".codex")
	}
	return filepath.Join(dir, "config.toml")
}

const blockStart, blockEnd = "# >>> 六维小助手，由程序自动维护", "# <<< 六维小助手"

var codexBlock = regexp.MustCompile(`(?s)\r?\n?` + regexp.QuoteMeta(blockStart) + `.*?` + regexp.QuoteMeta(blockEnd) + `\r?\n?`)

// registerCodex 把建模工具写进 Codex 的用户设置，只增改自己的一段，其余原样保留
func registerCodex() error {
	path := codexConfig()
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	rest := codexBlock.ReplaceAll(old, nil)
	if bytes.Contains(rest, []byte("[mcp_servers.liuwei]")) {
		return errors.New("Codex 设置里已有同名工具 liuwei，请先在 Codex 设置中删除它")
	}
	body := fmt.Sprintf("[mcp_servers.liuwei]\ncommand = %s\nargs = [\"mcp\"]\nstartup_timeout_sec = 30\ntool_timeout_sec = 900\n", strconv.Quote(installedExe()))
	// 装了 CAD2SU 又没在 Codex 里配置过，一并接上；用户自己配置过就不动
	if dir := cad2suDir(); dir != "" && !bytes.Contains(rest, []byte("[mcp_servers.cad2su]")) {
		if exe := filepath.Join(dir, ".venv", "Scripts", "cad2su-mcp.exe"); fileExists(exe) {
			body += fmt.Sprintf("\n[mcp_servers.cad2su]\ncommand = %s\nstartup_timeout_sec = 60\ntool_timeout_sec = 600\n\n[mcp_servers.cad2su.env]\nCAD2SU_WORKSPACE = %s\n", strconv.Quote(exe), strconv.Quote(dir))
		}
	}
	next := fmt.Sprintf("%s\n%s\n%s%s\n", bytes.TrimRight(rest, "\r\n"), blockStart, body, blockEnd)
	if next == string(old) {
		return nil
	}
	return replaceFile(path, old, []byte(next))
}

func unregisterCodex() {
	path := codexConfig()
	if old, err := os.ReadFile(path); err == nil && codexBlock.Match(old) {
		replaceFile(path, old, codexBlock.ReplaceAll(old, []byte("\n")))
	}
}

// replaceFile 第一次改动前留一份备份
func replaceFile(path string, old, next []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if backup := path + ".liuwei-backup"; len(old) > 0 && !fileExists(backup) {
		if err := os.WriteFile(backup, old, 0o600); err != nil {
			return err
		}
	}
	if err := os.WriteFile(path+".liuwei-tmp", next, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".liuwei-tmp", path)
}

/* ---------- SketchUp ---------- */

// cad2suDir 找本机已有的 CAD2SU（github.com/bugjiang82/cad2su）。图纸解析、建模和核验都交给它
func cad2suDir() string {
	home, _ := os.UserHomeDir()
	for _, d := range []string{os.Getenv("CAD2SU_HOME"), `D:\SU`, `D:\cad2su`, `C:\cad2su`, filepath.Join(home, "cad2su")} {
		if d != "" && fileExists(cad2suSkill(d)) {
			return d
		}
	}
	return ""
}
func cad2suSkill(dir string) string {
	return filepath.Join(dir, "skills", "cad-to-sketchup", "SKILL.md")
}

func pluginDirs() []string {
	found, _ := filepath.Glob(filepath.Join(os.Getenv("APPDATA"), "SketchUp", "SketchUp 20*"))
	dirs := []string{}
	for _, d := range found {
		dirs = append(dirs, filepath.Join(d, "SketchUp", "Plugins"))
	}
	return dirs
}

// startSketchUp 打开装好的最新版本
func startSketchUp() bool {
	for _, pattern := range []string{`SketchUp 20*\SketchUp\SketchUp.exe`, `SketchUp 20*\SketchUp.exe`} {
		found, _ := filepath.Glob(filepath.Join(os.Getenv("ProgramFiles"), "SketchUp", pattern))
		if len(found) > 0 {
			return exec.Command(found[len(found)-1]).Start() == nil
		}
	}
	return false
}
