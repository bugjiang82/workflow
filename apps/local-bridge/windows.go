//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	shlwapi  = syscall.NewLazyDLL("shlwapi.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	pMessageBox      = user32.NewProc("MessageBoxW")
	pRegisterClass   = user32.NewProc("RegisterClassExW")
	pCreateWindow    = user32.NewProc("CreateWindowExW")
	pDefWindowProc   = user32.NewProc("DefWindowProcW")
	pGetMessage      = user32.NewProc("GetMessageW")
	pDispatchMessage = user32.NewProc("DispatchMessageW")
	pPostMessage     = user32.NewProc("PostMessageW")
	pLoadIcon        = user32.NewProc("LoadIconW")
	pCreatePopupMenu = user32.NewProc("CreatePopupMenu")
	pAppendMenu      = user32.NewProc("AppendMenuW")
	pTrackPopupMenu  = user32.NewProc("TrackPopupMenu")
	pDestroyMenu     = user32.NewProc("DestroyMenu")
	pSetForeground   = user32.NewProc("SetForegroundWindow")
	pGetCursorPos    = user32.NewProc("GetCursorPos")
	pRegisterMessage = user32.NewProc("RegisterWindowMessageW")
	pNotifyIcon      = shell32.NewProc("Shell_NotifyIconW")
	pShellExecute    = shell32.NewProc("ShellExecuteW")
	pAssocQuery      = shlwapi.NewProc("AssocQueryStringW")
	pCreateMutex     = kernel32.NewProc("CreateMutexW")
	pWaitObject      = kernel32.NewProc("WaitForSingleObject")
)

func wide(s string) uintptr {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return uintptr(unsafe.Pointer(p))
}

func messageBox(text string, flags uintptr) uintptr {
	r, _, _ := pMessageBox.Call(0, wide(text), wide(appName), flags|0x10000) // 置于最前
	return r
}
func alert(text string)        { messageBox(text, 0x40) }
func confirm(text string) bool { return messageBox(text, 0x24) == 6 }

func openURL(url string) error {
	r, _, _ := pShellExecute.Call(0, wide("open"), wide(url), 0, 0, 1)
	if r <= 32 {
		return fmt.Errorf("系统返回 %d", r)
	}
	return nil
}

// codexInstalled 看系统里有没有程序认领 codex:// 链接，商店版和普通安装版都能查到
func codexInstalled() bool {
	buf := make([]uint16, 512)
	n := uint32(len(buf))
	const isProtocol, friendlyAppName = 0x1000, 4
	r, _, _ := pAssocQuery.Call(isProtocol, friendlyAppName, wide("codex"), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n)))
	return r == 0
}

// singleInstance 同一时间只留一个。升级时旧程序发现绑定变了会自己退出，这里等它
func singleInstance(wait time.Duration) bool {
	h, _, _ := pCreateMutex.Call(0, 0, wide("Local\\LiuweiHelper"))
	r, _, _ := pWaitObject.Call(h, uintptr(wait.Milliseconds()))
	return r == 0 || r == 0x80
}

