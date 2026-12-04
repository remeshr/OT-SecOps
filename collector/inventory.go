package main

import (
	"sort"
	"strings"
	"sync"
	"time"
)

type OpenPort struct {
	Port      int    `json:"port"`
	Transport string `json:"transport"`
	Service   string `json:"service,omitempty"`
	Banner    string `json:"banner,omitempty"`
}

type Device struct {
	MAC         string            `json:"mac"`
	IPs         []string          `json:"ips"`
	Hostname    string            `json:"hostname,omitempty"`
	Vendor      string            `json:"vendor,omitempty"`
	Model       string            `json:"model,omitempty"`
	OS          string            `json:"os,omitempty"`
	DeviceClass string            `json:"deviceClass,omitempty"`
	OpenPorts   []OpenPort        `json:"openPorts"`
	Sources     []string          `json:"sources"`
	FirstSeen   string            `json:"firstSeen,omitempty"`
	LastSeen    string            `json:"lastSeen"`
	Details     map[string]string `json:"details,omitempty"`
}

type Flow struct {
	SrcIP     string `json:"srcIp"`
	DstIP     string `json:"dstIp"`
	SrcMAC    string `json:"srcMac,omitempty"`
	DstMAC    string `json:"dstMac,omitempty"`
	Transport string `json:"transport"`
	Port      *int   `json:"port,omitempty"`
	Bytes     int64  `json:"bytes"`
	Packets   int64  `json:"packets"`
	FirstSeen string `json:"firstSeen"`
	LastSeen  string `json:"lastSeen"`
}

type HostInfo struct {
	Hostname   string          `json:"hostname,omitempty"`
	OS         string          `json:"os,omitempty"`
	Interfaces []InterfaceInfo `json:"interfaces,omitempty"`
	Npcap      bool            `json:"npcap"`
}

type IngestBatch struct {
	BatchKind string    `json:"batchKind"`
	Host      *HostInfo `json:"host,omitempty"`
	Devices   []Device  `json:"devices"`
	Flows     []Flow    `json:"flows"`
}

type entry struct {
	d      Device
	dirty  bool
	ips    map[string]bool
	srcs   map[string]bool
	ports  map[int]OpenPort
	lastTx time.Time
}

// Inventory keeps the latest view of every device by MAC and tracks what changed since the last upload.
type Inventory struct {
	mu      sync.Mutex
	devices map[string]*entry
	flows   map[string]*Flow
	byIP    map[string]string // ip -> mac (learned from ARP / capture)
	pending map[string][]Observation // IP-only observations waiting for the MAC to be learned
}

func NewInventory() *Inventory {
	return &Inventory{devices: map[string]*entry{}, flows: map[string]*Flow{}, byIP: map[string]string{}, pending: map[string][]Observation{}}
}

func normMAC(m string) string {
	m = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(m), "-", ":"))
	if len(m) != 17 || m == "ff:ff:ff:ff:ff:ff" || m == "00:00:00:00:00:00" || strings.HasPrefix(m, "01:00:5e") || strings.HasPrefix(m, "33:33") {
		return ""
	}
	return m
}

// Observation is a partial update from any discovery source.
type Observation struct {
	MAC, IP, Hostname, Vendor, Model, OS, DeviceClass, Source string
	Ports                                                    []OpenPort
	Details                                                  map[string]string
}

func (inv *Inventory) Observe(o Observation) {
	inv.mu.Lock()
	replay := inv.observeLocked(o)
	inv.mu.Unlock()
	for _, r := range replay {
		inv.Observe(r)
	}
}

