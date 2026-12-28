package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Codex 按 MCP 协议启动本程序：标准输入输出上每行一条 JSON-RPC 消息

type rpc struct {
	ID     json.RawMessage `json:"id,omitempty"`
	Method string          `json:"method"`
	Params struct {
		ProtocolVersion string          `json:"protocolVersion"`
		Name            string          `json:"name"`
		Arguments       json.RawMessage `json:"arguments"`
	} `json:"params"`
}
type obj = map[string]any

type toolArgs struct {
	TaskID  string `json:"task_id"`
	Code    string `json:"code"`
	View    string `json:"view"`
	Summary string `json:"summary"`
}

func tool(name, desc string, hints obj, props obj) obj {
	required := []string{"task_id"}
	all := obj{"task_id": obj{"type": "string", "description": "任务编号"}}
	for k, v := range props {
		all[k] = v
		required = append(required, k)
	}
	return obj{"name": name, "description": desc, "annotations": hints, "inputSchema": obj{"type": "object", "properties": all, "required": required}}
}

var tools = []obj{
	tool("read_task", "读取六维工作流平台交给本机的任务：要求、参数、设计摘要和资料文件的位置。最先调用。", obj{"readOnlyHint": true}, nil),
	tool("sketchup_start", "在 SketchUp 里建立或打开本任务的模型文件。建模前调用一次，之后的操作只作用于这个文件。", obj{"readOnlyHint": false, "destructiveHint": false}, nil),
	tool("sketchup_run_ruby", "在本任务的模型里执行一段 SketchUp Ruby 代码，返回输出、返回值和模型概况。整段是一步可撤销的操作，报错会自动还原。长度写成 2900.mm。只用于建模，不要读写其他文件或访问网络。",
		obj{"readOnlyHint": false, "destructiveHint": true, "openWorldHint": false}, obj{"code": obj{"type": "string"}}),
	tool("sketchup_look", "看一眼当前模型，返回图片。", obj{"readOnlyHint": true},
		obj{"view": obj{"type": "string", "description": "iso、iso_back、top、front、back、left、right、current，或已保存的场景名"}}),
	tool("submit_result", "保存模型、导出白模图，连同说明一起提交到平台。提交后任务结束，建模确认无误后才调用。", obj{"readOnlyHint": false, "destructiveHint": false, "openWorldHint": true},
		obj{"summary": obj{"type": "string", "description": "给设计师看的中文说明：做了什么、哪些地方是自己的假设、还需要人工核对什么"}}),
}

func serveMCP(in io.Reader, out io.Writer) {
	enc := json.NewEncoder(out)
	enc.SetEscapeHTML(false)
	lines := bufio.NewReaderSize(in, 1<<16)
	for {
		line, err := lines.ReadBytes('\n')
		var m rpc
		if json.Unmarshal(line, &m) == nil && len(m.ID) > 0 && m.Method != "" {
			reply := obj{"jsonrpc": "2.0", "id": m.ID}
			switch m.Method {
			case "initialize":
				v := m.Params.ProtocolVersion
				if v == "" {
					v = "2025-06-18"
				}
				reply["result"] = obj{"protocolVersion": v, "capabilities": obj{"tools": obj{}}, "serverInfo": obj{"name": "liuwei", "title": appName, "version": appVersion}}
			case "ping":
				reply["result"] = obj{}
			case "tools/list":
				reply["result"] = obj{"tools": tools}
			case "tools/call":
				var a toolArgs
				json.Unmarshal(m.Params.Arguments, &a)
				content, err := callTool(m.Params.Name, a)
				if err != nil {
					content = []obj{text(err.Error())}
				}
				reply["result"] = obj{"content": content, "isError": err != nil}
			default:
				reply["error"] = obj{"code": -32601, "message": "不支持的方法"}
			}
			enc.Encode(reply)
		}
		if err != nil {
			return
		}
	}
}

func text(s string) obj { return obj{"type": "text", "text": s} }

