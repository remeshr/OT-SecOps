package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/xml"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ---------------------------------------------------------------- DHCP (passive)
// Devices broadcast DHCP DISCOVER/REQUEST when they join the VLAN. Listening on UDP 67 reveals
// their MAC, requested IP, hostname (option 12) and vendor class (option 60) without sending anything.
func listenDHCP(ctx context.Context, inv *Inventory, log *Logger) {
	pc, err := net.ListenPacket("udp4", ":67")
	if err != nil {
		log.Warn("DHCP listener unavailable (%v) — continuing without it", err)
		return
	}
	log.Info("DHCP listener active on UDP 67 (passive)")
	go func() { <-ctx.Done(); pc.Close() }()
	buf := make([]byte, 2048)
	for {
		n, _, err := pc.ReadFrom(buf)
		if err != nil {
			return
		}
		parseDHCP(buf[:n], inv)
	}
}

func parseDHCP(b []byte, inv *Inventory) {
	if len(b) < 244 || b[0] != 1 || !bytes.Equal(b[236:240], []byte{99, 130, 83, 99}) {
		return
	}
	mac := net.HardwareAddr(b[28:34]).String()
	o := Observation{MAC: mac, Source: "dhcp", Details: map[string]string{}}
	if ci := net.IP(b[12:16]); !ci.IsUnspecified() {
		o.IP = ci.String()
	}
	for i := 240; i+1 < len(b); {
		code := b[i]
		if code == 255 {
			break
		}
		if code == 0 {
			i++
			continue
		}
		l := int(b[i+1])
		if i+2+l > len(b) {
			break
		}
		v := b[i+2 : i+2+l]
		switch code {
		case 12:
			o.Hostname = sanitize(string(v))
		case 50:
			if l == 4 && o.IP == "" {
				o.IP = net.IP(v).String()
			}
		case 60:
			vc := sanitize(string(v))
			o.Details["dhcpVendorClass"] = vc
			switch {
			case strings.HasPrefix(vc, "MSFT"):
				o.OS = "Windows"
			case strings.HasPrefix(vc, "android"):
				o.OS = "Android"
			case strings.HasPrefix(vc, "udhcp"):
				o.OS = "Embedded Linux"
			}
		}
		i += 2 + l
	}
	inv.Observe(o)
}

// ---------------------------------------------------------------- SSDP / UPnP
const ssdpAddr = "239.255.255.250:1900"

func listenSSDP(ctx context.Context, inv *Inventory, log *Logger, fetchDetails bool) {
	gaddr, _ := net.ResolveUDPAddr("udp4", ssdpAddr)
	conn, err := net.ListenMulticastUDP("udp4", nil, gaddr)
	if err != nil {
		log.Warn("SSDP listener unavailable (%v)", err)
		return
	}
	log.Info("SSDP listener active (passive UPnP announcements)")
	go func() { <-ctx.Done(); conn.Close() }()
	handleSSDP(ctx, conn, inv, fetchDetails)
}

var fetched sync.Map

func handleSSDP(ctx context.Context, conn *net.UDPConn, inv *Inventory, fetchDetails bool) {
	buf := make([]byte, 4096)
	for {
		n, src, err := conn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		ip := src.IP.String()
		h := parseHeaders(buf[:n])
		o := Observation{IP: ip, Source: "ssdp", Details: map[string]string{}}
		if s := h["server"]; s != "" {
			o.Details["upnpServer"] = sanitize(s)
		}
		if t := h["nt"] + h["st"]; strings.Contains(strings.ToLower(t), "device:") {
			o.DeviceClass = upnpClass(t)
		}
		inv.Observe(o)
		if loc := h["location"]; fetchDetails && loc != "" {
			if _, done := fetched.LoadOrStore(loc, true); !done {
				go fetchUPnP(ctx, loc, ip, inv)
			}
		}
	}
}

func parseHeaders(b []byte) map[string]string {
	out := map[string]string{}
	sc := bufio.NewScanner(bytes.NewReader(b))
	for sc.Scan() {
		line := sc.Text()
		if i := strings.IndexByte(line, ':'); i > 0 {
			out[strings.ToLower(strings.TrimSpace(line[:i]))] = strings.TrimSpace(line[i+1:])
		}
	}
	return out
}

func upnpClass(t string) string {
	t = strings.ToLower(t)
	switch {
	case strings.Contains(t, "camera"), strings.Contains(t, "networkvideotransmitter"):
		return "camera"
	case strings.Contains(t, "printer"):
		return "printer"
	case strings.Contains(t, "mediarenderer"), strings.Contains(t, "mediaserver"):
		return "media"
	case strings.Contains(t, "internetgatewaydevice"), strings.Contains(t, "wanconnection"):
		return "router"
	}
	return ""
}

func fetchUPnP(ctx context.Context, loc, ip string, inv *Inventory) {
	// Only fetch descriptions hosted by the announcing device itself.
	if !strings.Contains(loc, "//"+ip+":") && !strings.Contains(loc, "//"+ip+"/") {
		return
	}
	c, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(c, "GET", loc, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return
	}
	defer res.Body.Close()
	var doc struct {
		Device struct {
			FriendlyName string `xml:"friendlyName"`
			Manufacturer string `xml:"manufacturer"`
			ModelName    string `xml:"modelName"`
			ModelNumber  string `xml:"modelNumber"`
			DeviceType   string `xml:"deviceType"`
			Serial       string `xml:"serialNumber"`
		} `xml:"device"`
	}
	if xml.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&doc) != nil {
		return
	}
	d := doc.Device
	model := strings.TrimSpace(d.ModelName + " " + d.ModelNumber)
	inv.Observe(Observation{IP: ip, Source: "ssdp", Hostname: sanitize(d.FriendlyName), Vendor: sanitize(d.Manufacturer), Model: sanitize(model),
		DeviceClass: upnpClass(d.DeviceType), Details: map[string]string{"serialNumber": sanitize(d.Serial)}})
}

