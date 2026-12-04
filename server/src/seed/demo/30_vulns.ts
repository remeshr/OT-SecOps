import type { DemoCtx } from '../demo.js';
import { J, SLA_DAYS, addDays, addHours, day, ins, insMany, makeApproval, type DemoAsset } from './00_helpers.js';

interface Tpl {
  key: string; match: (a: DemoAsset) => boolean; title: string; vendor: string; product: string; severity: string; cvss: number; vector: string;
  affected: string; fixed: string | null; exploit: string; adv?: string; conf?: string; desc: string; remediation: string; impact: string; comp?: string;
}

const N = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U';
const V = {
  dos: `${N}/C:N/I:N/A:H`, rce: `${N}/C:H/I:H/A:H`, auth: `${N}/C:H/I:H/A:H`, info: `${N}/C:L/I:N/A:N`, xss: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N',
  lpe: 'CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', adj: 'CVSS:3.1/AV:A/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', med: `${N}/C:L/I:L/A:N`,
};
const m = (re: RegExp, field: 'model' | 'os' | 'vendor' = 'model') => (a: DemoAsset) => re.test((a as any)[field] ?? '');

const ADVISORIES: Record<string, { vendor: string; title: string; severity: string; products: string[]; summary: string }> = {
  siemens_s7: { vendor: 'Siemens', title: 'Multiple vulnerabilities in SIMATIC S7-1500 CPU family', severity: 'critical', products: ['SIMATIC S7-1500', 'SIMATIC S7-1500F', 'SIMATIC ET 200SP'],
    summary: 'Synthetic advisory describing denial-of-service and session-protection weaknesses in S7-1500 firmware below V3.0.3. Update firmware and restrict S7comm-plus access to engineering hosts.' },
  siemens_hmi: { vendor: 'Siemens', title: 'SIMATIC WinCC and Comfort Panels — injection and key management issues', severity: 'high', products: ['SIMATIC WinCC V7.5', 'SIMATIC Comfort Panels'],
    summary: 'Synthetic advisory for WinCC runtime web navigator input handling and Comfort Panel project transfer protection.' },
  rockwell_logix: { vendor: 'Rockwell Automation', title: 'Logix controllers — crafted CIP request can cause major nonrecoverable fault', severity: 'critical', products: ['ControlLogix 5580', 'CompactLogix 5380'],
    summary: 'Synthetic advisory: a crafted CIP request can place the controller in a major nonrecoverable fault. Fixed in later firmware revisions; segment CIP access as a mitigation.' },
  rockwell_pv: { vendor: 'Rockwell Automation', title: 'PanelView Plus — remote code execution and file read', severity: 'critical', products: ['PanelView Plus 7', 'PanelView Plus 6'],
    summary: 'Synthetic advisory covering an upload handling flaw (PanelView Plus 7) and unauthenticated file read (PanelView Plus 6, no fix — end of support).' },
  schneider_mod: { vendor: 'Schneider Electric', title: 'Modicon controllers — authentication bypass and FTP denial of service', severity: 'critical', products: ['Modicon M580', 'Modicon M340'],
    summary: 'Synthetic advisory for UMAS authentication bypass on M580 below SV 4.20 and FTP service exhaustion on M340.' },
  abb_800: { vendor: 'ABB', title: 'AC 800M MMS server out-of-bounds read', severity: 'medium', products: ['AC 800M'],
    summary: 'Synthetic advisory: malformed MMS requests may disclose memory or restart the communication module.' },
  emerson_dv: { vendor: 'Emerson', title: 'DeltaV — hard-coded maintenance credential', severity: 'high', products: ['DeltaV PK Controller', 'Rosemount 1410S'],
    summary: 'Synthetic advisory for an undocumented maintenance account and gateway information disclosure. Hotfix available via Guardian support.' },
  triconex: { vendor: 'Schneider Electric', title: 'Triconex TriStation protocol lacks authentication', severity: 'high', products: ['Triconex Tricon CX'],
    summary: 'Synthetic advisory reiterating that the engineering protocol relies on keyswitch position and network isolation for protection.' },
  cisco_ie: { vendor: 'Cisco', title: 'IOS XE web UI privilege escalation (industrial switches)', severity: 'critical', products: ['Catalyst IE-3400', 'Catalyst 9300'],
    summary: 'Synthetic advisory: the HTTP server feature allows privilege escalation. Disable the web UI or upgrade. Listed in a synthetic known-exploited catalogue.' },
  fortinet: { vendor: 'Fortinet', title: 'FortiOS SSL-VPN heap overflow', severity: 'critical', products: ['FortiGate Rugged 60F'],
    summary: 'Synthetic advisory: pre-authentication heap overflow in the SSL-VPN daemon. Upgrade or disable SSL-VPN.' },
  moxa: { vendor: 'Moxa', title: 'Moxa NPort, EDR and OnCell — multiple vulnerabilities', severity: 'high', products: ['NPort 5650', 'NPort 5150A', 'EDR-810', 'EDR-G903', 'OnCell G3150A-LTE'],
    summary: 'Synthetic advisory: default credentials on Telnet console, command injection in the EDR web interface and a buffer overflow in OnCell.' },
  hirschmann: { vendor: 'Hirschmann (Belden)', title: 'HiOS — weak default SNMP configuration', severity: 'medium', products: ['RSP', 'MACH1040'],
    summary: 'Synthetic advisory: default SNMPv1/v2c communities remain enabled after commissioning on some HiOS releases.' },
  aveva: { vendor: 'AVEVA', title: 'PI Server and System Platform security update', severity: 'high', products: ['PI Server 2018 SP3', 'System Platform 2023 R2'],
    summary: 'Synthetic advisory: deserialization in PI Web API and an access-control weakness in the platform galaxy repository.' },
  inductive: { vendor: 'Inductive Automation', title: 'Ignition gateway — project import code execution', severity: 'high', products: ['Ignition 8.1'],
    summary: 'Synthetic advisory: importing a crafted project archive can execute code on the gateway. Upgrade to 8.1.35.' },
  honeywell: { vendor: 'Honeywell', title: 'HC900 controller configuration protocol lacks authentication', severity: 'high', products: ['HC900'],
    summary: 'Synthetic advisory: configuration changes are accepted without authentication when the controller is in program mode.' },
};

