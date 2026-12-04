//go:build windows

package main

import (
	"context"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const serviceName = "OTSecurityCollector"
const serviceDisplay = "OT Security Operations Collector"

func parseIP(s string) net.IP { return net.ParseIP(s) }

func isWindowsService() bool {
	ok, err := svc.IsWindowsService()
	return err == nil && ok
}

type handler struct{}

func (handler) Execute(_ []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		cfg, err := loadConfig()
		log := newLogger(cfg, false)
		if err != nil {
			log.Error("cannot start: %v", err)
			// Stay running and re-check periodically so configuring the token later works without reinstalling.
			for {
				select {
				case <-ctx.Done():
					return
				case <-time.After(30 * time.Second):
				}
				if cfg, err = loadConfig(); err == nil {
					break
				}
			}
		}
		NewAgent(cfg, log).Run(ctx)
	}()
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for c := range req {
		switch c.Cmd {
		case svc.Interrogate:
			status <- c.CurrentStatus
		case svc.Stop, svc.Shutdown:
			status <- svc.Status{State: svc.StopPending}
			cancel()
			select {
			case <-done:
			case <-time.After(15 * time.Second):
			}
			return false, 0
		}
	}
	return false, 0
}

func runService() { _ = svc.Run(serviceName, handler{}) }

func serviceCommand(cmd string) error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("administrator rights are required: %w", err)
	}
	defer m.Disconnect()
	switch cmd {
	case "install":
		exe, _ := os.Executable()
		exe, _ = filepath.Abs(exe)
		if s, err := m.OpenService(serviceName); err == nil {
			s.Close()
			return nil
		}
		s, err := m.CreateService(serviceName, exe, mgr.Config{
			DisplayName: serviceDisplay, StartType: mgr.StartAutomatic, DelayedAutoStart: true,
			Description: "Discovers devices on the local network and reports them to OT Security Operations. Outbound connections only.",
		})
		if err != nil {
			return err
		}
		defer s.Close()
		_ = s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: 10 * time.Second}, {Type: mgr.ServiceRestart, Delay: 30 * time.Second}, {Type: mgr.ServiceRestart, Delay: 60 * time.Second}}, 86400)
		return nil
	case "uninstall":
		s, err := m.OpenService(serviceName)
		if err != nil {
			return nil
		}
		defer s.Close()
		_, _ = s.Control(svc.Stop)
		time.Sleep(2 * time.Second)
		return s.Delete()
	case "start":
		s, err := m.OpenService(serviceName)
		if err != nil {
			return err
		}
		defer s.Close()
		return s.Start()
	case "stop":
		s, err := m.OpenService(serviceName)
		if err != nil {
			return err
		}
		defer s.Close()
		_, err = s.Control(svc.Stop)
		return err
	}
	return fmt.Errorf("unknown service command %q", cmd)
}

func serviceStatus() string {
	m, err := mgr.Connect()
	if err != nil {
		return "unknown (run as administrator)"
	}
	defer m.Disconnect()
	s, err := m.OpenService(serviceName)
	if err != nil {
		return "not installed"
	}
	defer s.Close()
	st, err := s.Query()
	if err != nil {
		return "unknown"
	}
	switch st.State {
	case svc.Running:
		return "running"
	case svc.Stopped:
		return "stopped"
	case svc.StartPending:
		return "starting"
	}
	return fmt.Sprint(st.State)
}