func setAutostart(on bool) error {
	const key = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
	args := []string{"delete", key, "/v", "LiuweiHelper", "/f"}
	if on {
		args = []string{"add", key, "/v", "LiuweiHelper", "/t", "REG_SZ", "/d", `"` + installedExe() + `" run`, "/f"}
	}
	cmd := exec.Command("reg.exe", args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if cmd.Run() != nil && on {
		return errors.New("设置开机启动失败")
	}
	return nil
}

/* ---------- 托盘图标 ---------- */

type notifyIconData struct {
	Size                       uint32
	Wnd                        uintptr
	ID, Flags, CallbackMessage uint32
	Icon                       uintptr
	Tip                        [128]uint16
	State, StateMask           uint32
	Info                       [256]uint16
	Version                    uint32
	InfoTitle                  [64]uint16
	InfoFlags                  uint32
	GUID                       [16]byte
	BalloonIcon                uintptr
}
type wndClass struct {
	Size, Style                        uint32
	WndProc                            uintptr
	ClsExtra, WndExtra                 int32
	Instance, Icon, Cursor, Background uintptr
	MenuName, ClassName                uintptr
	IconSm                             uintptr
}
type point struct{ X, Y int32 }
type message struct {
	Wnd            uintptr
	Message        uint32
	WParam, LParam uintptr
	Time           uint32
	Pt             point
	_              uint32
}

const (
	wmTray = 0x8001
	wmNull = 0
)

func runTray() {
	icon, _, _ := pLoadIcon.Call(0, 32512)
	nid := notifyIconData{ID: 1, Flags: 7, CallbackMessage: wmTray, Icon: icon}
	nid.Size = uint32(unsafe.Sizeof(nid))
	copy(nid.Tip[:], syscall.StringToUTF16(appName))
	add := func() { pNotifyIcon.Call(0, uintptr(unsafe.Pointer(&nid))) }
	remove := func() { pNotifyIcon.Call(2, uintptr(unsafe.Pointer(&nid))) }
	// 资源管理器重启后托盘会清空，需要重新添加
	restarted, _, _ := pRegisterMessage.Call(wide("TaskbarCreated"))

	class := wide("LiuweiHelperTray")
	wc := wndClass{ClassName: class}
	wc.Size = uint32(unsafe.Sizeof(wc))
	wc.WndProc = syscall.NewCallback(func(w uintptr, msg uint32, wp, lp uintptr) uintptr {
		switch {
		case msg == wmTray && (lp&0xffff == 0x202 || lp&0xffff == 0x205):
			menu(w, remove)
			return 0
		case uintptr(msg) == restarted:
			add()
			return 0
		}
		r, _, _ := pDefWindowProc.Call(w, uintptr(msg), wp, lp)
		return r
	})
	pRegisterClass.Call(uintptr(unsafe.Pointer(&wc)))
	nid.Wnd, _, _ = pCreateWindow.Call(0, class, class, 0, 0, 0, 0, 0, 0, 0, 0, 0)
	add()
	var m message
	for {
		r, _, _ := pGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		pDispatchMessage.Call(uintptr(unsafe.Pointer(&m)))
	}
}

func menu(w uintptr, remove func()) {
	jobs := listJobs()
	h, _, _ := pCreatePopupMenu.Call()
	defer pDestroyMenu.Call(h)
	item := func(flags, id uintptr, label string) { pAppendMenu.Call(h, flags, id, wide(label)) }
	s, _ := status.Load().(string)
	item(1, 0, clip(s, 60))
	item(0x800, 0, "")
	for i, j := range jobs {
		item(0, uintptr(100+i), "打开任务："+clip(j.Task.Title, 24))
	}
	item(0, 1, "打开任务文件夹")
	item(0, 2, "打开网站")
	item(0x800, 0, "")
	item(0, 3, "卸载小助手")
	item(0, 4, "退出")
	var p point
	pGetCursorPos.Call(uintptr(unsafe.Pointer(&p)))
	pSetForeground.Call(w)
	id, _, _ := pTrackPopupMenu.Call(h, 0x100, uintptr(p.X), uintptr(p.Y), 0, w, 0)
	pPostMessage.Call(w, wmNull, 0, 0)
	switch {
	case id >= 100 && int(id-100) < len(jobs):
		if err := openJob(jobs[id-100]); err != nil {
			alert(err.Error())
		}
	case id == 1:
		os.MkdirAll(workDir(), 0o755)
		openURL(workDir())
	case id == 2:
		if cfg, err := loadConfig(); err == nil {
			openURL(cfg.Server)
		}
	case id == 3:
		if confirm("卸载后，SketchUp 插件、Codex 里的建模工具和开机启动都会移除，已下载的任务文件夹会保留。确定吗？") {
			uninstall()
			remove()
			os.Exit(0)
		}
	case id == 4:
		remove()
		os.Exit(0)
	}
}
