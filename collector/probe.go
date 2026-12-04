package main

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"regexp"
	"strings"
	"sync"
	"time"
)

var serviceNames = map[int]string{
	22: "SSH", 23: "Telnet", 80: "HTTP", 102: "S7comm", 161: "SNMP", 443: "HTTPS", 502: "Modbus/TCP", 1883: "MQTT", 4840: "OPC UA",
	5683: "CoAP", 8080: "HTTP", 8443: "HTTPS", 20000: "DNP3", 44818: "EtherNet/IP", 47808: "BACnet/IP", 3389: "RDP", 445: "SMB", 554: "RTSP", 5900: "VNC",
}

var titleRe = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)

// probeHost performs TCP connect checks on an allow-listed set of ports (only when an administrator
// enabled service probing for this collector). Connections are opened and closed; no protocol
// commands are sent to industrial ports. HTTP ports get a single GET / to read the Server header.
func probeHost(ctx context.Context, ip string, ports []int) []OpenPort {
	var out []OpenPort
	for _, p := range ports {
		if ctx.Err() != nil {
			break
		}
		if p == 161 || p == 5683 || p == 47808 {
			continue // UDP services are not probed
		}
		d := net.Dialer{Timeout: 1500 * time.Millisecond}
		conn, err := d.DialContext(ctx, "tcp4", net.JoinHostPort(ip, fmt.Sprint(p)))
		if err != nil {
			continue
		}
		op := OpenPort{Port: p, Transport: "tcp", Service: serviceNames[p]}
		if p == 80 || p == 8080 {
			_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
			_, _ = fmt.Fprintf(conn, "GET / HTTP/1.0\r\nHost: %s\r\nUser-Agent: ots-collector\r\n\r\n", ip)
			r := bufio.NewReader(conn)
			var sb strings.Builder
			for i := 0; i < 60; i++ {
				line, err := r.ReadString('\n')
				sb.WriteString(line)
				if err != nil {
					break
				}
			}
			resp := sb.String()
			for _, l := range strings.Split(resp, "\n") {
				if strings.HasPrefix(strings.ToLower(l), "server:") {
					op.Banner = sanitize(strings.TrimSpace(l[7:]))
				}
			}
			if m := titleRe.FindStringSubmatch(resp); m != nil && op.Banner == "" {
				op.Banner = sanitize(m[1])
			}
		} else if p == 22 {
			_ = conn.SetDeadline(time.Now().Add(1500 * time.Millisecond))
			line, _ := bufio.NewReader(conn).ReadString('\n')
			op.Banner = sanitize(line)
		}
		_ = conn.Close()
		out = append(out, op)
	}
	return out
}

func probeAll(ctx context.Context, ips []string, ports []int, conc int, excl []string, inv *Inventory, log *Logger) {
	if conc <= 0 {
		conc = 8
	}
	sem := make(chan struct{}, conc)
	var wg sync.WaitGroup
	for _, ip := range ips {
		if excluded(ip, excl) {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(ip string) {
			defer wg.Done()
			defer func() { <-sem }()
			if ps := probeHost(ctx, ip, ports); len(ps) > 0 {
				inv.Observe(Observation{IP: ip, Source: "probe", Ports: ps})
			}
		}(ip)
	}
	wg.Wait()
	log.Info("service probe completed for %d host(s)", len(ips))
}