const TPL: Tpl[] = [
  { key: 's7_dos', match: (a) => /S7-1500/.test(a.model ?? '') && a.firmware !== 'V3.0.3', title: 'Crafted PROFINET DCP frames can force SIMATIC S7-1500 CPUs into STOP', vendor: 'Siemens', product: 'SIMATIC S7-1500', severity: 'high', cvss: 7.5, vector: V.dos, affected: '< V3.0.3', fixed: 'V3.0.3', exploit: 'none_known', adv: 'siemens_s7', desc: 'Specially crafted PROFINET DCP frames sent from the same broadcast domain cause the CPU to enter STOP mode.', remediation: 'Update CPU firmware to V3.0.3 during a maintenance window. Until then restrict L2 access at the cell switch.', impact: 'Controller stop halts the controlled process; restart requires operator action.' },
  { key: 's7_sess', match: (a) => /S7-1500 CPU 151[36]-/.test(a.model ?? '') && a.firmware !== 'V3.0.3', title: 'Weak session protection in S7comm-plus allows unauthorised program download', vendor: 'Siemens', product: 'SIMATIC S7-1500', severity: 'critical', cvss: 9.8, vector: V.auth, affected: '< V3.0', fixed: 'V3.0.3', exploit: 'poc_available', adv: 'siemens_s7', desc: 'An attacker with network access to TCP/102 can establish a session and download a modified program without knowing the CPU protection password.', remediation: 'Upgrade firmware and enable "Full access with password" protection level; allow TCP/102 only from engineering workstations.', impact: 'Unauthorised logic changes could alter reactor control behaviour.' },
  { key: 's7_300', match: m(/S7-300/), title: 'Malformed S7comm packets cause denial of service on S7-300 PN CPUs', vendor: 'Siemens', product: 'SIMATIC S7-300', severity: 'high', cvss: 7.5, vector: V.dos, affected: 'All versions', fixed: null, exploit: 'poc_available', desc: 'Malformed S7comm packets cause the CPU communication processor to stop responding.', remediation: 'No fix — product end of life. Replace with S7-1500; meanwhile restrict TCP/102 to the SCADA servers.', impact: 'Loss of view and control of distribution pumps.', comp: 'TCP/102 allow-list on ASH-HIR-01/02; pump stations have local hard-wired fallback.' },
  { key: 's7_1200', match: (a) => /S7-1200/.test(a.model ?? '') && a.firmware === 'V4.5.2', title: 'Open redirect in S7-1200 web server', vendor: 'Siemens', product: 'SIMATIC S7-1200', severity: 'medium', cvss: 5.4, vector: V.xss, affected: '< V4.6.1', fixed: 'V4.6.1', exploit: 'none_known', desc: 'The integrated web server redirects users to arbitrary URLs.', remediation: 'Update firmware to V4.6.1 or disable the web server.', impact: 'Low — web server not used operationally.' },
  { key: 'et200', match: m(/ET 200SP/), title: 'Uncontrolled resource consumption in ET 200SP web server', vendor: 'Siemens', product: 'SIMATIC ET 200SP', severity: 'medium', cvss: 5.3, vector: V.dos, affected: '< V2.9.7', fixed: 'V2.9.7', exploit: 'none_known', adv: 'siemens_s7', desc: 'Repeated HTTP requests exhaust the web server; the I/O function is unaffected.', remediation: 'Disable the web server or update firmware.', impact: 'Diagnostics web pages unavailable.' },
  { key: 'wincc', match: m(/WinCC V7\.5/), title: 'SQL injection in WinCC runtime web navigator', vendor: 'Siemens', product: 'SIMATIC WinCC V7.5', severity: 'high', cvss: 8.8, vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', affected: '< V7.5 SP2 Upd 12', fixed: 'WinCC V7.5 SP2 Upd 12', exploit: 'none_known', adv: 'siemens_hmi', desc: 'Authenticated users can inject SQL through a web navigator parameter.', remediation: 'Install WinCC V7.5 SP2 Update 12; disable web navigator where unused.', impact: 'Could allow tampering with archived alarm data.' },
  { key: 'comfort', match: m(/Comfort/), title: 'Hard-coded key protects Comfort Panel project transfer', vendor: 'Siemens', product: 'SIMATIC Comfort Panels', severity: 'medium', cvss: 6.5, vector: V.adj, affected: '< V18', fixed: 'WinCC Comfort V18', exploit: 'none_known', adv: 'siemens_hmi', desc: 'Project transfer uses a static key, allowing an adjacent attacker to read or alter transferred projects.', remediation: 'Upgrade to V18 runtime; transfer projects only from the EWS VLAN.', impact: 'Possible manipulation of HMI screens.' },
  { key: 'cl5580', match: (a) => /ControlLogix 5580/.test(a.model ?? '') && a.firmware !== '35.011', title: 'Crafted CIP request triggers major nonrecoverable fault on ControlLogix 5580', vendor: 'Rockwell Automation', product: 'ControlLogix 5580', severity: 'critical', cvss: 9.8, vector: V.dos, affected: '< 35.011', fixed: '35.011', exploit: 'poc_available', adv: 'rockwell_logix', desc: 'A crafted CIP forward-open request places the controller in a major nonrecoverable fault requiring a download to recover.', remediation: 'Upgrade to firmware 35.011; restrict CIP (TCP/44818) to authorised HMIs/SCADA.', impact: 'Filtration and dosing control lost until the program is re-downloaded.' },
  { key: 'cl5380', match: (a) => /CompactLogix 5380/.test(a.model ?? '') && a.firmware !== '34.014', title: 'Crafted CIP request triggers major nonrecoverable fault on CompactLogix 5380', vendor: 'Rockwell Automation', product: 'CompactLogix 5380', severity: 'high', cvss: 8.6, vector: V.dos, affected: '< 34.014', fixed: '34.014', exploit: 'poc_available', adv: 'rockwell_logix', desc: 'Same flaw as the ControlLogix family on CompactLogix 5380 controllers.', remediation: 'Upgrade firmware to 34.014.', impact: 'Packaging line stop.' },
  { key: 'ml1400', match: m(/MicroLogix/), title: 'MicroLogix 1400 web server allows unauthenticated configuration change', vendor: 'Rockwell Automation', product: 'MicroLogix 1400', severity: 'high', cvss: 7.5, vector: `${N}/C:N/I:H/A:N`, affected: 'All versions', fixed: null, exploit: 'poc_available', desc: 'The embedded web server permits configuration changes without authentication.', remediation: 'Disable the web server via the channel configuration; plan replacement (product discontinued).', impact: 'Compressor and nitrogen generator could be stopped.', comp: 'Web server disabled on UTL-PLC-01 only; switch ACL restricts HTTP.' },
  { key: 'pv7', match: m(/PanelView Plus 7/), title: 'Remote code execution via crafted file upload to PanelView Plus 7', vendor: 'Rockwell Automation', product: 'PanelView Plus 7', severity: 'critical', cvss: 9.8, vector: V.rce, affected: '< FactoryTalk View ME 13.00', fixed: 'FactoryTalk View ME 13.00', exploit: 'poc_available', adv: 'rockwell_pv', desc: 'A crafted upload to the terminal web service allows arbitrary code execution.', remediation: 'Upgrade terminal firmware and runtime to V13; disable the web server.', impact: 'Operator view could be manipulated.' },
  { key: 'pv6', match: m(/PanelView Plus 6/), title: 'Unauthenticated file read on PanelView Plus 6', vendor: 'Rockwell Automation', product: 'PanelView Plus 6', severity: 'high', cvss: 7.5, vector: `${N}/C:H/I:N/A:N`, affected: 'All versions', fixed: null, exploit: 'poc_available', adv: 'rockwell_pv', desc: 'Arbitrary files can be read from the terminal without authentication.', remediation: 'Replace with PanelView Plus 7; isolate on HMI VLAN.', impact: 'Disclosure of project and credentials.' },
  { key: 'm580', match: (a) => /M580/.test(a.model ?? '') && a.firmware === 'SV 4.10', title: 'Authentication bypass via UMAS function code on Modicon M580', vendor: 'Schneider Electric', product: 'Modicon M580', severity: 'critical', cvss: 9.8, vector: V.auth, affected: '< SV 4.20', fixed: 'SV 4.20', exploit: 'poc_available', adv: 'schneider_mod', desc: 'A crafted Modbus function-code-90 (UMAS) sequence bypasses application password protection.', remediation: 'Upgrade to SV 4.20 and enable application password + memory protection.', impact: 'Unauthorised logic or setpoint change on boiler combustion control.' },
  { key: 'm340', match: m(/M340/), title: 'FTP service denial of service on Modicon M340', vendor: 'Schneider Electric', product: 'Modicon M340', severity: 'high', cvss: 7.5, vector: V.dos, affected: '< SV 3.50', fixed: 'SV 3.50', exploit: 'none_known', adv: 'schneider_mod', desc: 'Crafted FTP commands cause the CPU to reboot.', remediation: 'Disable FTP; upgrade to SV 3.50.', impact: 'Condensate return / fuel oil transfer interruption.' },
  { key: 'harmony', match: m(/Harmony GTU/), title: 'Cleartext credentials in Vijeo Designer project file', vendor: 'Schneider Electric', product: 'Harmony GTU', severity: 'medium', cvss: 5.5, vector: V.lpe, affected: '< 6.2 SP13', fixed: 'Vijeo Designer 6.2 SP13', exploit: 'none_known', desc: 'User credentials are stored unencrypted in project archives.', remediation: 'Upgrade Vijeo Designer; rotate panel passwords.', impact: 'Credential disclosure.' },
  { key: 'ac800', match: m(/AC 800M/), title: 'MMS server out-of-bounds read in AC 800M', vendor: 'ABB', product: 'AC 800M', severity: 'medium', cvss: 6.5, vector: `${N}/C:L/I:N/A:L`, affected: '< 6.1.1-3', fixed: '6.1.1-3', exploit: 'none_known', adv: 'abb_800', desc: 'Malformed MMS requests cause an out-of-bounds read.', remediation: 'Apply 800xA 6.1.1 RU4 controller firmware during turnaround.', impact: 'Communication module restart; redundant controller takes over.' },
  { key: 'deltav', match: m(/DeltaV/), title: 'Hard-coded maintenance credential in DeltaV controller service', vendor: 'Emerson', product: 'DeltaV PK Controller', severity: 'high', cvss: 8.8, vector: V.adj, affected: '14.3.1 before hotfix 7', fixed: '14.3.1 hotfix 7', exploit: 'none_known', adv: 'emerson_dv', desc: 'An undocumented maintenance account exists on the controller service port.', remediation: 'Apply hotfix 7 via vendor; block the service port at the area control network.', impact: 'Could allow controller configuration changes.' },
  { key: 'tricon', match: m(/Tricon/), title: 'TriStation engineering protocol lacks authentication', vendor: 'Schneider Electric', product: 'Triconex Tricon CX', severity: 'high', cvss: 8.1, vector: 'CVSS:3.1/AV:A/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', affected: 'All versions', fixed: null, exploit: 'known_exploited', adv: 'triconex', conf: 'needs_validation', desc: 'The engineering protocol does not authenticate the workstation; protection relies on keyswitch position and isolation.', remediation: 'Keep keyswitch in RUN; restrict UDP/1502 to the SIS EWS; monitor for program mode changes.', impact: 'Unsafe modification of safety logic.', comp: 'Keyswitch in RUN with key held by process safety; NFD-SISFW-01 allow-list; alerts on TriStation traffic.' },
  { key: 'prosafe', match: m(/ProSafe/), title: 'Vnet/IP open communication driver denial of service', vendor: 'Yokogawa', product: 'ProSafe-RS', severity: 'medium', cvss: 5.9, vector: 'CVSS:3.1/AV:A/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:H', affected: '< R4.08', fixed: 'R4.08.00', exploit: 'none_known', desc: 'Malformed packets on the Vnet/IP bus can stop communication.', remediation: 'Upgrade at next turnaround; Vnet/IP domain is isolated.', impact: 'Loss of SIS diagnostics; trip function unaffected.' },
  { key: 'ie3400', match: m(/IE-3400|9300/), title: 'Privilege escalation in IOS XE web UI on industrial switches', vendor: 'Cisco', product: 'Catalyst IE-3400 / 9300', severity: 'critical', cvss: 10.0, vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', affected: '< IOS-XE 17.9.5', fixed: 'IOS-XE 17.9.5', exploit: 'known_exploited', adv: 'cisco_ie', desc: 'The HTTP server feature lets an unauthenticated attacker create a privileged account.', remediation: 'Disable "ip http server" / "ip http secure-server" and upgrade to 17.9.5.', impact: 'Switch takeover enables traffic manipulation between zones.' },
  { key: 'forti', match: m(/FortiGate/), title: 'Heap overflow in FortiOS SSL-VPN daemon', vendor: 'Fortinet', product: 'FortiGate Rugged 60F', severity: 'critical', cvss: 9.8, vector: V.rce, affected: '< 7.2.9 / < 7.4.4', fixed: 'FortiOS 7.2.9', exploit: 'known_exploited', adv: 'fortinet', desc: 'A pre-authentication heap overflow in the SSL-VPN daemon allows remote code execution.', remediation: 'Upgrade FortiOS; disable SSL-VPN on OT boundary firewalls.', impact: 'Compromise of the IT/OT boundary.' },
  { key: 'hirsch', match: m(/RSP|MACH1040/), title: 'Default SNMP communities enabled on HiOS switches', vendor: 'Hirschmann (Belden)', product: 'HiOS', severity: 'medium', cvss: 5.3, vector: V.info, affected: 'Factory configuration', fixed: 'HiOS 09.1.00', exploit: 'none_known', adv: 'hirschmann', conf: 'suspected', desc: 'SNMPv1/v2c default communities respond to read requests.', remediation: 'Disable SNMPv1/v2c; configure SNMPv3.', impact: 'Topology disclosure.' },
  { key: 'nport', match: m(/NPort/), title: 'NPort Telnet console accepts default credentials', vendor: 'Moxa', product: 'NPort', severity: 'high', cvss: 8.8, vector: V.adj, affected: 'All versions', fixed: 'v3.12', exploit: 'poc_available', adv: 'moxa', desc: 'The Telnet console is enabled with factory credentials.', remediation: 'Disable Telnet, set an administrator password, upgrade to v3.12.', impact: 'Serial traffic to analysers and flow computers could be redirected.' },
  { key: 'edr', match: m(/EDR-/), title: 'OS command injection in Moxa EDR web interface', vendor: 'Moxa', product: 'EDR series', severity: 'high', cvss: 8.8, vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', affected: '< v5.13', fixed: 'v5.13', exploit: 'none_known', adv: 'moxa', desc: 'Authenticated users can inject OS commands via a diagnostic page.', remediation: 'Upgrade firmware; restrict management to the EWS VLAN.', impact: 'Firewall bypass into SIS / cell zone.' },
  { key: 'oncell', match: m(/OnCell/), title: 'Buffer overflow in OnCell cellular gateway', vendor: 'Moxa', product: 'OnCell G3150A-LTE', severity: 'high', cvss: 7.2, vector: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H', affected: '< v1.4', fixed: 'v1.4', exploit: 'none_known', adv: 'moxa', desc: 'A crafted request to the management interface overflows a buffer.', remediation: 'Upgrade to v1.4; management via private APN only.', impact: 'Loss of telemetry to booster stations.', comp: 'Private APN with no public IP; management disabled on WAN.' },
  { key: 'win7', match: m(/Windows 7/, 'os'), title: 'SMBv1 remote code execution on legacy Windows hosts', vendor: 'Microsoft', product: 'Windows 7', severity: 'critical', cvss: 9.8, vector: V.rce, affected: 'Windows 7 SP1 (end of support)', fixed: null, exploit: 'known_exploited', desc: 'SMBv1 is enabled and the host lacks the security update addressing remote code execution.', remediation: 'Disable SMBv1; migrate engineering software to a supported OS.', impact: 'Wormable malware could spread to engineering tools.' },
  { key: 'w2008', match: m(/Server 2008/, 'os'), title: 'Pre-authentication RDP remote code execution on Server 2008 R2', vendor: 'Microsoft', product: 'Windows Server 2008 R2', severity: 'critical', cvss: 9.8, vector: V.rce, affected: 'Server 2008 R2 (end of support)', fixed: null, exploit: 'known_exploited', desc: 'Remote Desktop Services accepts crafted requests before authentication.', remediation: 'Disable RDP, enable NLA, retire host.', impact: 'Full host compromise.', comp: 'RDP disabled; host firewall allows only OPC/DNP3 peers.' },
  { key: 'spooler', match: m(/Server 201[69]/, 'os'), title: 'Print spooler local privilege escalation', vendor: 'Microsoft', product: 'Windows Server 2016/2019', severity: 'high', cvss: 7.8, vector: V.lpe, affected: 'Builds before 2026-09 cumulative update', fixed: '2026-09 cumulative update', exploit: 'poc_available', desc: 'Local users can escalate to SYSTEM through the print spooler.', remediation: 'Apply the cumulative update; disable the spooler service on servers.', impact: 'Privilege escalation on OT servers.' },
  { key: 'win10', match: m(/Windows 10/, 'os'), title: 'Win32k elevation of privilege (cumulative update missing)', vendor: 'Microsoft', product: 'Windows 10 LTSC', severity: 'high', cvss: 7.0, vector: V.lpe, affected: 'Builds before 2026-08 cumulative update', fixed: '2026-08 cumulative update', exploit: 'none_known', desc: 'Missing cumulative update leaves a kernel privilege-escalation flaw.', remediation: 'Deploy the vendor-qualified cumulative update via WSUS after HMI compatibility testing.', impact: 'Local privilege escalation on HMIs and EWS.' },
  { key: 'pi', match: m(/PI Server/), title: 'Deserialization of untrusted data in PI Web API', vendor: 'AVEVA', product: 'PI Server 2018 SP3', severity: 'high', cvss: 8.8, vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', affected: '2018 SP3 and earlier', fixed: 'PI Server 2023', exploit: 'none_known', adv: 'aveva', desc: 'Authenticated users can trigger unsafe deserialization in PI Web API.', remediation: 'Upgrade to PI Server 2023 or disable PI Web API.', impact: 'Historian compromise, pivot towards L2.' },
  { key: 'aveva_sp', match: m(/System Platform/), title: 'Improper access control in platform galaxy repository', vendor: 'AVEVA', product: 'System Platform 2023 R2', severity: 'high', cvss: 7.3, vector: `${N}/C:L/I:L/A:L`, affected: '2023 R2 before P02', fixed: '2023 R2 P02', exploit: 'none_known', adv: 'aveva', desc: 'The galaxy repository accepts some unauthenticated requests.', remediation: 'Apply Patch 02.', impact: 'Unauthorised SCADA object changes.' },
  { key: 'scadapack', match: m(/SCADAPack/), title: 'DNP3 outstation accepts unauthenticated control requests', vendor: 'Schneider Electric', product: 'SCADAPack 470/570', severity: 'medium', cvss: 6.5, vector: V.adj, affected: 'Configurations without DNP3 SAv5', fixed: null, exploit: 'none_known', conf: 'suspected', desc: 'DNP3 Secure Authentication is not enabled, so control requests are not authenticated.', remediation: 'Enable DNP3 SAv5 with the SCADA master; restrict master address.', impact: 'Unauthorised pump start/stop.', comp: 'Master address filtering enabled at the outstation.' },
  { key: 'rtu560', match: m(/RTU560/), title: 'Stored cross-site scripting in RTU560 web HMI', vendor: 'ABB', product: 'RTU560', severity: 'low', cvss: 3.5, vector: V.xss, affected: '< Release 13.5', fixed: 'Release 13.5', exploit: 'none_known', desc: 'Stored XSS in a diagnostic page of the integrated web HMI.', remediation: 'Upgrade at next distribution window.', impact: 'Low.' },
  { key: 'rosemount', match: m(/1410S/), title: 'Information disclosure via wireless gateway web interface', vendor: 'Emerson', product: 'Rosemount 1410S', severity: 'low', cvss: 4.3, vector: V.info, affected: '< 4.7.90', fixed: '4.7.90', exploit: 'none_known', adv: 'emerson_dv', desc: 'Network configuration exposed to unauthenticated users.', remediation: 'Upgrade gateway firmware.', impact: 'Low.' },
  { key: 'ignition', match: m(/Ignition Gateway/), title: 'Code execution via crafted project import in Ignition gateway', vendor: 'Inductive Automation', product: 'Ignition 8.1', severity: 'high', cvss: 8.8, vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:U/C:H/I:H/A:H', affected: '< 8.1.35', fixed: '8.1.35', exploit: 'poc_available', adv: 'inductive', desc: 'Importing a crafted project archive executes code on the gateway.', remediation: 'Upgrade to 8.1.35; restrict gateway admin role.', impact: 'SCADA gateway compromise.' },
  { key: 'hc900', match: m(/HC900/), title: 'HC900 configuration protocol lacks authentication', vendor: 'Honeywell', product: 'HC900', severity: 'high', cvss: 8.2, vector: `${N}/C:N/I:H/A:L`, affected: 'All versions', fixed: null, exploit: 'none_known', adv: 'honeywell', desc: 'Configuration downloads are accepted without authentication in program mode.', remediation: 'Keep controller in RUN; restrict configuration port to EWS.', impact: 'Steam header control changes.', comp: 'Controller locked in RUN mode; port restricted by NFD-HIR-03 ACL.' },
  { key: 'hikvision', match: m(/Hikvision|DS-2CD/), title: 'Command injection in IP camera web server', vendor: 'Hikvision', product: 'DS-2CD2143G2', severity: 'critical', cvss: 9.8, vector: V.rce, affected: '< V5.7.15', fixed: 'V5.7.15', exploit: 'known_exploited', desc: 'Unauthenticated command injection in the camera web server.', remediation: 'Move camera to the CCTV VLAN and update firmware.', impact: 'Foothold on the L1 control network.' },
  { key: 'rpi', match: m(/Raspberry/), title: 'Default SSH credentials on unregistered device', vendor: 'Raspberry Pi Ltd', product: 'Raspberry Pi OS', severity: 'high', cvss: 8.8, vector: V.adj, affected: 'Default image', fixed: null, exploit: 'known_exploited', conf: 'needs_validation', desc: 'SSH banner and behaviour match a default image with factory credentials.', remediation: 'Remove device or enrol it; change credentials.', impact: 'Unmanaged pivot point on L1.' },
  { key: 'teltonika', match: m(/RUT955/), title: 'Remote management interface exposed on cellular router', vendor: 'Teltonika', product: 'RUT955', severity: 'critical', cvss: 9.0, vector: V.auth, affected: 'RUT9_R_00.07.04', fixed: 'RUT9_R_00.07.07', exploit: 'poc_available', conf: 'suspected', desc: 'The router appears to expose its management interface to the mobile network.', remediation: 'Disconnect; route integrator access via the approved remote access platform.', impact: 'Internet path into distribution control.' },
  { key: 'cognex', match: m(/In-Sight/), title: 'Cleartext FTP credentials on vision system', vendor: 'Cognex', product: 'In-Sight 3800', severity: 'medium', cvss: 5.9, vector: 'CVSS:3.1/AV:A/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N', affected: 'All versions', fixed: null, exploit: 'none_known', desc: 'Job files are transferred over FTP with cleartext credentials.', remediation: 'Use the In-Sight Explorer secure transfer option.', impact: 'Inspection job tampering.' },
  { key: 'ifm', match: m(/AL1350/), title: 'Unauthenticated JSON API allows IO-Link parameter changes', vendor: 'ifm electronic', product: 'AL1350', severity: 'medium', cvss: 6.5, vector: `${N}/C:N/I:L/A:L`, affected: '< v2.6', fixed: 'v2.6.0', exploit: 'none_known', desc: 'The IoT core JSON API accepts writes without authentication by default.', remediation: 'Enable API authentication; upgrade.', impact: 'Sensor parameter changes on conveyors.' },
  { key: 'pi_fp', match: (a) => a.name === 'NFD-HIST-01', title: 'Java logging library remote code execution (scanner import)', vendor: 'AVEVA', product: 'PI Server 2018 SP3', severity: 'critical', cvss: 10.0, vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', affected: 'n/a', fixed: null, exploit: 'known_exploited', conf: 'needs_validation', desc: 'Imported scanner result flagged a vulnerable Java logging library on the historian.', remediation: 'Validate the component inventory.', impact: 'n/a — product does not ship the library.' },
];

const SEV = { critical: 1, high: 0.75, medium: 0.5, low: 0.25, info: 0 } as Record<string, number>;
const CRIT = { critical: 1, high: 0.75, medium: 0.5, low: 0.25, unknown: 0.5 } as Record<string, number>;
const EXPO = { internet: 1, enterprise: 0.75, ot_only: 0.5, isolated: 0.2, unknown: 0.6 } as Record<string, number>;
const EXPL = { known_exploited: 1, poc_available: 0.7, none_known: 0.3, unknown: 0.5 } as Record<string, number>;
const CONF = { confirmed: 1, suspected: 0.6, needs_validation: 0.4 } as Record<string, number>;

/** Explicit lifecycle states for selected findings (template:site). Everything else follows a rotation. */
const STATUS: Record<string, string> = {
  'forti:ASH': 'remediated', 'hirsch:ASH': 'remediated', 's7_1200:ASH': 'remediated', 'spooler:PKS': 'remediated', 'win10:PKS': 'remediated', 'edr:PKS': 'remediated',
  'w2008:NFD': 'risk_accepted', 'tricon:NFD': 'risk_accepted', 'w2008:ASH': 'mitigated', 'scadapack:ASH': 'mitigated', 'oncell:ASH': 'mitigated', 'hc900:NFD': 'mitigated',
  'win7:NFD': 'in_remediation', 'win7:ASH': 'triaged', 'forti:NFD': 'in_remediation', 'forti:PKS': 'triaged', 'pi_fp:NFD': 'false_positive',
  's7_300:ASH': 'triaged', 'pv7:NFD': 'in_remediation', 'ml1400:NFD': 'triaged', 'm340:NFD': 'in_remediation', 'nport:NFD': 'in_remediation',
  'cl5580:ASH': 'in_remediation', 'ie3400:NFD': 'in_remediation', 'm580:NFD': 'triaged', 's7_sess:NFD': 'in_remediation', 'teltonika:ASH': 'open', 'hikvision:PKS': 'open',
};

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const assets: DemoAsset[] = (ctx.bag.assets as DemoAsset[]).filter((a) => a.lifecycle !== 'retired');

  // ---- advisories -------------------------------------------------------------------------------
  const adv: Record<string, { id: string; published: string; cves: string[] }> = {};
  let advN = 0;
  for (const [key, a] of Object.entries(ADVISORIES)) {
    advN++;
    const pubDays = r.int(15, 260);
    const published = ctx.daysAgo(pubDays, 10);
    const julian = 293 - pubDays;
    const advisoryId = `DEMO-ICSA-26-${String(Math.max(1, julian)).padStart(3, '0')}-${String((advN % 4) + 1).padStart(2, '0')}`;
    const id = await ins(ctx.db, 'vendor_advisories', {
      org_id: ctx.orgId, ref: await ctx.ref('ADV'), advisory_id: advisoryId, vendor: a.vendor, title: a.title, summary: a.summary, severity: a.severity,
      products: a.products, cves: [], url: null, source: 'Synthetic advisory feed (demo)', published_at: published, matched_asset_count: 0,
      review_status: pubDays < 25 ? 'new' : pubDays < 60 ? 'reviewed' : 'actioned', created_at: addHours(published, 6),
    });
    adv[key] = { id, published, cves: [] };
  }

  // ---- findings ---------------------------------------------------------------------------------
  const vulns: any[] = [];
  let cveN = 100;
  let rot = 0;
  const ROT = ['open', 'triaged', 'open', 'in_remediation', 'triaged', 'open', 'in_remediation', 'mitigated'];
  for (const t of TPL) {
    cveN++;
    const cve = `SYN-2026-${String(cveN).padStart(4, '0')}`;
    const matched = assets.filter(t.match);
    if (!matched.length) continue;
    if (t.adv) adv[t.adv].cves.push(cve);
    for (const site of ['NFD', 'ASH', 'PKS']) {
      const affected = matched.filter((a) => a.siteCode === site);
      if (!affected.length) continue;
      const key = `${t.key}:${site}`;
      const status = STATUS[key] ?? ROT[rot++ % ROT.length];
      const advRec = t.adv ? adv[t.adv] : null;
      const firstDetected = advRec ? addDays(advRec.published, r.int(1, 12)) : ctx.daysAgo(r.int(20, 320), 12);
      const fd = new Date(firstDetected) > ctx.now ? ctx.daysAgo(2) : firstDetected;
      const due = addDays(fd, SLA_DAYS[t.severity]);
      const maxCrit = affected.reduce((m, a) => Math.max(m, CRIT[a.criticality] ?? 0.5), 0);
      const zones = affected.map((a) => a.zoneKey.split(':')[1]);
      const exposure = t.key === 'teltonika' ? 'internet' : t.key === 'forti' ? (site === 'PKS' ? 'internet' : 'enterprise')
        : zones.includes('L3.5 DMZ') || zones.includes('L3') ? 'enterprise' : zones.every((z) => z === 'SIS') ? 'isolated' : 'ot_only';
      const conf = t.conf ?? (status === 'false_positive' ? 'needs_validation' : r.chance(0.8) ? 'confirmed' : 'suspected');
      const comp = t.comp ?? (status === 'mitigated' ? 'Access restricted by zone firewall allow-list; monitoring rule in place.' : null);
      const raw = 35 * SEV[t.severity] + 25 * maxCrit + 15 * EXPO[exposure] + 15 * EXPL[t.exploit] + 10 * CONF[conf] - (comp ? 8 : 0);
      const score = Math.max(0, Math.min(100, Math.round(raw)));
      const priority = score >= 80 ? 'p1' : score >= 60 ? 'p2' : score >= 40 ? 'p3' : 'p4';
      const factors = {
        severity: t.severity, criticality: Object.keys(CRIT).find((k) => CRIT[k] === maxCrit) ?? 'medium', exposure, exploit: t.exploit, confidence: conf,
        compensatingControls: !!comp,
        explanation: `${t.severity[0].toUpperCase() + t.severity.slice(1)} severity (CVSS ${t.cvss}) on ${affected.length} asset(s) up to ${Object.keys(CRIT).find((k) => CRIT[k] === maxCrit)} criticality, ${exposure.replace('_', ' ')} exposure, exploit ${t.exploit.replace('_', ' ')}${comp ? '; compensating controls reduce the score' : ''}. Score ${score} → ${priority.toUpperCase()}.`,
      };
      const remediated = status === 'remediated';
      const retestFailed = key === 'nport:NFD';
      const ownerKey = site === 'ASH' ? 'engineer2' : site === 'PKS' ? (r.chance(0.5) ? 'admin' : 'vuln') : (affected[0].categoryKey === 'support_server' || affected[0].categoryKey === 'network' ? 'vuln' : 'engineer');
      const lastVerified = remediated ? ctx.daysAgo(r.int(2, 25), 8) : ctx.daysAgo(r.int(0, 10), 12);
      const discovery = t.key === 'pi_fp' ? 'Import — third-party scanner report (ASJ)' : affected[0].categoryKey === 'support_server' || /Windows/.test(affected[0].os ?? '')
        ? r.pick(['Authenticated assessment (WSUS / agentless)', 'Import — third-party scanner report (ASJ)']) : r.pick(['Passive firmware fingerprint', 'Vendor advisory match', 'Connector — vendor asset management (demo)']);
      const ref = await ctx.ref('VUL');
      const id = await ins(ctx.db, 'vulnerabilities', {
        org_id: ctx.orgId, ref, cve, title: t.title, description: t.desc, severity: t.severity, cvss_score: t.cvss, cvss_vector: t.vector,
        scoring_source: 'CVSS v3.1 (synthetic)', advisory_id: advRec?.id ?? null, vendor: t.vendor, product: t.product, affected_versions: t.affected,
        fixed_versions: t.fixed, discovery_source: discovery, confidence: conf, exploit_status: t.exploit,
        exploit_source: t.exploit === 'known_exploited' ? 'Synthetic known-exploited catalogue (demo)' : t.exploit === 'poc_available' ? 'Public proof-of-concept reported (synthetic)' : null,
        network_exposure: exposure, priority_score: score, priority, priority_factors: J(factors), operational_impact: t.impact, remediation: t.remediation,
        compensating_controls: comp, patch_available: !!t.fixed, site_id: ctx.sites[site].id, owner_id: ctx.users[ownerKey], due_date: day(due), status,
        reference_urls: [], first_detected: fd, last_verified: lastVerified,
        retest_status: remediated ? 'passed' : retestFailed ? 'failed' : status === 'in_remediation' && r.chance(0.4) ? 'pending' : 'not_required',
        retest_evidence: remediated ? `Retest ${day(lastVerified)}: ${t.fixed ? `firmware/software now reports ${t.fixed}` : 'service disabled'}; passive fingerprint and authenticated check no longer match. Evidence EVD attached by ${site === 'ASH' ? 'Elena Kowalski' : 'Chris Delaney'}.`
          : retestFailed ? 'Retest 2026-10-02: UTL-SER-02 still accepts factory credentials on Telnet; firmware v3.9 not upgraded.' : null,
        created_at: fd, updated_at: lastVerified > fd ? lastVerified : fd,
      });
      if (remediated && t.fixed) {
        for (const a of affected.filter((x) => !x.os)) {
          await ctx.db.query(`UPDATE assets SET firmware = $2 WHERE id = $1`, [a.id, t.fixed]);
          (a as any).previousFirmware = a.firmware;
          a.firmware = t.fixed;
        }
      }
      vulns.push({ id, ref, key, tpl: t.key, cve, site, status, severity: t.severity, title: t.title, affected, fd, due, priority, score, ownerKey, exploit: t.exploit, fixed: t.fixed });
    }
  }
  // affected assets
  const va: Record<string, unknown>[] = [];
  for (const v of vulns) for (const a of v.affected as DemoAsset[]) {
    const st = v.status === 'remediated' ? 'remediated' : v.status === 'mitigated' ? 'mitigated' : v.status === 'false_positive' ? 'not_affected' : 'affected';
    va.push({ org_id: ctx.orgId, vulnerability_id: v.id, asset_id: a.id, status: st,
      evidence: v.tpl === 'pi_fp' ? 'Scanner import listed a Java logging JAR; vendor bill of materials shows the component is not present.'
        : `${(a as any).previousFirmware ?? a.firmware ?? a.os ?? 'version'} identified by ${a.os ? 'authenticated software inventory' : 'passive protocol fingerprint'} on ${a.ip}; within affected range (${v.title.slice(0, 40)}…).`,
      detected_version: (a as any).previousFirmware ?? (a.os && !a.firmware?.startsWith('V') ? a.os : a.firmware), first_detected: v.fd });
  }
  await insMany(ctx.db, 'vulnerability_assets', va, false);
  for (const [, a] of Object.entries(adv)) {
    await ctx.db.query(`UPDATE vendor_advisories SET cves = $2::text[], matched_asset_count = (SELECT count(DISTINCT va.asset_id) FROM vulnerabilities v JOIN vulnerability_assets va ON va.vulnerability_id = v.id WHERE v.advisory_id = $1) WHERE id = $1`, [a.id, a.cves]);
  }
  ctx.bag.advisories = Object.fromEntries(Object.entries(adv).map(([k, v]) => [k, v.id]));
  ctx.bag.vulns = vulns.map((v) => ({ id: v.id, ref: v.ref, key: v.key, tpl: v.tpl, cve: v.cve, site: v.site, status: v.status, severity: v.severity, title: v.title,
    assetIds: (v.affected as DemoAsset[]).map((a) => a.id), due: v.due, priority: v.priority, owner: v.ownerKey, fixed: v.fixed }));
  const vk = (key: string) => vulns.find((v) => v.key === key)!;

  // ---- exceptions -------------------------------------------------------------------------------
  const EXC: { key: string; status: string; owner: string; approver: string; reason: string; controls: string; createdDays: number; expires: number; approvalStatus: 'approved' | 'pending' | 'rejected'; comment?: string }[] = [
    { key: 'tricon:NFD', status: 'approved', owner: 'engineer', approver: 'approver2', createdDays: 120, expires: 240, approvalStatus: 'approved',
      reason: 'No vendor fix exists; protocol behaviour is by design. Replacement of the SIS is not proportionate before the 2028 turnaround.',
      controls: 'Keyswitch held in RUN by process safety; NFD-SISFW-01 allows UDP/1502 only from NFD-EWS-02 under permit; detection rule alerts on any TriStation session.', comment: 'Accepted with quarterly review of keyswitch logs.' },
    { key: 'w2008:NFD', status: 'approved', owner: 'engineer', approver: 'approver', createdDays: 75, expires: 100, approvalStatus: 'approved',
      reason: 'Legacy OPC DA tunnelling server cannot be retired until the 800xA OPC UA migration completes at the turnaround.',
      controls: 'RDP disabled; host firewall restricts to OPC peers; no internet path; monitored by NFD-COL-02.', comment: 'Approved until turnaround + 30 days.' },
    { key: 's7_300:ASH', status: 'pending', owner: 'engineer2', approver: 'approver', createdDays: 3, expires: 180, approvalStatus: 'pending',
      reason: 'S7-300 replacement is budgeted for FY27; no firmware fix is available.', controls: 'TCP/102 restricted to ASH-SCADA-01/02 and ASH-EWS-01; local hard-wired pump fallback.' },
    { key: 'pv7:NFD', status: 'rejected', owner: 'engineer', approver: 'admin', createdDays: 40, expires: 365, approvalStatus: 'rejected',
      reason: 'Line 2 HMIs are due for replacement next year; request to defer the update.', controls: 'HMI VLAN isolation.',
      comment: 'Rejected — a vendor fix exists and the exploit is public. Schedule the update in the November window.' },
    { key: 'ml1400:NFD', status: 'expired', owner: 'engineer', approver: 'approver', createdDays: 220, expires: -12, approvalStatus: 'approved',
      reason: 'Controllers scheduled for replacement; web server disable requires a program change.', controls: 'Switch ACL restricts HTTP to the EWS.', comment: 'Approved for six months.' },
    { key: 'm340:NFD', status: 'revoked', owner: 'engineer', approver: 'approver', createdDays: 90, expires: 90, approvalStatus: 'approved',
      reason: 'FTP needed for application transfer by the integrator.', controls: 'FTP allowed only from NFD-EWS-03.', comment: 'Approved; revoked later after unexpected FTP transfer was observed.' },
  ];
  for (const e of EXC) {
    const v = vk(e.key);
    const created = ctx.daysAgo(e.createdDays, 6);
    const excId = await ins(ctx.db, 'vuln_exceptions', {
      org_id: ctx.orgId, ref: await ctx.ref('EXC'), vulnerability_id: v.id, reason: e.reason, compensating_controls: e.controls, owner_id: ctx.users[e.owner],
      approver_id: e.approvalStatus === 'pending' ? null : ctx.users[e.approver], status: e.status, expires_at: day(addDays(created, e.expires > 0 ? e.expires + e.createdDays : e.createdDays + e.expires)),
      review_frequency_days: 90, next_review: e.status === 'approved' ? day(ctx.daysAhead(r.int(10, 80))) : null, created_at: created,
    });
    const apId = await makeApproval(ctx, {
      subjectType: 'vuln_exception', subjectId: excId, subjectRef: v.ref, title: `Exception for ${v.ref}: ${v.title}`, summary: e.reason, siteId: ctx.sites[v.site].id,
      payload: { vulnerabilityId: v.id, reason: e.reason, compensatingControls: e.controls, expires: e.expires }, requestedBy: e.owner, createdAt: created,
      status: e.approvalStatus, decisions: e.approvalStatus === 'pending' ? [] : [{ by: e.approver, comment: e.comment, reject: e.approvalStatus === 'rejected', hoursAfter: 30 }],
    });
    await ctx.db.query(`UPDATE vuln_exceptions SET approval_id = $2, updated_at = $3 WHERE id = $1`, [excId, apId, e.status === 'revoked' ? ctx.daysAgo(9) : addHours(created, 30)]);
  }

  // ---- assessment policies & jobs -----------------------------------------------------------------
  const pol = {
    passive: await ins(ctx.db, 'assessment_policies', { org_id: ctx.orgId, ref: await ctx.ref('APL'), name: 'Passive, connector and import only (default)',
      description: 'Default for all controller zones: no packets are sent to field devices.', allowed_methods: ['passive', 'connector', 'import'],
      permitted_targets: 'All zones', excluded_categories: [], exclude_safety_systems: true, schedule: 'Continuous / weekly connector sync', approval_rule: 'none',
      requires_maintenance_window: false, status: 'active', created_at: ctx.daysAgo(400) }),
    active: await ins(ctx.db, 'assessment_policies', { org_id: ctx.orgId, ref: await ctx.ref('APL'), name: 'Active assessment — supervisory & site operations only',
      description: 'Credentialed or active checks on Windows/Linux hosts in L2/L3/DMZ, never on controllers or SIS, only inside an approved maintenance window.',
      allowed_methods: ['active', 'connector'], permitted_targets: 'L2, L3 and L3.5 DMZ servers and workstations', excluded_categories: ['plc', 'rtu', 'dcs_controller', 'sis', 'iiot'],
      exclude_safety_systems: true, schedule: 'Quarterly, per site', approval_rule: 'dual', requires_maintenance_window: true, status: 'active', created_at: ctx.daysAgo(380) }),
    imp: await ins(ctx.db, 'assessment_policies', { org_id: ctx.orgId, ref: await ctx.ref('APL'), name: 'Offline import of third-party results',
      description: 'Results from integrators, vendors or penetration testers imported as files and validated before findings are created.',
      allowed_methods: ['import'], permitted_targets: 'Any (results only)', excluded_categories: [], exclude_safety_systems: false, schedule: 'Ad hoc',
      approval_rule: 'single', requires_maintenance_window: false, status: 'active', created_at: ctx.daysAgo(300) }),
  };
  const W = ctx.bag.windows;
  const JOBS = [
    { name: 'Vendor asset-management sync — Northfield', method: 'connector', policy: pol.passive, site: 'NFD', status: 'completed', days: 6, scope: 'All Siemens, Rockwell and Schneider controllers', result: { assetsUpdated: 64, findingsNew: 7, findingsClosed: 3, durationMinutes: 4 } },
    { name: 'Vendor asset-management sync — Ashby', method: 'connector', policy: pol.passive, site: 'ASH', status: 'completed', days: 6, scope: 'All controllers and RTUs', result: { assetsUpdated: 39, findingsNew: 4, findingsClosed: 2, durationMinutes: 3 } },
    { name: 'Import: integrator vulnerability report — Ashby distribution', method: 'import', policy: pol.imp, site: 'ASH', status: 'completed', days: 31, scope: 'Distribution pumping RTUs and PLCs', result: { rows: 42, findingsNew: 6, duplicates: 11, rejected: 2 } },
    { name: 'Import: penetration test results — Port Kessel', method: 'import', policy: pol.imp, site: 'PKS', status: 'failed', days: 15, scope: 'Packaging hall L2/L3', result: { error: 'Unrecognised column "Host Name" — mapping required', rows: 0 } },
    { name: 'Credentialed check: Northfield L3 Windows servers', method: 'active', policy: pol.active, site: 'NFD', status: 'completed', window: 'nfd_utl', scope: 'NFD-DC-01/02, NFD-WSUS-01, NFD-BKP-01, NFD-HIST-01', exclusions: 'Controllers, SIS, HMIs', result: { hostsScanned: 5, findingsNew: 6, durationMinutes: 48 }, approval: 'approved' },
    { name: 'Credentialed check: Ashby SCADA servers', method: 'active', policy: pol.active, site: 'ASH', status: 'approved', window: 'ash_dst_nov', scope: 'ASH-SCADA-01/02, ASH-HIST-01', exclusions: 'All L1 devices', result: {}, approval: 'approved' },
    { name: 'Active check: Reactor Hall operator stations', method: 'active', policy: pol.active, site: 'NFD', status: 'awaiting_approval', window: 'nfd_nov', scope: 'RX-HMI-01..04 (Windows hosts only)', exclusions: 'Controllers, SIS zone, ABB 800xA servers', result: {}, approval: 'pending' },
    { name: 'Active discovery sweep: Port Kessel L2', method: 'active', policy: pol.active, site: 'PKS', status: 'draft', window: 'pks_nov', scope: '10.30.30.0/24', exclusions: 'Ignition gateway', result: {} },
  ];
  for (const j of JOBS) {
    const win = (j as any).window ? W[(j as any).window] : null;
    const created = j.status === 'awaiting_approval' ? ctx.daysAgo(1, 6)
      : win ? (addDays(win.starts, -7) < ctx.daysAgo(1) ? addDays(win.starts, -7) : ctx.daysAgo(2, 6)) : ctx.daysAgo((j.days ?? 3) + 1, 6);
    const started = j.status === 'completed' || j.status === 'failed' ? (win ? addHours(win.starts, 1) : ctx.daysAgo(j.days!, 4)) : null;
    const finished = started ? addHours(started, j.status === 'failed' ? 0.1 : 1) : null;
    const jobId = await ins(ctx.db, 'assessment_jobs', {
      org_id: ctx.orgId, ref: await ctx.ref('ASJ'), name: j.name, method: j.method, policy_id: j.policy, site_id: ctx.sites[j.site].id, target_scope: j.scope,
      exclusions: (j as any).exclusions ?? null, window_id: win?.id ?? null, status: j.status, requested_by: ctx.users[j.site === 'ASH' ? 'engineer2' : 'vuln'],
      result_summary: J(j.result), started_at: started, finished_at: finished, created_at: created, updated_at: finished ?? created,
    });
    if ((j as any).approval) {
      const decisions = (j as any).approval === 'pending' ? [{ by: 'admin', comment: 'Scope limited to Windows hosts — OK from security.' }]
        : [{ by: 'admin', comment: 'Credentialed checks only, rate-limited.' }, { by: 'approver', comment: 'Plant operations agree; run inside the window.' }];
      const requester = j.site === 'ASH' ? 'engineer2' : 'vuln';
      const apId = await makeApproval(ctx, { subjectType: 'assessment_job', subjectId: jobId, title: `Active assessment: ${j.name}`, summary: `${j.scope}. Exclusions: ${(j as any).exclusions}`,
        siteId: ctx.sites[j.site].id, payload: { name: j.name, method: j.method, scope: j.scope, exclusions: (j as any).exclusions, windowId: win?.id },
        requestedBy: requester, createdAt: created, status: (j as any).approval, decisions });
      await ctx.db.query(`UPDATE assessment_jobs SET approval_id = $2 WHERE id = $1`, [jobId, apId]);
    }
  }
}
