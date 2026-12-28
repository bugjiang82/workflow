package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Task 与 packages/shared-types 的 BridgeTask 对应
type Task struct {
	RunID       string         `json:"runId"`
	Version     int            `json:"version"`
	EngineID    string         `json:"engineId"`
	Title       string         `json:"title"`
	Description *string        `json:"description"`
	Prompt      string         `json:"prompt"`
	Params      map[string]any `json:"params"`
	Brief       string         `json:"brief"`
	Files       []TaskFile     `json:"files"`
}
type TaskFile struct {
	ID        string `json:"id"`
	FileName  string `json:"fileName"`
	Stage     string `json:"stage"`
	SizeBytes int64  `json:"sizeBytes"`
}

type APIError struct {
	Status  int
	Message string
}

func (e *APIError) Error() string { return e.Message }

func isStatus(err error, status int) bool {
	var e *APIError
	return errors.As(err, &e) && e.Status == status
}

type Client struct {
	cfg  Config
	http *http.Client
}

// newClient 校验服务器证书：信任系统证书，外加随小助手下发的那一张自签名证书
func newClient(cfg Config) *Client {
	pool, err := x509.SystemCertPool()
	if err != nil {
		pool = x509.NewCertPool()
	}
	pool.AppendCertsFromPEM([]byte(cfg.Cert))
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	t.ResponseHeaderTimeout = 5 * time.Minute
	return &Client{cfg, &http.Client{Transport: t,
		// 令牌只发给绑定的服务器，不跟随跳转
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (c *Client) do(method, path, contentType string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequest(method, c.cfg.Server+path, body)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if c.cfg.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("连接不上服务器：%w", err)
	}
	if res.StatusCode >= 300 {
		defer res.Body.Close()
		var e struct{ Message string }
		json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&e)
		if e.Message == "" {
			e.Message = fmt.Sprintf("服务器返回 %d", res.StatusCode)
		}
		return nil, &APIError{res.StatusCode, e.Message}
	}
	return res, nil
}

func (c *Client) post(path string, in, out any) error {
	b, err := json.Marshal(in)
	if err != nil {
		return err
	}
	res, err := c.do("POST", path, "application/json", bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if out == nil {
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func (c *Client) download(runID string, f TaskFile, dest string) error {
	res, err := c.do("GET", "/api/bridge/runs/"+runID+"/files/"+f.ID, "", nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, res.Body)
	return errors.Join(err, out.Close())
}

// upload 边读边传，不把大模型文件整个放进内存
func (c *Client) upload(runID string, paths []string) error {
	pr, pw := io.Pipe()
	form := multipart.NewWriter(pw)
	go func() {
		pw.CloseWithError(func() error {
			for _, p := range paths {
				f, err := os.Open(p)
				if err != nil {
					return err
				}
				part, err := form.CreateFormFile("files", filepath.Base(p))
				if err == nil {
					_, err = io.Copy(part, f)
				}
				f.Close()
				if err != nil {
					return err
				}
			}
			return form.Close()
		}())
	}()
	res, err := c.do("POST", "/api/bridge/runs/"+runID+"/files", form.FormDataContentType(), pr)
	pr.Close()
	if err == nil {
		res.Body.Close()
	}
	return err
}

func (c *Client) log(runID, message string) {
	c.post("/api/bridge/runs/"+runID+"/log", map[string]string{"message": message}, nil)
}
func (c *Client) finish(runID, summary, failure string) error {
	body := map[string]string{"summary": summary}
	if failure != "" {
		body["failure"] = failure
	}
	return c.post("/api/bridge/runs/"+runID+"/finish", body, nil)
}
