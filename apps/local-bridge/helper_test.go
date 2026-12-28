package main

import (
	"encoding/binary"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBundle(t *testing.T) {
	json := `{"server":"https://a","cert":"C","code":"x"}`
	size := binary.LittleEndian.AppendUint32(nil, uint32(len(json)))
	program, b, err := splitBundle([]byte("MZprogram" + json + string(size) + magic))
	if err != nil || string(program) != "MZprogram" || b.Server != "https://a" || b.Cert != "C" || b.Code != "x" {
		t.Fatal(string(program), b, err)
	}
	for _, bad := range []string{"", "MZprogram", "MZ\xff\xff\xff\x00" + magic} {
		if _, _, err := splitBundle([]byte(bad)); err == nil {
			t.Fatal(bad)
		}
	}
}

func TestNames(t *testing.T) {
	for in, want := range map[string]string{`..\..\a.dwg`: `_.._a.dwg`, "../x": "_x", "CON.txt": "_CON.txt", "com7": "_com7", "平面图 v2.dwg": "平面图 v2.dwg", "": "_", "a:b?.png": "a_b_.png"} {
		if got := safeName(in, 120); got != want {
			t.Errorf("%q → %q，应为 %q", in, got, want)
		}
	}
	if got := safeName(strings.Repeat("长", 200)+".dwg", 40); len([]rune(got)) != 40 || !strings.HasSuffix(got, ".dwg") {
		t.Error(got)
	}
	used := map[string]bool{}
	if a, b := uniqueName("A.dwg", used), uniqueName("a.dwg", used); a != "A.dwg" || b != "a (2).dwg" {
		t.Error(a, b)
	}
	if _, err := loadJob("../config"); err == nil {
		t.Error("任务编号不能带路径")
	}
}

func TestCodexConfig(t *testing.T) {
	t.Setenv("CODEX_HOME", t.TempDir())
	t.Setenv("LOCALAPPDATA", `C:\Users\张三\AppData\Local`)
	path := codexConfig()
	original := "model = \"gpt\"\r\n\r\n[mcp_servers.other]\r\ncommand = \"x\""
	os.WriteFile(path, []byte(original), 0o600)
	read := func() string { b, _ := os.ReadFile(path); return string(b) }
	for range 3 { // 重复写入不会越写越多
		if err := registerCodex(); err != nil {
			t.Fatal(err)
		}
	}
	got := read()
	if !strings.HasPrefix(got, original+"\n") || strings.Count(got, "[mcp_servers.liuwei]") != 1 || !strings.Contains(got, `command = "C:\\Users\\张三`) {
		t.Fatal(got)
	}
	// 其他软件在后面追加的内容要保留
	os.WriteFile(path, []byte(got+"[after]\nx = 1\n"), 0o600)
	registerCodex()
	if g := read(); !strings.Contains(g, "[after]\nx = 1") || strings.Count(g, "[mcp_servers.liuwei]") != 1 {
		t.Fatal(g)
	}
	unregisterCodex()
	if g := read(); strings.Contains(g, "liuwei") || !strings.Contains(g, "[mcp_servers.other]") || !strings.Contains(g, "[after]") {
		t.Fatal(g)
	}
	if b, _ := os.ReadFile(path + ".liuwei-backup"); string(b) != original {
		t.Error("备份应是最初的内容")
	}
	os.WriteFile(path, []byte("[mcp_servers.liuwei]\ncommand = \"mine\"\n"), 0o600)
	if registerCodex() == nil {
		t.Error("不能覆盖用户自己的同名设置")
	}
	os.Remove(filepath.Dir(path))
}

func TestCertificate(t *testing.T) {
	hits := 0
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hits++; r.URL.Path == "/go" {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
		}
	}))
	defer srv.Close()
	cert := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw}))
	if err := newClient(Config{Server: srv.URL, Cert: cert}).post("/", nil, nil); err != nil {
		t.Fatal("应信任随程序下发的证书", err)
	}
	if err := newClient(Config{Server: srv.URL}).post("/", nil, nil); err == nil || hits != 1 {
		t.Fatal("不能信任其他自签名证书", err)
	}
	if err := newClient(Config{Server: srv.URL, Cert: cert}).post("/go", nil, nil); err == nil || hits != 2 {
		t.Fatal("不能跟随跳转", err)
	}
}

func TestCodexLink(t *testing.T) {
	title := strings.Repeat("长", 200)
	folder := filepath.Join(`C:\Users\张三李四\六维工作流平台`, safeName(title, 24)+" 第12版 abcdef")
	link := codexLink(Job{Task: Task{RunID: strings.Repeat("x", 25), Title: title}, Folder: folder})
	u, err := url.Parse(link)
	if err != nil || len(link) > 2000 || strings.Contains(link, "+") || u.Query().Get("path") != folder || !strings.Contains(u.Query().Get("prompt"), "read_task") {
		t.Fatal(len(link), link, err)
	}
}
