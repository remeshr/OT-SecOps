# Builds ots-collector.exe and the Windows installer (OTSecurityCollector-Setup-<version>.exe) into collector\dist.
# Requirements: Go 1.22+ and Inno Setup 6 (ISCC.exe). Run: powershell -ExecutionPolicy Bypass -File collector\build.ps1
param([string]$Version = "1.0.0", [switch]$SkipOui)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
New-Item -ItemType Directory -Force -Path "$root\dist" | Out-Null

# 1. Vendor (OUI) database from the public IEEE MA-L registry, embedded in the exe.
$ouiGz = "$root\oui.txt.gz"
if (-not $SkipOui) {
  try {
    Write-Host "Downloading IEEE OUI registry…"
    $csv = "$env:TEMP\ots-oui.csv"
    Invoke-WebRequest -Uri "https://standards-oui.ieee.org/oui/oui.csv" -OutFile $csv -UseBasicParsing -TimeoutSec 120
    $lines = Import-Csv $csv | Where-Object { $_.Assignment -match '^[0-9A-F]{6}$' } | ForEach-Object { "$($_.Assignment)`t$($_.'Organization Name'.Trim())" }
    $ms = New-Object System.IO.MemoryStream
    $gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionLevel]::Optimal)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($lines -join "`n"))
    $gz.Write($bytes, 0, $bytes.Length); $gz.Close()
    [System.IO.File]::WriteAllBytes($ouiGz, $ms.ToArray())
    Write-Host "  $($lines.Count) vendor prefixes embedded"
  } catch {
    Write-Warning "Could not reach the IEEE registry ($_). Trying the npm-packaged copy…"
    try { node "$root\gen-oui.mjs" } catch { Write-Warning "npm fallback failed ($_). Using the existing embedded file." }
  }
}
if (-not (Test-Path $ouiGz)) { throw "oui.txt.gz is missing and could not be downloaded" }

# 2. Compile (static, no C toolchain needed; Npcap is loaded dynamically at runtime if installed).
$go = (Get-Command go -ErrorAction SilentlyContinue).Source
if (-not $go) { $go = "C:\Program Files\Go\bin\go.exe" }
$env:CGO_ENABLED = "0"; $env:GOOS = "windows"; $env:GOARCH = "amd64"
& $go mod tidy
& $go build -trimpath -ldflags "-s -w -X main.version=$Version" -o "$root\dist\ots-collector.exe" .
if ($LASTEXITCODE -ne 0) { throw "go build failed" }
Write-Host "Built dist\ots-collector.exe"

# 3. Installer.
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup (ISCC.exe) not found" }
& $iscc "/DAppVersion=$Version" "$root\installer.iss" | Out-Host
if ($LASTEXITCODE -ne 0) { throw "installer build failed" }
Get-ChildItem "$root\dist" | Format-Table Name, Length