func callTool(name string, a toolArgs) ([]obj, error) {
	job, err := loadJob(a.TaskID)
	if err != nil {
		return nil, err
	}
	switch name {
	case "read_task":
		return []obj{text(describe(job))}, nil
	case "sketchup_start":
		args := obj{}
		for _, f := range job.Task.Files {
			if f.Stage == "su_model" { // 上一版模型，在它的副本上继续
				args["base"] = slash(filepath.Join(job.Folder, sourceFolder, f.FileName))
			}
		}
		return suText(job, "start", args)
	case "sketchup_run_ruby":
		return suText(job, "ruby", obj{"code": a.Code})
	case "sketchup_look":
		file := filepath.Join(dataDir(), "look-"+job.Task.RunID+".png")
		defer os.Remove(file)
		if _, err := suCall(job, "look", obj{"view": a.View, "file": slash(file)}, 2*time.Minute); err != nil {
			return nil, err
		}
		b, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		return []obj{{"type": "image", "mimeType": "image/png", "data": base64.StdEncoding.EncodeToString(b)}}, nil
	case "submit_result":
		return submit(job, a.Summary)
	}
	return nil, errors.New("没有这个工具")
}

func suText(job Job, cmd string, args obj) ([]obj, error) {
	r, err := suCall(job, cmd, args, 10*time.Minute)
	if err != nil {
		return nil, err
	}
	return []obj{text(string(r))}, nil
}

func submit(job Job, summary string) ([]obj, error) {
	cfg, err := loadConfig()
	if err != nil {
		return nil, errors.New("小助手还没有绑定账号")
	}
	dir := filepath.Join(job.Folder, resultFolder)
	raw, err := suCall(job, "finish", obj{"folder": slash(dir)}, 10*time.Minute)
	if err != nil {
		return nil, err
	}
	var out struct{ Files []string }
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	paths := []string{}
	for _, f := range out.Files {
		// 只上传成果文件夹里的文件
		if p := filepath.Join(dir, filepath.Base(slash(f))); fileExists(p) {
			paths = append(paths, p)
		}
	}
	c := newClient(cfg)
	c.log(job.Task.RunID, fmt.Sprintf("正在上传模型和 %d 张白模图", len(paths)-1))
	if err := c.upload(job.Task.RunID, paths); err != nil {
		return nil, fmt.Errorf("上传失败，%w", err)
	}
	if err := c.finish(job.Task.RunID, clip(summary, 19000), ""); err != nil {
		return nil, err
	}
	dropJob(job.Task.RunID)
	return []obj{text("已提交到平台，任务完成。模型保留在 " + modelPath(job))}, nil
}

func describe(j Job) string {
	t := j.Task
	var b strings.Builder
	section := func(title, body string) {
		if strings.TrimSpace(body) != "" {
			fmt.Fprintf(&b, "## %s\n%s\n\n", title, body)
		}
	}
	section("项目", t.Title)
	if t.Description != nil {
		section("项目说明", *t.Description)
	}
	section("设计师的要求", t.Prompt)
	params, _ := json.MarshalIndent(t.Params, "", "  ")
	section("参数（长度单位：毫米）", string(params))
	section("设计摘要", t.Brief)
	names := map[string]string{"brief": "基础资料", "cad_layout": "CAD 图纸", "render_image": "效果图", "su_model": "上一版模型"}
	files := ""
	for _, f := range t.Files {
		files += fmt.Sprintf("- %s：%s\n", names[f.Stage], filepath.Join(j.Folder, sourceFolder, f.FileName))
	}
	if files == "" {
		files = "没有资料文件"
	}
	section("资料文件", files)
	section("怎么做", agentsMD)
	if dir := cad2suDir(); dir != "" {
		section("这台电脑装有 CAD2SU", "位置："+dir+"\n按 CAD 建模时，先完整阅读 "+cad2suSkill(dir)+" 并按它的流程做：解析图纸、生成清单、二维核对、分阶段建模、回读核验。优先用 cad2su 这组工具；没有的话在该文件夹里用命令行 uv run cad2su。")
	} else {
		section("这台电脑没有 CAD2SU", "图纸由你自己解析：DXF 可用 Python 的 ezdxf 读取，DWG 先用 ODA File Converter 转成 DXF。需要安装东西时先征得设计师同意。")
	}
	return b.String()
}

func fileExists(p string) bool { i, err := os.Stat(p); return err == nil && !i.IsDir() }
