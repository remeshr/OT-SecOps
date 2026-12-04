package main

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/gopacket"
	"github.com/google/gopacket/layers"
	"github.com/google/gopacket/pcap"
)

// npcapAvailable reports whether the Npcap driver (wpcap.dll) is installed. Packet capture is optional:
// without it the collector still discovers devices via ARP, DHCP, mDNS, SSDP and NetBIOS.
func npcapAvailable() bool {
	sys := os.Getenv("SystemRoot")
	if sys == "" {
		sys = `C:\Windows`
	}
	for _, p := range []string{filepath.Join(sys, "System32", "Npcap", "wpcap.dll"), filepath.Join(sys, "System32", "wpcap.dll")} {
		if _, err := os.Stat(p); err == nil {
			return true
		}
	}
	return false
}

// captureInterface passively sniffs one interface (promiscuous). It learns MAC/IP pairs from every
// frame and aggregates IPv4 flows. Put the collector on a SPAN/mirror port to see traffic between
// other devices; on a normal switch port it sees broadcasts plus its own traffic.
func captureInterface(ctx context.Context, ln localNet, inv *Inventory, log *Logger) {
	devs, err := pcap.FindAllDevs()
	if err != nil {
		log.Warn("packet capture unavailable: %v", err)
		return
	}
	var name string
	for _, d := range devs {
		for _, a := range d.Addresses {
			if a.IP.Equal(ln.ip) {
				name = d.Name
			}
		}
	}
	if name == "" {
		log.Warn("no capture device matches interface %s (%s)", ln.iface.Name, ln.iface.IP)
		return
	}
	h, err := pcap.OpenLive(name, 256, true, time.Second)
	if err != nil {
		log.Warn("cannot open capture on %s: %v", ln.iface.Name, err)
		return
	}
	defer h.Close()
	_ = h.SetBPFFilter("arp or ip")
	log.Info("passive packet capture active on %s (%s)", ln.iface.Name, ln.iface.CIDR)
	src := gopacket.NewPacketSource(h, h.LinkType())
	src.NoCopy = true
	seenPairs := map[string]time.Time{}
	for {
		select {
		case <-ctx.Done():
			return
		case pkt, ok := <-src.Packets():
			if !ok {
				return
			}
			handlePacket(pkt, ln, inv, seenPairs)
		}
	}
}

func handlePacket(pkt gopacket.Packet, ln localNet, inv *Inventory, seen map[string]time.Time) {
	eth, _ := pkt.Layer(layers.LayerTypeEthernet).(*layers.Ethernet)
	if arp, ok := pkt.Layer(layers.LayerTypeARP).(*layers.ARP); ok {
		ip := net.IP(arp.SourceProtAddress).String()
		mac := net.HardwareAddr(arp.SourceHwAddress).String()
		if ln.ipnet.Contains(net.IP(arp.SourceProtAddress)) {
			observeOnce(inv, seen, mac, ip, "arp")
		}
		return
	}
	ip4, ok := pkt.Layer(layers.LayerTypeIPv4).(*layers.IPv4)
	if !ok {
		return
	}
	if eth != nil {
		if ln.ipnet.Contains(ip4.SrcIP) {
			observeOnce(inv, seen, eth.SrcMAC.String(), ip4.SrcIP.String(), "capture")
		}
		if ln.ipnet.Contains(ip4.DstIP) && !ip4.DstIP.IsMulticast() {
			observeOnce(inv, seen, eth.DstMAC.String(), ip4.DstIP.String(), "capture")
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	f := Flow{SrcIP: ip4.SrcIP.String(), DstIP: ip4.DstIP.String(), Bytes: int64(ip4.Length), Packets: 1, FirstSeen: now, LastSeen: now}
	if ip4.DstIP.IsMulticast() || ip4.DstIP.Equal(net.IPv4bcast) || strings.HasSuffix(f.DstIP, ".255") {
		return
	}
	switch {
	case pkt.Layer(layers.LayerTypeTCP) != nil:
		t := pkt.Layer(layers.LayerTypeTCP).(*layers.TCP)
		f.Transport = "tcp"
		p := serverPort(int(t.SrcPort), int(t.DstPort))
		if p == int(t.SrcPort) { // response direction → normalise to client→server
			f.SrcIP, f.DstIP = f.DstIP, f.SrcIP
		}
		f.Port = &p
	case pkt.Layer(layers.LayerTypeUDP) != nil:
		u := pkt.Layer(layers.LayerTypeUDP).(*layers.UDP)
		f.Transport = "udp"
		p := serverPort(int(u.SrcPort), int(u.DstPort))
		if p == int(u.SrcPort) {
			f.SrcIP, f.DstIP = f.DstIP, f.SrcIP
		}
		f.Port = &p
	default:
		return
	}
	inv.AddFlow(f)
}

// serverPort picks the well-known side of a connection (lower / known industrial port).
func serverPort(a, b int) int {
	if _, ok := serviceNames[a]; ok {
		return a
	}
	if _, ok := serviceNames[b]; ok {
		return b
	}
	if a < b {
		return a
	}
	return b
}

func observeOnce(inv *Inventory, seen map[string]time.Time, mac, ip, src string) {
	k := mac + ip
	if t, ok := seen[k]; ok && time.Since(t) < time.Minute {
		return
	}
	seen[k] = time.Now()
	inv.Observe(Observation{MAC: mac, IP: ip, Source: src})
}