func (inv *Inventory) observeLocked(o Observation) []Observation {
	mac := normMAC(o.MAC)
	if mac == "" && o.IP != "" {
		mac = inv.byIP[o.IP]
	}
	if mac == "" {
		// Identity is MAC-based; never create devices from IP alone. Keep it until ARP/capture reveals the MAC.
		if o.IP != "" && len(inv.pending[o.IP]) < 20 {
			inv.pending[o.IP] = append(inv.pending[o.IP], o)
		}
		return nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	var replay []Observation
	e, ok := inv.devices[mac]
	if !ok {
		e = &entry{d: Device{MAC: mac, FirstSeen: now, Details: map[string]string{}}, ips: map[string]bool{}, srcs: map[string]bool{}, ports: map[int]OpenPort{}, dirty: true}
		if v := lookupVendor(mac); v != "" {
			e.d.Vendor = v
		}
		inv.devices[mac] = e
	}
	changed := false
	set := func(dst *string, v string) {
		if v != "" && *dst != v {
			*dst = v
			changed = true
		}
	}
	if o.IP != "" && !e.ips[o.IP] {
		e.ips[o.IP] = true
		inv.byIP[o.IP] = mac
		changed = true
		for _, p := range inv.pending[o.IP] {
			p.MAC = mac
			replay = append(replay, p)
		}
		delete(inv.pending, o.IP)
	}
	set(&e.d.Hostname, o.Hostname)
	if o.Vendor != "" && e.d.Vendor == "" {
		set(&e.d.Vendor, o.Vendor)
	}
	set(&e.d.Model, o.Model)
	set(&e.d.OS, o.OS)
	set(&e.d.DeviceClass, o.DeviceClass)
	if o.Source != "" && !e.srcs[o.Source] {
		e.srcs[o.Source] = true
		changed = true
	}
	for _, p := range o.Ports {
		if old, ok := e.ports[p.Port]; !ok || (p.Banner != "" && old.Banner != p.Banner) {
			e.ports[p.Port] = p
			changed = true
		}
	}
	for k, v := range o.Details {
		if v != "" && e.d.Details[k] != v {
			e.d.Details[k] = v
			changed = true
		}
	}
	e.d.LastSeen = now
	// Upload at least every 10 minutes so "last seen" stays fresh in the console.
	if changed || time.Since(e.lastTx) > 10*time.Minute {
		e.dirty = true
	}
	return replay
}

func (inv *Inventory) MACForIP(ip string) string {
	inv.mu.Lock()
	defer inv.mu.Unlock()
	return inv.byIP[ip]
}

func (inv *Inventory) KnownIPs() []string {
	inv.mu.Lock()
	defer inv.mu.Unlock()
	out := make([]string, 0, len(inv.byIP))
	for ip := range inv.byIP {
		out = append(out, ip)
	}
	sort.Strings(out)
	return out
}

func (inv *Inventory) AddFlow(f Flow) {
	key := f.SrcIP + ">" + f.DstIP + "/" + f.Transport
	if f.Port != nil {
		key += "/" + itoa(*f.Port)
	}
	inv.mu.Lock()
	defer inv.mu.Unlock()
	if x, ok := inv.flows[key]; ok {
		x.Bytes += f.Bytes
		x.Packets += f.Packets
		x.LastSeen = f.LastSeen
		return
	}
	inv.flows[key] = &f
}

// TakeChanges returns devices changed since the last call and all accumulated flows (which are then reset).
func (inv *Inventory) TakeChanges(all bool) ([]Device, []Flow) {
	inv.mu.Lock()
	defer inv.mu.Unlock()
	var out []Device
	for _, e := range inv.devices {
		if !e.dirty && !all {
			continue
		}
		d := e.d
		d.IPs = keys(e.ips)
		d.Sources = keys(e.srcs)
		d.OpenPorts = make([]OpenPort, 0, len(e.ports))
		for _, p := range e.ports {
			d.OpenPorts = append(d.OpenPorts, p)
		}
		sort.Slice(d.OpenPorts, func(i, j int) bool { return d.OpenPorts[i].Port < d.OpenPorts[j].Port })
		if len(d.Details) == 0 {
			d.Details = nil
		}
		out = append(out, d)
		e.dirty = false
		e.lastTx = time.Now()
	}
	flows := make([]Flow, 0, len(inv.flows))
	for _, f := range inv.flows {
		flows = append(flows, *f)
	}
	inv.flows = map[string]*Flow{}
	return out, flows
}

// MarkDirty re-queues devices after a failed upload.
func (inv *Inventory) MarkDirty(devs []Device) {
	inv.mu.Lock()
	defer inv.mu.Unlock()
	for _, d := range devs {
		if e, ok := inv.devices[d.MAC]; ok {
			e.dirty = true
		}
	}
}

func (inv *Inventory) Count() int {
	inv.mu.Lock()
	defer inv.mu.Unlock()
	return len(inv.devices)
}

func keys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func itoa(i int) string { return strconvItoa(i) }
