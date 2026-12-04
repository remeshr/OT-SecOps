// OT Security Operations Collector — a Windows service that discovers devices on the local
// network (VLAN) and streams observations to the console in near real time.
//
// Safety model: passive listening by default; a gentle ARP sweep when "light discovery" is enabled;
// TCP service probing only when an administrator enables it for this collector in the console.
// The collector only makes OUTBOUND connections to the console; it never opens a listening
// management port, and it never writes to or reconfigures field devices.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

var version = "1.0.0"

func usage() {
	fmt.Printf(`OT Security Operations Collector %s

Usage:
  ots-collector run                         Run in the foreground (Ctrl+C to stop)
  ots-collector configure -url URL -token T  Save the console URL and enrollment token
  ots-collector test [-url URL -token T]    Test the connection to the console
  ots-collector status                      Show configuration and service status
  ots-collector service install|uninstall|start|stop
  ots-collector version
`, version)
}

func main() {
	if isWindowsService() {
		runService()
		return
	}
	if len(os.Args) < 2 {
		usage()
		return
	}
	switch os.Args[1] {
	case "run":
		cfg, err := loadConfig()
		if err != nil {
			fatal(err)
		}
		logger := newLogger(cfg, true)
		ctx, cancel := context.WithCancel(context.Background())
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
		go func() { <-sig; logger.Info("stopping…"); cancel() }()
		NewAgent(cfg, logger).Run(ctx)
	case "configure":
		fs := flag.NewFlagSet("configure", flag.ExitOnError)
		url := fs.String("url", "", "Console URL, e.g. https://console.example.com or http://10.0.0.5:4000")
		token := fs.String("token", "", "Collector enrollment token (otc_…)")
		insecure := fs.Bool("insecure", false, "Skip TLS verification (lab use only)")
		_ = fs.Parse(os.Args[2:])
		cfg, _ := loadConfig()
		if *url != "" {
			cfg.ServerURL = strings.TrimRight(strings.TrimSpace(*url), "/")
		}
		if *token != "" {
			cfg.Token = strings.TrimSpace(*token)
		}
		cfg.InsecureSkipVerify = *insecure
		if err := saveConfig(cfg); err != nil {
			fatal(err)
		}
		fmt.Println("Configuration saved to", configPath())
	case "test":
		fs := flag.NewFlagSet("test", flag.ExitOnError)
		url := fs.String("url", "", "Console URL")
		token := fs.String("token", "", "Collector token")
		insecure := fs.Bool("insecure", false, "Skip TLS verification")
		_ = fs.Parse(os.Args[2:])
		cfg, _ := loadConfig()
		if *url != "" {
			cfg.ServerURL = strings.TrimRight(strings.TrimSpace(*url), "/")
		}
		if *token != "" {
			cfg.Token = strings.TrimSpace(*token)
		}
		if *insecure {
			cfg.InsecureSkipVerify = true
		}
		c := NewClient(cfg)
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		rc, err := c.FetchConfig(ctx)
		if err != nil {
			fmt.Println("FAILED:", err)
			os.Exit(2)
		}
		fmt.Printf("OK: connected as collector %q (site %s). Discovery: passive=%v light=%v probe=%v\n", rc.Name, rc.SiteID, rc.PassiveListeners, rc.LightDiscovery, rc.ServiceProbe)
	case "status":
		cfg, _ := loadConfig()
		fmt.Println("Config file:  ", configPath())
		fmt.Println("Console URL:  ", cfg.ServerURL)
		fmt.Println("Token:        ", maskToken(cfg.Token))
		fmt.Println("Service:      ", serviceStatus())
		fmt.Println("Npcap capture:", npcapAvailable())
		fmt.Println("Log file:     ", logPath())
	case "service":
		if len(os.Args) < 3 {
			usage()
			os.Exit(1)
		}
		if err := serviceCommand(os.Args[2]); err != nil {
			fatal(err)
		}
		fmt.Println("Service", os.Args[2], "completed")
	case "version":
		fmt.Println(version)
	default:
		usage()
		os.Exit(1)
	}
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(1)
}

func maskToken(t string) string {
	if len(t) < 10 {
		return "(not set)"
	}
	return t[:4] + "••••" + t[len(t)-4:]
}