// ssdpSearch sends one M-SEARCH (light discovery) and collects responses for a few seconds.
func ssdpSearch(ctx context.Context, inv *Inventory, fetchDetails bool) {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{})
	if err != nil {
		return
	}
	defer conn.Close()
	dst, _ := net.ResolveUDPAddr("udp4", ssdpAddr)
	msg := "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n"
	_, _ = conn.WriteToUDP([]byte(msg), dst)
	_ = conn.SetReadDeadline(time.Now().Add(4 * time.Second))
	handleSSDP(ctx, conn, inv, fetchDetails)
}

// ---------------------------------------------------------------- mDNS / DNS-SD
const mdnsAddr = "224.0.0.251:5353"

func listenMDNS(ctx context.Context, inv *Inventory, log *Logger) {
	gaddr, _ := net.ResolveUDPAddr("udp4", mdnsAddr)
	conn, err := net.ListenMulticastUDP("udp4", nil, gaddr)
	if err != nil {
		log.Warn("mDNS listener unavailable (%v)", err)
		return
	}
	log.Info("mDNS listener active (passive)")
	go func() { <-ctx.Done(); conn.Close() }()
	buf := make([]byte, 9000)
	for {
		n, src, err := conn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		parseMDNS(buf[:n], src.IP.String(), inv)
	}
}

func mdnsQuery() {
	conn, err := net.Dial("udp4", mdnsAddr)
	if err != nil {
		return
	}
	defer conn.Close()
	// PTR query for _services._dns-sd._udp.local (service enumeration)
	q := []byte{0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0}
	for _, l := range []string{"_services", "_dns-sd", "_udp", "local"} {
		q = append(q, byte(len(l)))
		q = append(q, l...)
	}
	q = append(q, 0, 0, 12, 0, 1)
	_, _ = conn.Write(q)
}

func parseMDNS(b []byte, ip string, inv *Inventory) {
	if len(b) < 12 || b[2]&0x80 == 0 { // responses only
		return
	}
	an := int(binary.BigEndian.Uint16(b[6:8])) + int(binary.BigEndian.Uint16(b[8:10])) + int(binary.BigEndian.Uint16(b[10:12]))
	off := 12
	qd := int(binary.BigEndian.Uint16(b[4:6]))
	for i := 0; i < qd; i++ {
		_, o := readName(b, off)
		if o < 0 {
			return
		}
		off = o + 4
	}
	o := Observation{IP: ip, Source: "mdns", Details: map[string]string{}}
	var services []string
	for i := 0; i < an && off+10 <= len(b); i++ {
		name, o2 := readName(b, off)
		if o2 < 0 || o2+10 > len(b) {
			break
		}
		typ := binary.BigEndian.Uint16(b[o2:])
		rdlen := int(binary.BigEndian.Uint16(b[o2+8:]))
		rd := o2 + 10
		if rd+rdlen > len(b) {
			break
		}
		switch typ {
		case 1: // A
			if strings.HasSuffix(name, ".local") && rdlen == 4 && net.IP(b[rd:rd+4]).String() == ip {
				o.Hostname = strings.TrimSuffix(name, ".local")
			}
		case 12: // PTR
			if strings.HasPrefix(name, "_") {
				services = append(services, strings.TrimSuffix(name, ".local"))
			}
		}
		off = rd + rdlen
	}
	if len(services) > 0 {
		o.Details["mdnsServices"] = strings.Join(uniq(services), ",")
		o.DeviceClass = mdnsClass(services)
	}
	inv.Observe(o)
}

func mdnsClass(s []string) string {
	j := strings.Join(s, " ")
	switch {
	case strings.Contains(j, "_ipp"), strings.Contains(j, "_printer"), strings.Contains(j, "_pdl-datastream"):
		return "printer"
	case strings.Contains(j, "_hap"), strings.Contains(j, "_matter"), strings.Contains(j, "_esphomelib"), strings.Contains(j, "_hue"):
		return "iot"
	case strings.Contains(j, "_rtsp"), strings.Contains(j, "_axis-video"):
		return "camera"
	case strings.Contains(j, "_googlecast"), strings.Contains(j, "_airplay"):
		return "media"
	}
	return ""
}

func readName(b []byte, off int) (string, int) {
	var parts []string
	jumped := false
	end := -1
	for guard := 0; guard < 64; guard++ {
		if off >= len(b) {
			return "", -1
		}
		l := int(b[off])
		if l == 0 {
			if !jumped {
				end = off + 1
			}
			return strings.Join(parts, "."), end
		}
		if l&0xC0 == 0xC0 {
			if off+1 >= len(b) {
				return "", -1
			}
			if !jumped {
				end = off + 2
			}
			off = int(binary.BigEndian.Uint16(b[off:]) & 0x3FFF)
			jumped = true
			continue
		}
		if off+1+l > len(b) {
			return "", -1
		}
		parts = append(parts, string(b[off+1:off+1+l]))
		off += 1 + l
	}
	return "", -1
}

func uniq(s []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, x := range s {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

func sanitize(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, s)
	s = strings.TrimSpace(s)
	if len(s) > 120 {
		s = s[:120]
	}
	return s
}
