package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed liuwei_connector.rb
var connectorRB []byte

const connectorFile = "liuwei_connector.rb"

// 与 SketchUp 插件之间用用户目录下的文件传递指令，不开网络端口，网页和局域网都碰不到
func suDir() string { return filepath.Join(dataDir(), "sketchup") }

type suAlive struct {
	PID     int    `json:"pid"`
	Version string `json:"version"`
	Path    string `json:"path"` // 当前打开的模型
	fresh   bool
}

func suInstances() []suAlive {
	var list []suAlive
	files, _ := filepath.Glob(filepath.Join(suDir(), "alive-*.json"))
	for _, f := range files {
		var a suAlive
		info, err := os.Stat(f)
		if err != nil || readJSON(f, &a) != nil {
			continue
		}
		age := time.Since(info.ModTime())
		if age > 24*time.Hour {
			os.Remove(f)
			continue
		}
		a.fresh = age < 30*time.Second
		list = append(list, a)
	}
	return list
}

func suVersion() string {
	for _, a := range suInstances() {
		if a.fresh {
			return a.Version
		}
	}
	return ""
}

var errNoSketchUp = errors.New("SketchUp 没有连接。请设计师打开 SketchUp 并新建一个模型；如果已经打开，重启一次 SketchUp")

// suCall 把指令交给 SketchUp 并等待结果。start 可用任意一个窗口，其余指令只发给打开着本任务模型的窗口
func suCall(job Job, cmd string, args map[string]any, timeout time.Duration) (json.RawMessage, error) {
	pid := 0
	model := slash(modelPath(job))
	for _, a := range suInstances() {
		if a.fresh && (strings.EqualFold(slash(a.Path), model) || (cmd == "start" && pid == 0)) {
			pid = a.PID
		}
	}
	if pid == 0 {
		if cmd != "start" && suVersion() != "" {
			return nil, errors.New("SketchUp 当前打开的不是本任务的模型，请先调用 sketchup_start")
		}
		return nil, errNoSketchUp
	}
	args["cmd"], args["model"] = cmd, model
	id := fmt.Sprintf("%d-%d", pid, time.Now().UnixNano())
	req, res := filepath.Join(suDir(), "req-"+id+".json"), filepath.Join(suDir(), "res-"+id+".json")
	if err := writeJSON(req, args); err != nil {
		return nil, err
	}
	defer os.Remove(res)
	for end := time.Now().Add(timeout); time.Now().Before(end); time.Sleep(150 * time.Millisecond) {
		var out struct {
			OK     bool            `json:"ok"`
			Error  string          `json:"error"`
			Result json.RawMessage `json:"result"`
		}
		if readJSON(res, &out) != nil {
			continue
		}
		if !out.OK {
			return nil, errors.New(out.Error)
		}
		return out.Result, nil
	}
	if os.Remove(req) == nil {
		return nil, errors.New("SketchUp 没有响应。请设计师看一下 SketchUp 里是不是有弹窗没关")
	}
	return nil, errors.New("SketchUp 执行时间太长，仍在进行中。请等它结束后用 sketchup_look 检查，并把步骤拆小")
}

func modelPath(j Job) string { return filepath.Join(j.Folder, resultFolder, "模型.skp") }

// Windows 路径转成 Ruby 用的正斜杠
func slash(p string) string { return strings.ReplaceAll(p, `\`, "/") }
