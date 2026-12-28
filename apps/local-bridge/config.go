package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Config struct {
	Server string `json:"server"`
	Cert   string `json:"cert"`
	Token  string `json:"token"`
	User   string `json:"user"`
}

// Job 是本机正在处理的一个版本
type Job struct {
	Task   Task   `json:"task"`
	Folder string `json:"folder"`
}

func dataDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base, _ = os.UserCacheDir()
	}
	return filepath.Join(base, "LiuweiHelper")
}
func workDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "六维工作流平台")
}
func configPath() string { return filepath.Join(dataDir(), "config.json") }
func jobsDir() string    { return filepath.Join(dataDir(), "jobs") }

func readJSON(path string, v any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// writeJSON 先写临时文件再改名，读的一方不会看到半个文件
func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	for i := 0; ; i++ {
		if err = os.Rename(tmp, path); err == nil || i == 9 {
			return err
		}
		time.Sleep(50 * time.Millisecond) // Windows 上对方正在读时会短暂失败
	}
}

func loadConfig() (c Config, err error) { err = readJSON(configPath(), &c); return }

func jobFile(id string) (string, error) {
	if id == "" || strings.ContainsAny(id, `/\:.`) {
		return "", errors.New("任务编号不正确")
	}
	return filepath.Join(jobsDir(), id+".json"), nil
}
func loadJob(id string) (j Job, err error) {
	p, err := jobFile(id)
	if err == nil && readJSON(p, &j) != nil {
		err = errors.New("本机没有这个任务，可能已在网页上取消或已经完成")
	}
	return
}
func saveJob(j Job) error {
	p, err := jobFile(j.Task.RunID)
	if err != nil {
		return err
	}
	return writeJSON(p, j)
}
func dropJob(id string) {
	if p, err := jobFile(id); err == nil {
		os.Remove(p)
	}
}
func listJobs() []Job {
	jobs := []Job{}
	files, _ := filepath.Glob(filepath.Join(jobsDir(), "*.json"))
	for _, f := range files {
		var j Job
		if readJSON(f, &j) == nil {
			jobs = append(jobs, j)
		}
	}
	return jobs
}
