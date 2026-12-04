package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"net"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func strconvItoa(i int) string { return strconv.Itoa(i) }

type InterfaceInfo struct {
	Name string `json:"name"`
	IP   string `json:"ip"`
	CIDR string `json:"cidr"`
	MAC  string `json:"mac,omitempty"`
}

type localNet struct {
	iface InterfaceInfo
	ipnet *net.IPNet
	ip    net.IP
}

// localNetworks returns the IPv4 subnets this host is directly attached to (i.e. its VLANs).
func localNetworks(allow []string) []localNet {
	var out []localNet
	ifs, _ := net.Interfaces()
	for _, ifc := range ifs {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		if len(allow) > 0 && !contains(allow, ifc.Name) {
			continue
		}
		low := strings.ToLower(ifc.Name)
		if strings.Contains(low, "vethernet") || strings.Contains(low, "virtualbox") || strings.Contains(low, "vmware") || strings.Contains(low, "loopback") {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil || ipn.IP.IsLinkLocalUnicast() {
				continue
			}
			ones, _ := ipn.Mask.Size()
			out = append(out, localNet{
				iface: InterfaceInfo{Name: ifc.Name, IP: ipn.IP.String(), CIDR: ipn.IP.Mask(ipn.Mask).String() + "/" + strconv.Itoa(ones), MAC: ifc.HardwareAddr.String()},
				ipnet: &net.IPNet{IP: ipn.IP.Mask(ipn.Mask).To4(), Mask: ipn.Mask}, ip: ipn.IP.To4(),
			})
		}
	}
	return out
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if strings.EqualFold(x, v) {
			return true
		}
	}
	return false
}

// hostsIn enumerates usable host addresses in a subnet, capped at max (sweeps never exceed the cap).
func hostsIn(n *net.IPNet, max int) []net.IP {
	ones, bits := n.Mask.Size()
	if bits != 32 || ones < 16 {
		ones = 22 // never sweep more than a /22 per interface even on large subnets
	}
	size := uint32(1) << uint32(32-ones)
	base := binary.BigEndian.Uint32(n.IP.To4())
	var out []net.IP
	for i := uint32(1); i < size-1 && len(out) < max; i++ {
		ip := make(net.IP, 4)
		binary.BigEndian.PutUint32(ip, base+i)
		out = append(out, ip)
	}
	return out
}

func excluded(ip string, excl []string) bool {
	p := net.ParseIP(ip)
	for _, e := range excl {
		e = strings.TrimSpace(e)
		if e == "" {
			continue
		}
		if strings.Contains(e, "/") {
			if _, n, err := net.ParseCIDR(e); err == nil && p != nil && n.Contains(p) {
				return true
			}
		} else if e == ip {
			return true
		}
	}
	return false
}

var arpLine = regexp.MustCompile(`^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})\s+(\w+)`)

// readARPTable reads the operating system neighbour cache (populated passively by normal traffic and by sweeps).
func readARPTable(ctx context.Context) map[string]string {
	out := map[string]string{}
	cmd := exec.CommandContext(ctx, "arp", "-a")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	b, err := cmd.Output()
	if err != nil {
		return out
	}
	sc := bufio.NewScanner(strings.NewReader(string(b)))
	for sc.Scan() {
		m := arpLine.FindStringSubmatch(sc.Text())
		if m == nil {
			continue
		}
		if mac := normMAC(m[2]); mac != "" {
			out[m[1]] = mac
		}
	}
	return out
}

// arpSweep triggers address resolution for every host in the subnet by sending a single tiny UDP
// datagram to the discard port. Hosts that exist answer the ARP request at layer 2; nothing is
// delivered to any application on the device. Rate-limited to protect fragile equipment.
func arpSweep(ctx context.Context, n localNet, max int, excl []string, perSecond int) int {
	hosts := hostsIn(n.ipnet, max)
	if perSecond <= 0 {
		perSecond = 50
	}
	tick := time.NewTicker(time.Second / time.Duration(perSecond))
	defer tick.Stop()
	sent := 0
	for _, ip := range hosts {
		if ip.Equal(n.ip) || excluded(ip.String(), excl) {
			continue
		}
		select {
		case <-ctx.Done():
			return sent
		case <-tick.C:
		}
		conn, err := net.DialTimeout("udp4", net.JoinHostPort(ip.String(), "9"), 200*time.Millisecond)
		if err == nil {
			_, _ = conn.Write([]byte{0})
			_ = conn.Close()
			sent++
		}
	}
	return sent
}

// reverseName resolves a hostname via DNS PTR with a short timeout.
func reverseName(ctx context.Context, ip string) string {
	c, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	names, err := net.DefaultResolver.LookupAddr(c, ip)
	if err != nil || len(names) == 0 {
		return ""
	}
	return strings.TrimSuffix(names[0], ".")
}

// netbiosName sends a NetBIOS node-status request (UDP 137) — a standard, read-only name query.
func netbiosName(ip string) string {
	conn, err := net.DialTimeout("udp4", net.JoinHostPort(ip, "137"), 300*time.Millisecond)
	if err != nil {
		return ""
	}
	defer conn.Close()
	q := []byte{0x13, 0x37, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x20, 'C', 'K'}
	for i := 0; i < 30; i++ {
		q = append(q, 'A')
	}
	q = append(q, 0x00, 0x00, 0x21, 0x00, 0x01)
	_ = conn.SetDeadline(time.Now().Add(700 * time.Millisecond))
	if _, err := conn.Write(q); err != nil {
		return ""
	}
	buf := make([]byte, 1024)
	n, err := conn.Read(buf)
	if err != nil || n < 57 {
		return ""
	}
	count := int(buf[56])
	off := 57
	for i := 0; i < count && off+18 <= n; i++ {
		name := strings.TrimSpace(string(buf[off : off+15]))
		suffix := buf[off+15]
		flags := binary.BigEndian.Uint16(buf[off+16 : off+18])
		if suffix == 0x00 && flags&0x8000 == 0 && name != "" {
			return name
		}
		off += 18
	}
	return ""
}
