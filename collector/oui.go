package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	_ "embed"
	"strings"
	"sync"
)

// oui.txt.gz is generated at build time from the IEEE MA-L registry (build.ps1): "AABBCC<TAB>Vendor" lines.
//
//go:embed oui.txt.gz
var ouiData []byte

var (
	ouiOnce sync.Once
	ouiMap  map[string]string
)

func lookupVendor(mac string) string {
	ouiOnce.Do(func() {
		ouiMap = map[string]string{}
		zr, err := gzip.NewReader(bytes.NewReader(ouiData))
		if err != nil {
			return
		}
		sc := bufio.NewScanner(zr)
		for sc.Scan() {
			line := sc.Text()
			if i := strings.IndexByte(line, '\t'); i == 6 {
				ouiMap[line[:6]] = line[7:]
			}
		}
	})
	p := strings.ToUpper(strings.ReplaceAll(mac, ":", ""))
	if len(p) < 6 {
		return ""
	}
	// Locally administered (randomised) MACs have no registered vendor.
	if b := p[1]; b == '2' || b == '6' || b == 'A' || b == 'E' {
		return ""
	}
	return ouiMap[p[:6]]
}
