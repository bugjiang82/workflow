package main

import (
	_ "embed"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

//go:embed AGENTS.md
var agentsMD string

const (
	sourceFolder = "资料"
	resultFolder = "成果"
)

var status atomic.Value // 托盘上显示的一句话

func setStatus(s string) { status.Store(s) }

// syncLoop 每 5 秒同步一次：上报状态、领取任务
func syncLoop() {
	setStatus("正在连接…")
	first, _ := loadConfig()
	for {
		wait := 5 * time.Second
		cfg, err := loadConfig()
		if err != nil || cfg.Token != first.Token {
			os.Exit(0) // 已卸载，或重新安装过：让位给新启动的程序
		}
		if err := syncOnce(newClient(cfg)); err == nil {
			setStatus("已连接：" + cfg.User)
		} else {
			setStatus(err.Error())
			wait = 15 * time.Second
			if isStatus(err, 401) {
				wait = time.Minute
			}
		}
		time.Sleep(wait)
	}
}

func syncOnce(c *Client) error {
	active := []string{}
	for _, j := range listJobs() {
		active = append(active, j.Task.RunID)
	}
	version := suVersion()
	in := map[string]any{"appVersion": appVersion, "codexReady": codexInstalled(), "suConnected": version != "", "suVersion": nil, "active": active}
	if version != "" {
		in["suVersion"] = version
	}
	var out struct {
		Cancelled []string `json:"cancelled"`
		Task      *Task    `json:"task"`
	}
	if err := c.post("/api/bridge/sync", in, &out); err != nil {
		return err
	}
	for _, id := range out.Cancelled {
		dropJob(id)
	}
	if out.Task != nil {
		if err := begin(c, *out.Task); err != nil {
			dropJob(out.Task.RunID)
			return c.finish(out.Task.RunID, "", clip("本机准备任务失败："+err.Error(), 400))
		}
	}
	return nil
}

// begin 下载资料、写好说明，然后打开 SketchUp 和 Codex。Codex 里只填好要求，由设计师自己点发送
func begin(c *Client, t Task) error {
	job := Job{Task: t, Folder: filepath.Join(workDir(), fmt.Sprintf("%s 第%d版 %s", safeName(t.Title, 24), t.Version, tail(t.RunID, 6)))}
	src := filepath.Join(job.Folder, sourceFolder)
	for _, d := range []string{src, filepath.Join(job.Folder, resultFolder)} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	used := map[string]bool{}
	for i := range t.Files {
		f := &t.Files[i]
		f.FileName = uniqueName(safeName(f.FileName, 120), used)
		if err := c.download(t.RunID, *f, filepath.Join(src, f.FileName)); err != nil {
			return fmt.Errorf("下载「%s」失败，%w", f.FileName, err)
		}
	}
	if err := os.WriteFile(filepath.Join(job.Folder, "AGENTS.md"), []byte(agentsMD), 0o644); err != nil {
		return err
	}
	if err := registerCodex(); err != nil {
		return err
	}
	if err := saveJob(job); err != nil {
		return err
	}
	c.log(t.RunID, fmt.Sprintf("「%s」已领取任务，下载了 %d 个文件", hostName(), len(t.Files)))
	if suVersion() == "" && startSketchUp() {
		c.log(t.RunID, "正在打开 SketchUp")
	}
	if err := openJob(job); err != nil {
		return err
	}
	c.log(t.RunID, "已在 Codex 里填好要求，请到电脑上点发送")
	return nil
}

func openJob(j Job) error {
	if err := openURL(codexLink(j)); err != nil {
		return fmt.Errorf("打不开 Codex，请确认这台电脑装了 Codex 桌面版（%w）", err)
	}
	return nil
}

// codexLink 打开新对话并填好要求，不会自动发送。Windows 限制链接约 2000 个字符，一个汉字要占 9 个，所以只写最必要的话
func codexLink(j Job) string {
	prompt := fmt.Sprintf("完成六维工作流平台的建模任务「%s」，任务编号 %s。先用 liuwei 的 read_task 读取要求，再按 AGENTS.md 的步骤做。", clip(j.Task.Title, 24), j.Task.RunID)
	// 空格要写成 %20，QueryEscape 的加号不会被还原
	esc := func(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") }
	return "codex://new?prompt=" + esc(prompt) + "&path=" + esc(j.Folder)
}

// safeName 去掉 Windows 文件名不允许的字符，也防止文件名里带路径
func safeName(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, s)
	s = strings.Trim(s, " .")
	ext := filepath.Ext(s)
	if utf8.RuneCountInString(s) > max && len(ext) < 10 {
		s = string([]rune(strings.TrimSuffix(s, ext))[:max-len(ext)]) + ext
	}
	stem := strings.ToUpper(strings.SplitN(s, ".", 2)[0])
	if len(stem) == 4 && stem[3] >= '0' && stem[3] <= '9' {
		stem = stem[:3] + "1"
	}
	if s == "" || strings.Contains(" CON PRN AUX NUL COM1 LPT1 ", " "+stem+" ") {
		s = "_" + s
	}
	return strings.TrimRight(s, " .")
}

func uniqueName(name string, used map[string]bool) string {
	ext := filepath.Ext(name)
	out := name
	for i := 2; used[strings.ToLower(out)]; i++ {
		out = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), i, ext)
	}
	used[strings.ToLower(out)] = true
	return out
}

func clip(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}
func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}
func hostName() string {
	h, _ := os.Hostname()
	if h == "" {
		h = "我的电脑"
	}
	return clip(h, 50)
}
