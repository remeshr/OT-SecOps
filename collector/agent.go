package main

import (
	"context"
	"os"
	"runtime"
	"sync"
	"time"
)

type Agent struct {
	cfg    LocalConfig
	log    *Logger
	client *Client
	inv    *Inventory

	mu       sync.Mutex
	remote   RemoteConfig
	nets     []localNet
	started  time.Time
	lastErr  string
	uploaded int
}

func NewAgent(cfg LocalConfig, log *Logger) *Agent {
	return &Agent{cfg: cfg, log: log, client: NewClient(cfg), inv: NewInventory(), started: time.Now()}
}

func (a *Agent) rc() RemoteConfig {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.remote
}

// Run blocks until ctx is cancelled.
func (a *Agent) Run(ctx context.Context) {
	a.log.Info("OT Security Operations Collector %s starting (console %s)", version, a.cfg.ServerURL)
	// Wait for the console to accept us; keep retrying (the plant network may come up after boot).
	backoff := 5 * time.Second
	for {
		rc, err := a.client.FetchConfig(ctx)
		if err == nil {
			a.mu.Lock()
			a.remote = rc
			a.mu.Unlock()
			a.log.Info("registered as %q; passive=%v lightDiscovery=%v serviceProbe=%v capture=%v", rc.Name, rc.PassiveListeners, rc.LightDiscovery, rc.ServiceProbe, rc.PacketCapture)
			break
		}
		a.log.Warn("console not reachable or rejected token: %v (retrying in %s)", err, backoff)
		if ae, ok := err.(*apiError); ok && (ae.Status == 401 || ae.Status == 403) {
			backoff = 5 * time.Minute
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 2*time.Minute {
			backoff *= 2
		}
	}

	a.nets = localNetworks(a.cfg.Interfaces)
	for _, n := range a.nets {
		a.log.Info("monitoring %s on %s (%s)", n.iface.CIDR, n.iface.Name, n.iface.IP)
	}
	rc := a.rc()
	if rc.PassiveListeners {
		go listenDHCP(ctx, a.inv, a.log)
		go listenSSDP(ctx, a.inv, a.log, rc.LightDiscovery)
		go listenMDNS(ctx, a.inv, a.log)
	}
	if rc.PacketCapture {
		if npcapAvailable() {
			for _, n := range a.nets {
				go captureInterface(ctx, n, a.inv, a.log)
			}
		} else {
			a.log.Info("Npcap not installed — passive packet capture and flow discovery disabled (device discovery continues)")
		}
	}

	var wg sync.WaitGroup
	wg.Add(4)
	go func() { defer wg.Done(); a.discoveryLoop(ctx) }()
	go func() { defer wg.Done(); a.uploadLoop(ctx) }()
	go func() { defer wg.Done(); a.heartbeatLoop(ctx) }()
	go func() { defer wg.Done(); a.configLoop(ctx) }()
	wg.Wait()
	a.log.Info("collector stopped")
}

// discoveryLoop: ARP cache harvest every minute; full light-discovery sweep on the configured interval.
func (a *Agent) discoveryLoop(ctx context.Context) {
	var lastSweep time.Time
	first := true
	for {
		rc := a.rc()
		sweepDue := rc.LightDiscovery && (first || time.Since(lastSweep) >= time.Duration(rc.SweepIntervalMinute)*time.Minute)
		if sweepDue {
			lastSweep = time.Now()
			a.sweep(ctx, rc)
		}
		a.harvestARP(ctx, rc)
		if first {
			first = false
			a.flush(ctx, "initial", true)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

func (a *Agent) harvestARP(ctx context.Context, rc RemoteConfig) {
	for ip, mac := range readARPTable(ctx) {
		if excluded(ip, rc.ExcludedIPs) || !a.inScope(ip) {
			continue
		}
		a.inv.Observe(Observation{MAC: mac, IP: ip, Source: "arp"})
	}
}

func (a *Agent) inScope(ip string) bool {
	for _, n := range a.nets {
		if n.ipnet.Contains(parseIP(ip)) {
			return true
		}
	}
	return false
}

func (a *Agent) sweep(ctx context.Context, rc RemoteConfig) {
	a.log.Info("light discovery sweep starting")
	go ssdpSearch(ctx, a.inv, true)
	mdnsQuery()
	for _, n := range a.nets {
		sent := arpSweep(ctx, n, rc.MaxHostsPerSweep, rc.ExcludedIPs, 50)
		a.log.Info("ARP sweep of %s: %d address(es) checked", n.iface.CIDR, sent)
	}
	time.Sleep(3 * time.Second) // let ARP replies settle
	a.harvestARP(ctx, rc)
	// Names: DNS PTR and NetBIOS for every live host (read-only queries).
	ips := a.inv.KnownIPs()
	sem := make(chan struct{}, 16)
	var wg sync.WaitGroup
	for _, ip := range ips {
		if !a.inScope(ip) || excluded(ip, rc.ExcludedIPs) {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(ip string) {
			defer wg.Done()
			defer func() { <-sem }()
			name := reverseName(ctx, ip)
			if name == "" {
				name = netbiosName(ip)
			}
			if name != "" {
				a.inv.Observe(Observation{IP: ip, Hostname: name, Source: "dns"})
			}
		}(ip)
	}
	wg.Wait()
	if rc.ServiceProbe && len(rc.ProbePorts) > 0 {
		var targets []string
		for _, ip := range ips {
			if a.inScope(ip) {
				targets = append(targets, ip)
			}
		}
		probeAll(ctx, targets, rc.ProbePorts, rc.ProbeConcurrency, rc.ExcludedIPs, a.inv, a.log)
	}
	a.log.Info("sweep complete: %d device(s) known", a.inv.Count())
	a.flush(ctx, "sweep", false)
}

func (a *Agent) uploadLoop(ctx context.Context) {
	for {
		secs := a.rc().IngestSeconds
		if secs < 10 {
			secs = 30
		}
		select {
		case <-ctx.Done():
			a.flush(context.Background(), "delta", false)
			return
		case <-time.After(time.Duration(secs) * time.Second):
		}
		spoolReplay(ctx, a.client, a.log)
		a.flush(ctx, "delta", false)
	}
}

func (a *Agent) flush(ctx context.Context, kind string, all bool) {
	devs, flows := a.inv.TakeChanges(all)
	if len(devs) == 0 && len(flows) == 0 && kind == "delta" {
		return
	}
	batch := IngestBatch{BatchKind: kind, Devices: devs, Flows: flows}
	if kind != "delta" {
		host, _ := os.Hostname()
		hi := &HostInfo{Hostname: host, OS: runtime.GOOS + "/" + runtime.GOARCH, Npcap: npcapAvailable()}
		for _, n := range a.nets {
			hi.Interfaces = append(hi.Interfaces, n.iface)
		}
		batch.Host = hi
	}
	for len(batch.Devices) > 1500 { // keep requests well under the server limit
		part := batch
		part.Devices = batch.Devices[:1500]
		part.Flows = nil
		a.send(ctx, part)
		batch.Devices = batch.Devices[1500:]
	}
	a.send(ctx, batch)
}

func (a *Agent) send(ctx context.Context, batch IngestBatch) {
	c, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	res, err := a.client.Ingest(c, batch)
	if err != nil {
		a.mu.Lock()
		a.lastErr = err.Error()
		a.mu.Unlock()
		a.log.Warn("upload failed (%v) — %d device(s) and %d flow(s) spooled for retry", err, len(batch.Devices), len(batch.Flows))
		if ae, ok := err.(*apiError); !ok || ae.Status >= 500 || ae.Status == 429 {
			_ = spoolWrite(batch)
		}
		return
	}
	a.mu.Lock()
	a.lastErr = ""
	a.uploaded += len(batch.Devices)
	if res.Config.CollectorID != "" {
		a.remote = res.Config
	}
	a.mu.Unlock()
	if len(batch.Devices)+len(batch.Flows) > 0 {
		a.log.Info("uploaded %d device(s), %d flow(s) [%s]; console created %d new device(s), %d new flow(s)", len(batch.Devices), len(batch.Flows), batch.BatchKind, res.NewDevices, res.NewFlows)
	}
}

func (a *Agent) heartbeatLoop(ctx context.Context) {
	for {
		a.mu.Lock()
		status, msg := "online", ""
		if a.lastErr != "" {
			status, msg = "degraded", "Last upload failed: "+a.lastErr
		}
		stats := map[string]any{"devicesKnown": a.inv.Count(), "devicesUploaded": a.uploaded, "uptimeMinutes": int(time.Since(a.started).Minutes()), "npcap": npcapAvailable(), "networks": len(a.nets)}
		a.mu.Unlock()
		c, cancel := context.WithTimeout(ctx, 20*time.Second)
		if err := a.client.Heartbeat(c, status, msg, stats); err != nil {
			a.log.Warn("heartbeat failed: %v", err)
		}
		cancel()
		secs := a.rc().HeartbeatSeconds
		if secs < 15 {
			secs = 60
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(secs) * time.Second):
		}
	}
}

func (a *Agent) configLoop(ctx context.Context) {
	for {
		secs := a.rc().ConfigSeconds
		if secs < 60 {
			secs = 300
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(secs) * time.Second):
		}
		c, cancel := context.WithTimeout(ctx, 20*time.Second)
		rc, err := a.client.FetchConfig(c)
		cancel()
		if err != nil {
			continue
		}
		old := a.rc()
		a.mu.Lock()
		a.remote = rc
		a.mu.Unlock()
		if old.ServiceProbe != rc.ServiceProbe || old.LightDiscovery != rc.LightDiscovery {
			a.log.Info("discovery settings changed by console: lightDiscovery=%v serviceProbe=%v", rc.LightDiscovery, rc.ServiceProbe)
		}
	}
}
