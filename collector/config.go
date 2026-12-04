package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// LocalConfig is stored in %ProgramData%\OTSecurityCollector\config.json (readable by SYSTEM and Administrators only).
type LocalConfig struct {
	ServerURL          string   `json:"serverUrl"`
	Token              string   `json:"token"`
	InsecureSkipVerify bool     `json:"insecureSkipVerify,omitempty"`
	Interfaces         []string `json:"interfaces,omitempty"` // optional allow-list of interface names
	LogLevel           string   `json:"logLevel,omitempty"`
}

func dataDir() string {
	base := os.Getenv("ProgramData")
	if base == "" {
		base = `C:\ProgramData`
	}
	return filepath.Join(base, "OTSecurityCollector")
}

func configPath() string { return filepath.Join(dataDir(), "config.json") }
func logPath() string    { return filepath.Join(dataDir(), "logs", "collector.log") }
func spoolDir() string   { return filepath.Join(dataDir(), "spool") }

func loadConfig() (LocalConfig, error) {
	var c LocalConfig
	b, err := os.ReadFile(configPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return c, errors.New("not configured — run: ots-collector configure -url <console URL> -token <otc_…>")
		}
		return c, err
	}
	if err := json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	if c.ServerURL == "" || c.Token == "" {
		return c, errors.New("configuration is incomplete — console URL and token are required")
	}
	return c, nil
}

func saveConfig(c LocalConfig) error {
	if err := os.MkdirAll(dataDir(), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(configPath(), b, 0o600)
}
