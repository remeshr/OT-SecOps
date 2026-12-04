package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// RemoteConfig is the desired configuration served by the console (GET /api/v1/collectors/config).
type RemoteConfig struct {
	CollectorID         string   `json:"collectorId"`
	Name                string   `json:"name"`
	SiteID              string   `json:"siteId"`
	HeartbeatSeconds    int      `json:"heartbeatSeconds"`
	IngestSeconds       int      `json:"ingestSeconds"`
	ConfigSeconds       int      `json:"configSeconds"`
	PassiveListeners    bool     `json:"passiveListeners"`
	LightDiscovery      bool     `json:"lightDiscovery"`
	SweepIntervalMinute int      `json:"sweepIntervalMinutes"`
	MaxHostsPerSweep    int      `json:"maxHostsPerSweep"`
	PacketCapture       bool     `json:"packetCapture"`
	ServiceProbe        bool     `json:"serviceProbe"`
	ProbePorts          []int    `json:"probePorts"`
	ProbeConcurrency    int      `json:"probeConcurrency"`
	ExcludedIPs         []string `json:"excludedIps"`
	Scope               []string `json:"scope"`
}

type Client struct {
	cfg  LocalConfig
	http *http.Client
}

func NewClient(cfg LocalConfig) *Client {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: cfg.InsecureSkipVerify} // #nosec — opt-in lab setting only
	return &Client{cfg: cfg, http: &http.Client{Timeout: 30 * time.Second, Transport: tr}}
}

type apiError struct {
	Status  int
	Message string
}

func (e *apiError) Error() string { return fmt.Sprintf("console returned %d: %s", e.Status, e.Message) }

func (c *Client) do(ctx context.Context, method, path string, body any, out any) error {
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.cfg.ServerURL+"/api/v1"+path, rdr)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	req.Header.Set("User-Agent", "ots-collector/"+version)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("cannot reach console at %s: %w", c.cfg.ServerURL, err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode >= 300 {
		var e struct {
			Error struct{ Message string } `json:"error"`
		}
		_ = json.Unmarshal(data, &e)
		msg := e.Error.Message
		if msg == "" {
			msg = http.StatusText(res.StatusCode)
		}
		return &apiError{Status: res.StatusCode, Message: msg}
	}
	if out != nil {
		return json.Unmarshal(data, out)
	}
	return nil
}

func (c *Client) FetchConfig(ctx context.Context) (RemoteConfig, error) {
	var rc RemoteConfig
	err := c.do(ctx, "GET", "/collectors/config", nil, &rc)
	return rc, err
}

func (c *Client) Heartbeat(ctx context.Context, status, message string, stats map[string]any) error {
	return c.do(ctx, "POST", "/collectors/heartbeat", map[string]any{
		"version": version, "status": status, "message": message, "stats": stats, "protocols": []string{"ARP", "DHCP", "mDNS", "SSDP", "NetBIOS"},
	}, nil)
}

type IngestResult struct {
	NewDevices int          `json:"newDevices"`
	NewFlows   int          `json:"newFlows"`
	Config     RemoteConfig `json:"config"`
}

func (c *Client) Ingest(ctx context.Context, batch IngestBatch) (IngestResult, error) {
	var r IngestResult
	err := c.do(ctx, "POST", "/collectors/ingest", batch, &r)
	return r, err
}

// ---- Offline spool: batches are kept on disk when the console is unreachable and replayed later.

func spoolWrite(batch IngestBatch) error {
	if err := os.MkdirAll(spoolDir(), 0o700); err != nil {
		return err
	}
	b, _ := json.Marshal(batch)
	name := filepath.Join(spoolDir(), fmt.Sprintf("%d.json", time.Now().UnixNano()))
	// keep the spool bounded (~200 batches)
	entries, _ := os.ReadDir(spoolDir())
	if len(entries) > 200 {
		_ = os.Remove(filepath.Join(spoolDir(), entries[0].Name()))
	}
	return os.WriteFile(name, b, 0o600)
}

func spoolReplay(ctx context.Context, c *Client, log *Logger) {
	entries, err := os.ReadDir(spoolDir())
	if err != nil || len(entries) == 0 {
		return
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, e := range entries {
		p := filepath.Join(spoolDir(), e.Name())
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var batch IngestBatch
		if json.Unmarshal(b, &batch) != nil {
			_ = os.Remove(p)
			continue
		}
		if _, err := c.Ingest(ctx, batch); err != nil {
			if ae, ok := err.(*apiError); ok && ae.Status == 400 {
				_ = os.Remove(p) // permanently invalid
				continue
			}
			return
		}
		_ = os.Remove(p)
		log.Info("replayed spooled batch (%d devices, %d flows)", len(batch.Devices), len(batch.Flows))
	}
}
