import type { DemoCtx } from '../demo.js';
import { J, addDays, addHours, day, ins, insMany, pad, type DemoAsset } from './00_helpers.js';

type OneOrMany<T> = T | T[];
interface Spec {
  loc: string;                       // site / plant / area code where the asset sits
  zone: OneOrMany<'L0' | 'L1' | 'L2' | 'L3' | 'L3.5 DMZ' | 'SIS'>;
  cat: string | null;
  vendor: string | null;
  model: string | null;
  n: number;
  code: string;
  start?: number;
  roles: OneOrMany<string>;
  crit: OneOrMany<string>;
  fw?: OneOrMany<string>;
  os?: string;
  proto: string[];
  safety?: OneOrMany<boolean>;
  life?: 'eos' | 'eol' | 'retired' | 'commissioning';
  mgmt?: OneOrMany<'managed' | 'unmanaged' | 'unidentified'>;
  tags?: string[];
  owner?: string;
  oui: string;
  sn: string;
}

const at = <T>(v: OneOrMany<T> | undefined, i: number): T | undefined => (Array.isArray(v) ? v[i % v.length] : v);

const WIN19 = 'Windows Server 2019 Standard';
const SRV = ['RDP', 'SMB', 'HTTPS'];

const SPECS: Spec[] = [
  // ---------------- Northfield Chemical Works — Synthesis plant / Reactor Hall ----------------
  { loc: 'NFD-SYN-RX', zone: 'L1', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC S7-1500 CPU 1516-3 PN/DP', n: 6, code: 'RX-PLC', oui: '00:1b:1b', sn: 'SVPK',
    roles: ['Reactor R-101 feed & temperature control', 'Reactor R-102 feed & temperature control', 'Solvent recovery column control', 'Batch charging & weigh scales', 'Cooling water loop control', 'Scrubber & vent gas control'],
    crit: ['critical', 'critical', 'high', 'high', 'high', 'medium'], fw: ['V2.9.4', 'V2.9.4', 'V3.0.3', 'V2.8.3', 'V2.9.4', 'V2.8.3'],
    proto: ['S7comm', 'S7comm-plus', 'PROFINET', 'OPC UA'], safety: [true, true, false, false, false, false], tags: ['production'] },
  { loc: 'NFD-SYN-RX', zone: 'L0', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC ET 200SP CPU 1512SP-1 PN', n: 4, code: 'RX-RIO', oui: '00:1b:1b', sn: 'SVPJ',
    roles: ['Remote I/O — R-101 skid', 'Remote I/O — R-102 skid', 'Remote I/O — solvent tank farm', 'Remote I/O — scrubber'], crit: 'medium', fw: ['V2.9.7', 'V2.8.3'], proto: ['PROFINET', 'S7comm'] },
  { loc: 'NFD-SYN-RX', zone: 'L1', cat: 'dcs_controller', vendor: 'ABB', model: 'AC 800M PM866A', n: 3, code: 'RX-DCS', oui: '00:0e:8c', sn: '3BSE',
    roles: ['DCS controller — reaction train A', 'DCS controller — reaction train B', 'DCS controller — distillation'], crit: 'critical', fw: ['6.1.1-2', '6.1.1-2', '6.0.3-1'],
    proto: ['MMS', 'Modbus/TCP'], tags: ['production', 'vendor-managed', 'crown-jewel'] },
  { loc: 'NFD-SYN-RX', zone: 'SIS', cat: 'sis', vendor: 'Schneider Electric', model: 'Triconex Tricon CX', n: 2, code: 'RX-SIS', oui: '00:80:f4', sn: 'TCX',
    roles: ['Emergency shutdown (ESD) — reactor R-101', 'Emergency shutdown (ESD) — reactor R-102'], crit: 'critical', fw: 'v11.6.1',
    proto: ['TriStation', 'Modbus/TCP'], safety: true, owner: 'approver2', tags: ['safety', 'crown-jewel', 'vendor-managed'] },
  { loc: 'NFD-SYN-RX', zone: 'SIS', cat: 'sis', vendor: 'Yokogawa', model: 'ProSafe-RS SSC60D', n: 1, start: 3, code: 'RX-SIS', oui: '00:00:64', sn: 'YKS',
    roles: 'High-integrity pressure protection (HIPPS) — feed header', crit: 'critical', fw: 'R4.07.00', proto: ['Vnet/IP'], safety: true, owner: 'approver2', tags: ['safety', 'crown-jewel'] },
  { loc: 'NFD-SYN-RX', zone: 'L2', cat: 'hmi', vendor: 'Siemens', model: 'SIMATIC IPC677E (WinCC V7.5)', n: 4, code: 'RX-HMI', oui: '00:1b:1b', sn: 'SVPH',
    roles: ['Reactor operator station 1', 'Reactor operator station 2', 'Solvent recovery operator station', 'Shift supervisor overview'], crit: 'high',
    fw: ['WinCC V7.5 SP2 Upd 9', 'WinCC V7.5 SP2 Upd 9', 'WinCC V7.5 SP2 Upd 6', 'WinCC V7.5 SP2 Upd 9'], os: 'Windows 10 IoT Enterprise LTSC 2019', proto: ['S7comm', 'OPC UA', 'RDP', 'SMB'] },
  { loc: 'NFD-SYN-RX', zone: 'L0', cat: 'iiot', vendor: 'Endress+Hauser', model: 'Fieldgate SFG500', n: 3, code: 'RX-GW', oui: '00:07:05', sn: 'EH5',
    roles: ['Instrument asset-health gateway', 'Instrument asset-health gateway', 'Tank level gateway'], crit: 'low', fw: '01.04.00', proto: ['PROFIBUS', 'HTTPS'] },
  { loc: 'NFD-SYN-RX', zone: 'L0', cat: 'iiot', vendor: 'Emerson', model: 'Rosemount 1410S Wireless Gateway', n: 2, code: 'RX-WGW', oui: '00:0b:c5', sn: 'RMT',
    roles: ['WirelessHART gateway — vibration monitoring', 'WirelessHART gateway — temperature points'], crit: 'low', fw: '4.7.84', proto: ['WirelessHART', 'Modbus/TCP', 'HTTPS'],
    mgmt: ['managed', 'unmanaged'] },

  // ---------------- Synthesis plant — Packaging Line 2 ----------------
  { loc: 'NFD-SYN-PK', zone: 'L1', cat: 'plc', vendor: 'Rockwell Automation', model: 'CompactLogix 5380 (5069-L330ER)', n: 5, code: 'PK2-PLC', oui: '00:00:bc', sn: 'RA53',
    roles: ['Filler control', 'Capper control', 'Labeller control', 'Case packer control', 'Palletiser control'], crit: ['high', 'high', 'medium', 'medium', 'medium'],
    fw: ['33.015', '33.015', '32.013', '34.014', '33.015'], proto: ['EtherNet/IP', 'CIP'], tags: ['production'] },
  { loc: 'NFD-SYN-PK', zone: 'L2', cat: 'hmi', vendor: 'Rockwell Automation', model: 'PanelView Plus 7 (2711P-T15C22D9P)', n: 3, code: 'PK2-HMI', oui: '00:00:bc', sn: 'RA27',
    roles: ['Filler HMI', 'Case packer HMI', 'Line overview HMI'], crit: 'medium', fw: ['FactoryTalk View ME 12.00', 'FactoryTalk View ME 11.00'], proto: ['EtherNet/IP', 'HTTP'] },
  { loc: 'NFD-SYN-PK', zone: 'L1', cat: 'network', vendor: 'Rockwell Automation', model: 'Stratix 5700 (1783-BMS10CGL)', n: 2, code: 'PK2-SW', oui: '00:00:bc', sn: 'RA17',
    roles: ['Line 2 cell/area switch', 'Line 2 cell/area switch (redundant)'], crit: 'high', fw: 'IOS 15.2(8)E2', proto: ['SNMP', 'SSH', 'EtherNet/IP'] },
  { loc: 'NFD-SYN-PK', zone: 'L1', cat: 'iiot', vendor: 'Cognex', model: 'In-Sight 3800 vision system', n: 2, code: 'PK2-VIS', oui: '00:d0:24', sn: 'CGX',
    roles: ['Label inspection camera', 'Cap inspection camera'], crit: 'low', fw: ['6.3.0', '6.1.2'], proto: ['EtherNet/IP', 'FTP'], mgmt: ['managed', 'unmanaged'] },

  // ---------------- Utilities plant — Boiler House ----------------
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: 'plc', vendor: 'Schneider Electric', model: 'Modicon M580 BMEP582040', n: 3, code: 'BH-PLC', oui: '00:80:f4', sn: 'SEM58',
    roles: ['Boiler B-1 combustion control', 'Boiler B-2 combustion control', 'Feedwater & deaerator control'], crit: ['critical', 'high', 'high'], fw: ['SV 4.10', 'SV 4.20', 'SV 4.10'],
    proto: ['Modbus/TCP', 'EtherNet/IP'], safety: [true, false, false], tags: ['production'] },
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: 'plc', vendor: 'Schneider Electric', model: 'Modicon M340 BMXP342020', n: 2, start: 4, code: 'BH-PLC', oui: '00:80:f4', sn: 'SEM34',
    roles: ['Condensate return control', 'Fuel oil transfer control'], crit: 'medium', fw: 'SV 3.30', proto: ['Modbus/TCP', 'FTP'], life: 'eos', tags: ['legacy'] },
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: 'plc', vendor: 'Honeywell', model: 'HC900 C70 controller', n: 1, start: 6, code: 'BH-PLC', oui: '00:40:84', sn: 'HC9',
    roles: 'Steam header pressure control', crit: 'high', fw: 'R7.400', proto: ['Modbus/TCP'] },
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: 'plc', vendor: 'Schneider Electric', model: 'Modicon Quantum 140CPU65160', n: 1, start: 9, code: 'BH-PLC', oui: '00:80:f4', sn: 'SEQ',
    roles: 'Former boiler B-0 control (decommissioned)', crit: 'low', fw: 'OS 3.20', proto: ['Modbus/TCP'], life: 'retired', tags: ['legacy'] },
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: 'dcs_controller', vendor: 'Emerson', model: 'DeltaV PK Controller', n: 2, code: 'BH-DCS', oui: '00:0b:c5', sn: 'DVPK',
    roles: ['Utilities DCS — steam & condensate', 'Utilities DCS — cooling towers'], crit: 'critical', fw: '14.3.1', proto: ['DeltaV ACN', 'Modbus/TCP'], tags: ['production', 'vendor-managed'] },
  { loc: 'NFD-UTL-BH', zone: 'SIS', cat: 'sis', vendor: 'Siemens', model: 'SIMATIC S7-1500F CPU 1516F-3 PN/DP', n: 1, code: 'BH-BMS', oui: '00:1b:1b', sn: 'SVPF',
    roles: 'Burner management system — boilers B-1/B-2', crit: 'critical', fw: 'V2.9.4', proto: ['S7comm-plus', 'PROFIsafe'], safety: true, owner: 'approver2', tags: ['safety', 'crown-jewel'] },
  { loc: 'NFD-UTL-BH', zone: 'L2', cat: 'hmi', vendor: 'Schneider Electric', model: 'Harmony GTU (Vijeo Designer)', n: 2, code: 'BH-HMI', oui: '00:80:f4', sn: 'SEGT',
    roles: ['Boiler house operator panel', 'Feedwater operator panel'], crit: 'high', fw: 'Vijeo Designer 6.2 SP12', proto: ['Modbus/TCP', 'HTTP'] },

  // ---------------- Utilities plant (general) ----------------
  { loc: 'NFD-UTL', zone: 'L1', cat: 'plc', vendor: 'Rockwell Automation', model: 'MicroLogix 1400 (1766-L32BXB)', n: 2, code: 'UTL-PLC', oui: '00:00:bc', sn: 'RA14',
    roles: ['Instrument air compressor control', 'Nitrogen generator control'], crit: 'medium', fw: 'Series B FRN 21.007', proto: ['EtherNet/IP', 'Modbus/TCP', 'HTTP'], life: 'eol', tags: ['legacy'] },
  { loc: 'NFD-UTL', zone: 'L1', cat: 'network', vendor: 'Moxa', model: 'NPort 5650-8-DT', n: 3, code: 'UTL-SER', oui: '00:90:e8', sn: 'MXN',
    roles: ['Serial device server — analysers', 'Serial device server — flow computers', 'Serial device server — tank gauging'], crit: 'medium', fw: ['v3.11', 'v3.9', 'v3.11'], proto: ['Modbus/TCP', 'Telnet', 'HTTP'] },

  // ---------------- Synthesis plant supervisory ----------------
  { loc: 'NFD-SYN', zone: 'L2', cat: 'scada_server', vendor: 'ABB', model: '800xA Aspect & Connectivity Server', n: 2, code: 'SYN-SCADA', oui: 'f4:8e:38', sn: 'DLR7',
    roles: ['800xA aspect server (primary)', '800xA connectivity server (redundant)'], crit: 'critical', fw: '800xA 6.1.1 RU3', os: WIN19, proto: ['OPC UA', 'MMS', ...SRV], tags: ['crown-jewel', 'vendor-managed'] },

  // ---------------- Northfield site services ----------------
  { loc: 'NFD', zone: 'L2', cat: 'ews', vendor: 'Dell Technologies', model: 'Precision 7680', n: 3, code: 'NFD-EWS', oui: 'b0:7b:25', sn: 'DLP7',
    roles: ['Engineering workstation — Siemens & Rockwell', 'Engineering workstation — ABB & Triconex', 'Engineering workstation — Schneider & DeltaV'], crit: 'high',
    fw: ['TIA Portal V18 / Studio 5000 V34', 'Control Builder M 6.1 / TriStation 1131 4.16', 'Control Expert 15.3 / DeltaV 14.3'], os: 'Windows 10 Enterprise LTSC 2021',
    proto: ['S7comm', 'EtherNet/IP', 'Modbus/TCP', 'RDP', 'SMB'] },
  { loc: 'NFD', zone: 'L2', cat: 'ews', vendor: 'Dell Technologies', model: 'OptiPlex 7010', n: 1, start: 4, code: 'NFD-EWS', oui: 'b0:7b:25', sn: 'DLO7',
    roles: 'Legacy engineering workstation — Step 7 V5.6', crit: 'high', fw: 'Step 7 V5.6 / RSLogix 500', os: 'Windows 7 Professional SP1', proto: ['S7comm', 'RDP', 'SMB'], life: 'eol', tags: ['legacy'] },
  { loc: 'NFD', zone: 'L3', cat: 'historian', vendor: 'AVEVA', model: 'PI Server 2018 SP3', n: 1, code: 'NFD-HIST', oui: 'f4:8e:38', sn: 'DLR6',
    roles: 'Site process historian', crit: 'high', fw: 'PI Data Archive 3.4.430', os: WIN19, proto: ['OPC UA', 'PI-API', ...SRV] },
  { loc: 'NFD', zone: 'L3.5 DMZ', cat: 'historian', vendor: 'AVEVA', model: 'PI Server 2018 SP3', n: 1, start: 2, code: 'NFD-HIST', oui: 'f4:8e:38', sn: 'DLR6',
    roles: 'DMZ historian replica for business users', crit: 'medium', fw: 'PI Data Archive 3.4.430', os: WIN19, proto: ['PI-API', 'HTTPS'] },
  { loc: 'NFD', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R650', n: 2, code: 'NFD-DC', oui: 'f4:8e:38', sn: 'DLR65',
    roles: ['OT domain controller (primary)', 'OT domain controller (secondary)'], crit: 'high', fw: 'BIOS 1.13.1', os: WIN19, proto: ['LDAP', 'Kerberos', 'DNS', 'NTP', 'SMB', 'RDP'] },
  { loc: 'NFD', zone: 'L3', cat: 'support_server', vendor: 'HPE', model: 'ProLiant DL380 Gen10', n: 1, code: 'NFD-WSUS', oui: '94:40:c9', sn: 'CZJ',
    roles: 'WSUS patch & antivirus distribution', crit: 'medium', fw: 'iLO 5 2.90', os: 'Windows Server 2016 Standard', proto: SRV },
  { loc: 'NFD', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R740xd', n: 1, code: 'NFD-BKP', oui: 'f4:8e:38', sn: 'DLR74',
    roles: 'OT backup server (Veeam B&R)', crit: 'high', fw: 'BIOS 2.19.1', os: WIN19, proto: SRV },
  { loc: 'NFD', zone: 'L3.5 DMZ', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R640', n: 1, code: 'NFD-JMP', oui: 'f4:8e:38', sn: 'DLR64',
    roles: 'Remote access jump host', crit: 'high', fw: 'BIOS 2.17.1', os: WIN19, proto: ['RDP', 'HTTPS', 'SSH'], tags: ['internet-exposed'] },
  { loc: 'NFD', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R710', n: 1, code: 'NFD-OPC', oui: 'f4:8e:38', sn: 'DLR71',
    roles: 'Legacy OPC DA tunnelling server', crit: 'medium', fw: 'BIOS 6.6.0', os: 'Windows Server 2008 R2 Enterprise', proto: ['OPC DA', 'DCOM', 'SMB', 'RDP'], life: 'eol', tags: ['legacy'] },
  { loc: 'NFD', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R650', n: 1, code: 'NFD-LOG', oui: 'f4:8e:38', sn: 'DLR66',
    roles: 'Syslog & NTP aggregation', crit: 'medium', fw: 'BIOS 1.13.1', os: 'Ubuntu Server 22.04 LTS', proto: ['Syslog', 'NTP', 'SSH'] },
  { loc: 'NFD', zone: ['L1', 'L1', 'L1', 'L2', 'L2', 'L3'], cat: 'network', vendor: 'Cisco', model: 'Catalyst IE-3400-8T2S', n: 6, code: 'NFD-IES', oui: '00:1e:7a', sn: 'FOC',
    roles: ['Reactor Hall L1 access switch', 'Boiler House L1 access switch', 'Packaging L1 uplink switch', 'L2 supervisory switch A', 'L2 supervisory switch B', 'L3 operations switch'],
    crit: ['high', 'high', 'medium', 'high', 'high', 'high'], fw: ['IOS-XE 17.9.4a', 'IOS-XE 17.9.4a', 'IOS-XE 17.6.5', 'IOS-XE 17.9.4a', 'IOS-XE 17.6.5', 'IOS-XE 17.9.4a'], proto: ['SNMP', 'SSH', 'HTTPS', 'Syslog'] },
  { loc: 'NFD', zone: ['L1', 'L1', 'L2'], cat: 'network', vendor: 'Hirschmann (Belden)', model: ['RSP35', 'RSP35', 'MACH1040'] as any, n: 3, code: 'NFD-HIR', oui: '00:80:63', sn: 'HIR',
    roles: ['Reactor Hall PRP ring switch A', 'Reactor Hall PRP ring switch B', 'Utilities backbone switch'], crit: 'high', fw: ['HiOS 09.1.00', 'HiOS 09.1.00', 'HiOS 08.7.04'], proto: ['SNMP', 'SSH', 'HTTPS'] },
  { loc: 'NFD', zone: ['L3.5 DMZ', 'L3'], cat: 'network', vendor: 'Fortinet', model: 'FortiGate Rugged 60F', n: 2, code: 'NFD-FW', oui: '00:09:0f', sn: 'FGR60F',
    roles: ['IT/OT boundary firewall (DMZ)', 'L3/L2 internal segmentation firewall'], crit: 'critical', fw: ['FortiOS 7.2.8', 'FortiOS 7.4.3'], proto: ['HTTPS', 'SSH', 'SNMP', 'Syslog'], tags: ['internet-exposed'] },
  { loc: 'NFD', zone: 'L3', cat: 'network', vendor: 'Cisco', model: 'Catalyst 9300-48P', n: 1, code: 'NFD-CORE', oui: '00:1e:7a', sn: 'FCW',
    roles: 'Site OT core switch', crit: 'critical', fw: 'IOS-XE 17.9.4', proto: ['SNMP', 'SSH', 'HTTPS', 'Syslog'] },
  { loc: 'NFD', zone: 'SIS', cat: 'network', vendor: 'Moxa', model: 'EDR-810-2GSFP', n: 1, code: 'NFD-SISFW', oui: '00:90:e8', sn: 'MXE',
    roles: 'SIS zone boundary firewall', crit: 'critical', fw: 'v5.12', proto: ['HTTPS', 'SNMP'], tags: ['safety'] },
  // unmanaged / unidentified at Northfield
  { loc: 'NFD-SYN-PK', zone: 'L1', cat: 'iiot', vendor: 'Raspberry Pi Ltd', model: 'Raspberry Pi 4 Model B', n: 1, code: 'PK2-UNK', oui: 'dc:a6:32', sn: 'RPI',
    roles: 'Unregistered data logger (suspected contractor device)', crit: 'unknown', proto: ['Modbus/TCP', 'SSH'], os: 'Raspberry Pi OS (Debian 12)', mgmt: 'unmanaged' },
  { loc: 'NFD-SYN-RX', zone: 'L2', cat: 'ews', vendor: 'Lenovo', model: 'ThinkPad P16 (vendor service laptop)', n: 1, code: 'RX-VLAP', oui: '8c:16:45', sn: 'PF3',
    roles: 'Vendor service laptop seen on L2', crit: 'unknown', os: 'Windows 11 Enterprise', proto: ['S7comm', 'SMB', 'HTTPS'], mgmt: 'unmanaged' },
  { loc: 'NFD-UTL-BH', zone: 'L1', cat: null, vendor: null, model: null, n: 1, code: 'UNK', roles: 'Unidentified host', crit: 'unknown', proto: ['Modbus/TCP'], mgmt: 'unidentified', oui: '02:42:ac', sn: '' },
  { loc: 'NFD', zone: 'L3', cat: null, vendor: null, model: null, n: 1, code: 'UNK', roles: 'Unidentified host', crit: 'unknown', proto: ['HTTP', 'SMB'], mgmt: 'unidentified', oui: '3c:52:82', sn: '' },

  // ---------------- Ashby Water Treatment ----------------
  { loc: 'ASH-INT-FL', zone: 'L1', cat: 'plc', vendor: 'Rockwell Automation', model: 'ControlLogix 5580 (1756-L83E)', n: 4, code: 'FL-PLC', oui: '00:00:bc', sn: 'RA58',
    roles: ['Filter bank A control', 'Filter bank B control', 'Backwash sequencing', 'Coagulant & chlorine dosing'], crit: ['critical', 'high', 'high', 'critical'],
    fw: ['34.012', '33.011', '35.011', '33.011'], proto: ['EtherNet/IP', 'CIP'], safety: [false, false, false, true], tags: ['production'] },
  { loc: 'ASH-INT-FL', zone: 'L1', cat: 'plc', vendor: 'Rockwell Automation', model: 'CompactLogix 5380 (5069-L320ER)', n: 3, start: 5, code: 'FL-PLC', oui: '00:00:bc', sn: 'RA53',
    roles: ['Sludge handling control', 'Air scour blower control', 'Filtered water pumps'], crit: 'medium', fw: ['33.015', '32.013', '33.015'], proto: ['EtherNet/IP', 'CIP'] },
  { loc: 'ASH-INT-FL', zone: 'L2', cat: 'hmi', vendor: 'Rockwell Automation', model: 'PanelView Plus 7 (2711P-T12W22D9P)', n: 2, code: 'FL-HMI', oui: '00:00:bc', sn: 'RA27',
    roles: ['Filter gallery HMI', 'Dosing room HMI'], crit: 'high', fw: 'FactoryTalk View ME 12.00', proto: ['EtherNet/IP', 'HTTP'] },
  { loc: 'ASH-INT-FL', zone: 'L2', cat: 'hmi', vendor: 'Rockwell Automation', model: 'PanelView Plus 6 (2711P-T10C4D8)', n: 1, start: 3, code: 'FL-HMI', oui: '00:00:bc', sn: 'RA26',
    roles: 'Backwash local panel', crit: 'medium', fw: 'FactoryTalk View ME 8.0', proto: ['EtherNet/IP', 'HTTP'], life: 'eos', tags: ['legacy'] },
  { loc: 'ASH-INT-FL', zone: 'L0', cat: 'iiot', vendor: 'Hach', model: 'SC4500 controller', n: 4, code: 'FL-ANZ', oui: '00:21:9b', sn: 'HSC',
    roles: ['Turbidity analyser — filter A', 'Turbidity analyser — filter B', 'Free chlorine analyser', 'pH analyser'], crit: 'low', fw: ['1.40', '1.40', '1.31', '1.40'], proto: ['Modbus/TCP', 'HTTP'] },
  { loc: 'ASH-INT', zone: 'L1', cat: 'rtu', vendor: 'Schneider Electric', model: 'SCADAPack 474', n: 3, code: 'INT-RTU', oui: '00:80:f4', sn: 'SP47',
    roles: ['River intake pumping station RTU', 'Raw water reservoir RTU', 'Intake screens RTU'], crit: 'high', fw: ['9.2.1', '9.2.1', '8.15.2'], proto: ['DNP3', 'Modbus/TCP'] },
  { loc: 'ASH-INT', zone: 'L1', cat: 'sis', vendor: 'Siemens', model: 'SIMATIC S7-1500F CPU 1515F-2 PN', n: 1, code: 'INT-SIS', oui: '00:1b:1b', sn: 'SVPF',
    roles: 'Chlorine gas leak detection & emergency shut-off', crit: 'critical', fw: 'V2.9.4', proto: ['S7comm-plus', 'PROFIsafe'], safety: true, owner: 'approver2', tags: ['safety', 'crown-jewel'] },
  { loc: 'ASH-INT', zone: 'L1', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC S7-1200 CPU 1214C', n: 2, code: 'INT-PLC', oui: '00:1b:1b', sn: 'SVP12',
    roles: ['Intake flow metering', 'Raw water quality kiosk'], crit: 'medium', fw: ['V4.5.2', 'V4.6.1'], proto: ['S7comm', 'PROFINET'] },
  { loc: 'ASH-INT', zone: 'L2', cat: 'hmi', vendor: 'Siemens', model: 'SIMATIC TP1200 Comfort', n: 1, code: 'INT-HMI', oui: '00:1b:1b', sn: 'SVPT',
    roles: 'Intake building panel', crit: 'medium', fw: 'WinCC Comfort V17', proto: ['S7comm', 'HTTP'] },
  { loc: 'ASH-DST', zone: 'L1', cat: 'rtu', vendor: 'Schneider Electric', model: 'SCADAPack 570', n: 3, code: 'DST-RTU', oui: '00:80:f4', sn: 'SP57',
    roles: ['Hilltop service reservoir RTU', 'Booster station BS-2 RTU', 'Booster station BS-3 RTU'], crit: 'high', fw: '9.0.3', proto: ['DNP3', 'Modbus/TCP'] },
  { loc: 'ASH-DST', zone: 'L1', cat: 'rtu', vendor: 'ABB', model: 'RTU560 (560CMU05)', n: 2, start: 4, code: 'DST-RTU', oui: '00:0e:8c', sn: '1KGT',
    roles: ['Primary distribution pumping station RTU', 'Water tower WT-1 RTU'], crit: 'high', fw: ['Release 13.4', 'Release 12.7'], proto: ['DNP3', 'IEC 60870-5-104', 'HTTPS'] },
  { loc: 'ASH-DST', zone: 'L1', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC S7-300 CPU 315-2 PN/DP', n: 3, code: 'DST-PLC', oui: '00:1b:1b', sn: 'SVP3',
    roles: ['Distribution pump P-201 control', 'Distribution pump P-202 control', 'Surge vessel control'], crit: ['high', 'medium', 'medium'], fw: ['V3.2.17', 'V3.2.17', 'V3.2.8'],
    proto: ['S7comm', 'PROFINET'], life: 'eol', tags: ['legacy', 'production'] },
  { loc: 'ASH-DST', zone: 'L2', cat: 'hmi', vendor: 'Siemens', model: 'SIMATIC TP900 Comfort', n: 2, code: 'DST-HMI', oui: '00:1b:1b', sn: 'SVPT',
    roles: ['Pump hall panel', 'Surge vessel panel'], crit: 'medium', fw: 'WinCC Comfort V16', proto: ['S7comm', 'HTTP'] },
  { loc: 'ASH-DST', zone: 'L1', cat: 'network', vendor: 'Moxa', model: 'OnCell G3150A-LTE', n: 2, code: 'DST-CELL', oui: '00:90:e8', sn: 'MXO',
    roles: ['Cellular telemetry router — BS-2', 'Cellular telemetry router — BS-3'], crit: 'high', fw: 'v1.3', proto: ['DNP3', 'HTTPS', 'SNMP'] },
  { loc: 'ASH', zone: 'L2', cat: 'scada_server', vendor: 'AVEVA', model: 'System Platform 2023 R2 (InTouch)', n: 2, code: 'ASH-SCADA', oui: 'f4:8e:38', sn: 'DLR75',
    roles: ['Water SCADA application server (primary)', 'Water SCADA application server (standby)'], crit: 'critical', fw: 'System Platform 2023 R2 P01', os: WIN19,
    proto: ['OPC UA', 'DNP3', 'Modbus/TCP', ...SRV], tags: ['crown-jewel'] },
  { loc: 'ASH', zone: 'L3', cat: 'historian', vendor: 'AVEVA', model: 'Historian 2023 R2', n: 1, code: 'ASH-HIST', oui: 'f4:8e:38', sn: 'DLR76',
    roles: 'Water quality & regulatory historian', crit: 'high', fw: 'Historian 2023 R2', os: WIN19, proto: ['OPC UA', ...SRV] },
  { loc: 'ASH', zone: 'L2', cat: 'ews', vendor: 'Dell Technologies', model: 'Precision 3660', n: 2, code: 'ASH-EWS', oui: 'b0:7b:25', sn: 'DLP3',
    roles: ['Engineering workstation — Rockwell & Siemens', 'Engineering workstation — RTU & telemetry'], crit: 'high',
    fw: ['Studio 5000 V34 / TIA Portal V17', 'RemoteConnect R2.9 / RTUtil560'], os: 'Windows 10 Enterprise LTSC 2021', proto: ['EtherNet/IP', 'S7comm', 'DNP3', 'RDP', 'SMB'] },
  { loc: 'ASH', zone: 'L2', cat: 'ews', vendor: 'HP', model: 'Compaq Elite 8300', n: 1, start: 3, code: 'ASH-EWS', oui: '3c:d9:2b', sn: 'CZC',
    roles: 'Legacy engineering workstation — RSLogix 5000 V20', crit: 'high', fw: 'RSLogix 5000 V20', os: 'Windows 7 Professional SP1', proto: ['EtherNet/IP', 'SMB', 'RDP'], life: 'eol', tags: ['legacy'] },
  { loc: 'ASH', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R650', n: 1, code: 'ASH-DC', oui: 'f4:8e:38', sn: 'DLR65',
    roles: 'OT domain controller', crit: 'high', fw: 'BIOS 1.13.1', os: WIN19, proto: ['LDAP', 'Kerberos', 'DNS', 'NTP', 'SMB', 'RDP'] },
  { loc: 'ASH', zone: 'L3.5 DMZ', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R640', n: 1, code: 'ASH-JMP', oui: 'f4:8e:38', sn: 'DLR64',
    roles: 'Remote access jump host', crit: 'high', fw: 'BIOS 2.17.1', os: WIN19, proto: ['RDP', 'HTTPS'], tags: ['internet-exposed'] },
  { loc: 'ASH', zone: 'L3', cat: 'support_server', vendor: 'HPE', model: 'ProLiant DL360 G7', n: 1, code: 'ASH-TLM', oui: '94:40:c9', sn: 'CZJ',
    roles: 'Legacy telemetry front-end & archive', crit: 'medium', fw: 'iLO 3 1.94', os: 'Windows Server 2008 R2 Standard', proto: ['DNP3', 'SMB', 'RDP'], life: 'eol', tags: ['legacy'] },
  { loc: 'ASH', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R740', n: 1, code: 'ASH-BKP', oui: 'f4:8e:38', sn: 'DLR74',
    roles: 'OT backup server (Veeam B&R)', crit: 'high', fw: 'BIOS 2.19.1', os: WIN19, proto: SRV },
  { loc: 'ASH', zone: ['L1', 'L1', 'L2', 'L3'], cat: 'network', vendor: 'Cisco', model: 'Catalyst IE-3400-8P2S', n: 4, code: 'ASH-IES', oui: '00:1e:7a', sn: 'FOC',
    roles: ['Filtration L1 switch', 'Intake L1 switch', 'L2 supervisory switch', 'L3 operations switch'], crit: 'high', fw: ['IOS-XE 17.9.4a', 'IOS-XE 17.6.5'], proto: ['SNMP', 'SSH', 'HTTPS', 'Syslog'] },
  { loc: 'ASH', zone: 'L1', cat: 'network', vendor: 'Hirschmann (Belden)', model: 'RSP25', n: 2, code: 'ASH-HIR', oui: '00:80:63', sn: 'HIR',
    roles: ['Distribution ring switch A', 'Distribution ring switch B'], crit: 'high', fw: 'HiOS 08.7.04', proto: ['SNMP', 'SSH', 'HTTPS'] },
  { loc: 'ASH', zone: 'L3.5 DMZ', cat: 'network', vendor: 'Fortinet', model: 'FortiGate Rugged 60F', n: 1, code: 'ASH-FW', oui: '00:09:0f', sn: 'FGR60F',
    roles: 'IT/OT boundary firewall', crit: 'critical', fw: 'FortiOS 7.2.8', proto: ['HTTPS', 'SSH', 'SNMP', 'Syslog'], tags: ['internet-exposed'] },
  { loc: 'ASH', zone: 'L1', cat: 'network', vendor: 'Moxa', model: 'NPort 5150A', n: 1, code: 'ASH-SER', oui: '00:90:e8', sn: 'MXN',
    roles: 'Serial device server — flow meters', crit: 'medium', fw: 'v1.6', proto: ['Modbus/TCP', 'Telnet', 'HTTP'], mgmt: 'unmanaged' },
  { loc: 'ASH-DST', zone: 'L1', cat: 'network', vendor: 'Netgear', model: 'GS108 unmanaged switch', n: 1, code: 'DST-USW', oui: 'a0:40:a0', sn: 'NG1',
    roles: 'Unmanaged switch found in pump hall cabinet', crit: 'unknown', proto: [], mgmt: 'unmanaged' },
  { loc: 'ASH-DST', zone: 'L1', cat: 'network', vendor: 'Teltonika', model: 'RUT955 cellular router', n: 1, code: 'DST-4G', oui: '00:1e:42', sn: 'TLT',
    roles: 'Unapproved cellular router (suspected integrator remote access)', crit: 'unknown', fw: 'RUT9_R_00.07.04', proto: ['HTTPS', 'SSH', 'OpenVPN'], mgmt: 'unmanaged', tags: ['internet-exposed'] },
  { loc: 'ASH-INT-FL', zone: 'L1', cat: null, vendor: null, model: null, n: 1, code: 'UNK', roles: 'Unidentified host', crit: 'unknown', proto: ['EtherNet/IP'], mgmt: 'unidentified', oui: '00:15:5d', sn: '' },
  { loc: 'ASH', zone: 'L2', cat: null, vendor: null, model: null, n: 1, code: 'UNK', roles: 'Unidentified host', crit: 'unknown', proto: ['HTTP', 'NetBIOS'], mgmt: 'unidentified', oui: '70:85:c2', sn: '' },

  // ---------------- Port Kessel Packaging ----------------
  { loc: 'PKS-HAL', zone: 'L1', cat: 'plc', vendor: 'Rockwell Automation', model: 'CompactLogix 5380 (5069-L340ERM)', n: 5, code: 'HAL-PLC', oui: '00:00:bc', sn: 'RA53',
    roles: ['Thermoformer line A control', 'Thermoformer line B control', 'Carton erector control', 'Shrink tunnel control', 'Conveyor & accumulation control'],
    crit: ['high', 'high', 'medium', 'medium', 'medium'], fw: ['34.014', '33.015', '34.014', '32.013', '33.015'], proto: ['EtherNet/IP', 'CIP'], tags: ['production'] },
  { loc: 'PKS-HAL', zone: 'L1', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC S7-1500 CPU 1513-1 PN', n: 3, start: 6, code: 'HAL-PLC', oui: '00:1b:1b', sn: 'SVPK',
    roles: ['Robotic palletiser cell', 'Stretch wrapper control', 'Line C commissioning (new)'], crit: ['high', 'medium', 'medium'], fw: ['V2.9.4', 'V2.8.3', 'V3.0.3'], proto: ['S7comm', 'PROFINET', 'OPC UA'] },
  { loc: 'PKS-HAL', zone: 'L0', cat: 'plc', vendor: 'Siemens', model: 'SIMATIC ET 200SP CPU 1510SP-1 PN', n: 2, code: 'HAL-RIO', oui: '00:1b:1b', sn: 'SVPJ',
    roles: ['Remote I/O — palletiser', 'Remote I/O — wrapper'], crit: 'low', fw: 'V2.9.7', proto: ['PROFINET'] },
  { loc: 'PKS-HAL', zone: 'L2', cat: 'hmi', vendor: 'Siemens', model: 'SIMATIC TP1500 Comfort', n: 3, code: 'HAL-HMI', oui: '00:1b:1b', sn: 'SVPT',
    roles: ['Palletiser HMI', 'Wrapper HMI', 'Line C HMI'], crit: 'medium', fw: 'WinCC Comfort V17', proto: ['S7comm', 'HTTP'] },
  { loc: 'PKS-HAL', zone: 'L2', cat: 'hmi', vendor: 'Rockwell Automation', model: 'PanelView Plus 7 (2711P-T10C22D9P)', n: 2, start: 4, code: 'HAL-HMI', oui: '00:00:bc', sn: 'RA27',
    roles: ['Thermoformer HMI', 'Carton erector HMI'], crit: 'medium', fw: 'FactoryTalk View ME 12.00', proto: ['EtherNet/IP', 'HTTP'] },
  { loc: 'PKS-HAL', zone: 'L0', cat: 'iiot', vendor: 'ifm electronic', model: 'AL1350 IO-Link master', n: 3, code: 'HAL-IOL', oui: '00:02:01', sn: 'IFM',
    roles: ['IO-Link master — conveyors', 'IO-Link master — thermoformer', 'IO-Link master — energy metering'], crit: 'low', fw: 'v2.4.10', proto: ['EtherNet/IP', 'HTTP', 'MQTT'] },
  { loc: 'PKS-HAL', zone: 'L1', cat: 'network', vendor: 'Rockwell Automation', model: 'Stratix 5700 (1783-BMS10CGL)', n: 1, code: 'HAL-SW', oui: '00:00:bc', sn: 'RA17',
    roles: 'Packaging hall cell/area switch', crit: 'high', fw: 'IOS 15.2(7)E4', proto: ['SNMP', 'SSH', 'EtherNet/IP'] },
  { loc: 'PKS-HAL', zone: 'L1', cat: 'iiot', vendor: 'Hikvision', model: 'DS-2CD2143G2 IP camera', n: 1, code: 'HAL-CAM', oui: 'c0:56:e3', sn: 'HKV',
    roles: 'CCTV camera on control network', crit: 'unknown', fw: 'V5.7.3', proto: ['RTSP', 'HTTP'], mgmt: 'unmanaged' },
  { loc: 'PKS', zone: 'L2', cat: 'scada_server', vendor: 'Inductive Automation', model: 'Ignition Gateway 8.1', n: 1, code: 'PKS-SCADA', oui: 'f4:8e:38', sn: 'DLR45',
    roles: 'Packaging SCADA gateway', crit: 'critical', fw: 'Ignition 8.1.33', os: 'Ubuntu Server 22.04 LTS', proto: ['OPC UA', 'EtherNet/IP', 'S7comm', 'HTTPS', 'SSH'], tags: ['crown-jewel'] },
  { loc: 'PKS', zone: 'L3', cat: 'historian', vendor: 'Inductive Automation', model: 'Ignition Tag Historian (SQL Server)', n: 1, code: 'PKS-HIST', oui: 'f4:8e:38', sn: 'DLR46',
    roles: 'Production & OEE historian', crit: 'medium', fw: 'SQL Server 2019 CU22', os: WIN19, proto: ['HTTPS', 'SMB', 'RDP'] },
  { loc: 'PKS', zone: 'L2', cat: 'ews', vendor: 'Dell Technologies', model: 'Precision 3581', n: 2, code: 'PKS-EWS', oui: 'b0:7b:25', sn: 'DLP35',
    roles: ['Engineering workstation — Rockwell', 'Engineering workstation — Siemens & Ignition'], crit: 'high', fw: ['Studio 5000 V34', 'TIA Portal V18 / Ignition Designer'],
    os: 'Windows 10 Enterprise LTSC 2021', proto: ['EtherNet/IP', 'S7comm', 'RDP', 'SMB'] },
  { loc: 'PKS', zone: 'L3', cat: 'support_server', vendor: 'Dell Technologies', model: 'PowerEdge R450', n: 1, code: 'PKS-DC', oui: 'f4:8e:38', sn: 'DLR47',
    roles: 'OT domain controller & file server', crit: 'high', fw: 'BIOS 1.10.2', os: WIN19, proto: ['LDAP', 'Kerberos', 'DNS', 'NTP', 'SMB', 'RDP'] },
  { loc: 'PKS', zone: ['L1', 'L2', 'L3'], cat: 'network', vendor: 'Cisco', model: 'Catalyst IE-3400-8T2S', n: 3, code: 'PKS-IES', oui: '00:1e:7a', sn: 'FOC',
    roles: ['Packaging L1 switch', 'L2 supervisory switch', 'L3 operations switch'], crit: 'high', fw: ['IOS-XE 17.6.5', 'IOS-XE 17.6.5', 'IOS-XE 17.9.4a'], proto: ['SNMP', 'SSH', 'HTTPS', 'Syslog'] },
  { loc: 'PKS', zone: 'L3.5 DMZ', cat: 'network', vendor: 'Fortinet', model: 'FortiGate Rugged 60F', n: 1, code: 'PKS-FW', oui: '00:09:0f', sn: 'FGR60F',
    roles: 'IT/OT boundary firewall', crit: 'critical', fw: 'FortiOS 7.0.12', proto: ['HTTPS', 'SSH', 'SNMP'], tags: ['internet-exposed'] },
  { loc: 'PKS', zone: 'L1', cat: 'network', vendor: 'Moxa', model: 'EDR-G903', n: 1, code: 'PKS-EDR', oui: '00:90:e8', sn: 'MXE',
    roles: 'Line C cell firewall', crit: 'medium', fw: 'v5.7', proto: ['HTTPS', 'SNMP'] },
  { loc: 'PKS-HAL', zone: 'L1', cat: null, vendor: null, model: null, n: 1, code: 'UNK', roles: 'Unidentified host', crit: 'unknown', proto: ['EtherNet/IP', 'HTTP'], mgmt: 'unidentified', oui: '00:0c:29', sn: '' },
];

const SITE_OCTET: Record<string, number> = { NFD: 10, ASH: 20, PKS: 30 };
const ZONE_OCTET: Record<string, number> = { L0: 10, L1: 20, SIS: 25, L2: 30, L3: 40, 'L3.5 DMZ': 50 };
const hex = (n: number) => n.toString(16).padStart(2, '0');

function collectorFor(loc: string) {
  if (loc.startsWith('NFD-SYN')) return 'NFD-COL-01';
  if (loc.startsWith('NFD')) return 'NFD-COL-02';
  if (loc.startsWith('ASH-DST')) return 'ASH-COL-02';
  if (loc.startsWith('ASH')) return 'ASH-COL-01';
  return 'PKS-COL-01';
}

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const nextHost: Record<string, number> = {};
  const list: DemoAsset[] = [];
  let idx = 0;

  for (const s of SPECS) {
    for (let k = 0; k < s.n; k++) {
      idx++;
      // location hierarchy
      const loc = ctx.sites[s.loc];
      const chain: string[] = [];
      for (let c: string | undefined = s.loc; c; c = ctx.sites[c].parentCode) chain.unshift(c);
      const siteCode = chain[0];
      const plantCode = chain[1] ?? null;
      const areaCode = chain[2] ?? null;
      const zl = at(s.zone, k)!;
      const zoneKey = zl === 'SIS' ? `${siteCode}:SIS` : `${siteCode}:${zl}`;
      const zone = ctx.zones[zoneKey] ?? ctx.zones[`${siteCode}:L1`];
      const purdue = zl === 'SIS' ? 'L1' : zl;
      const num = (s.start ?? 1) + k;
      const mgmt = at(s.mgmt, k) ?? 'managed';
      const unidentified = mgmt === 'unidentified';

      // addressing
      const zk = `${siteCode}:${zl}`;
      nextHost[zk] = (nextHost[zk] ?? 10) + r.int(1, 3);
      const ip = `10.${SITE_OCTET[siteCode]}.${ZONE_OCTET[zl]}.${nextHost[zk]}`;
      const mac = `${s.oui}:${hex(r.int(16, 250))}:${hex((idx >> 8) & 255)}:${hex(idx & 255)}`;
      const name = unidentified ? `Unknown host ${ip}` : `${s.code}-${pad(num)}`;
      const hostname = unidentified ? null : `${siteCode.toLowerCase()}-${s.code.toLowerCase().replace(/^(nfd|ash|pks)-/, '')}-${pad(num)}`;
      const serial = unidentified ? null : `${s.sn}${r.int(100000, 999999)}${pad(idx, 3)}`;
      const model = at(s.model as any, k) as string | null;
      const fingerprint = serial ? `sn:${String(s.vendor ?? '').toLowerCase()}|${String(model ?? '').toLowerCase()}|${serial.toLowerCase()}` : `mac:${mac}`;

      // lifecycle
      const life = s.life === 'eos' ? 'end_of_support' : s.life === 'eol' ? 'end_of_life' : s.life === 'retired' ? 'retired'
        : s.loc === 'PKS-HAL' && s.code === 'HAL-PLC' && num === 8 ? 'commissioning' : 'active';
      const commissionedDaysAgo = life === 'commissioning' ? r.int(10, 30) : life === 'active' ? r.int(300, 2600) : r.int(2600, 5200);
      const commission = ctx.daysAgo(commissionedDaysAgo);
      const procurement = addDays(commission, -r.int(30, 120));
      let supportExpiry: string | null = null; let eol: string | null = null; let support = 'supported'; let retirement: string | null = null;
      let replacement: string | null = null;
      if (life === 'end_of_support') { supportExpiry = ctx.daysAgo(r.int(150, 700)); eol = ctx.daysAhead(r.int(200, 900)); support = 'extended';
        replacement = 'Migration to current platform planned for the next major turnaround; extended support contract in place.'; }
      else if (life === 'end_of_life') { supportExpiry = ctx.daysAgo(r.int(900, 2400)); eol = ctx.daysAgo(r.int(200, 1500)); support = 'unsupported';
        replacement = r.chance(0.5) ? 'Replacement budget requested for FY27; compensating controls (allow-list firewall rules, USB lock-down) in place.' : null; }
      else if (life === 'retired') { supportExpiry = ctx.daysAgo(1800); eol = ctx.daysAgo(1200); support = 'unsupported'; retirement = ctx.daysAgo(r.int(60, 200)); }
      else if (!unidentified) { supportExpiry = ctx.daysAhead(r.int(200, 2200)); eol = r.chance(0.6) ? ctx.daysAhead(r.int(1500, 4000)) : null; }
      if (unidentified) support = 'unknown';

      // operational state
      const crit = (at(s.crit, k) ?? 'medium') as string;
      const safety = !!at(s.safety, k);
      const isWin = /Windows/.test(s.os ?? '');
      let patch: string;
      if (unidentified || mgmt === 'unmanaged') patch = r.chance(0.7) ? 'unknown' : 'behind';
      else if (life === 'end_of_life') patch = r.chance(0.6) ? 'critical_missing' : 'behind';
      else if (s.cat === 'iiot') patch = r.pick(['unknown', 'not_applicable', 'current']);
      else if (isWin) patch = r.pick(['current', 'current', 'behind', 'critical_missing', 'behind']);
      else patch = r.pick(['current', 'current', 'current', 'behind', 'behind', 'unknown', 'critical_missing']);
      const pksOffline = siteCode === 'PKS';
      let monitoring: string;
      if (unidentified) monitoring = 'unknown';
      else if (pksOffline) monitoring = r.chance(0.7) ? 'partial' : 'none';
      else if (s.loc === 'ASH-DST' && s.cat !== 'hmi') monitoring = r.pick(['none', 'partial', 'partial']);
      else if (zl === 'L0' || zl === 'SIS') monitoring = r.pick(['partial', 'partial', 'full', 'none']);
      else monitoring = r.pick(['full', 'full', 'full', 'full', 'partial']);

      const firstSeen = unidentified ? ctx.daysAgo(r.int(2, 20), 20) : mgmt === 'unmanaged' ? ctx.daysAgo(r.int(5, 90), 20) : ctx.daysAgo(r.int(120, 720), 20);
      const lastSeen = life === 'retired' ? retirement! : pksOffline ? ctx.daysAgo(3, 10) : s.loc === 'ASH-DST' ? ctx.daysAgo(0, 20) : ctx.daysAgo(0, 3);
      const collector = collectorFor(s.loc);
      const discovery = unidentified || mgmt === 'unmanaged' ? `Passive — ${collector}`
        : s.cat === 'sis' ? 'Manual entry — process safety register'
        : r.chance(0.2) ? 'Import — engineering asset register (CSV)' : `Passive — ${collector}`;
      const conf = unidentified ? r.int(10, 35) : mgmt === 'unmanaged' ? r.int(50, 75) : s.cat === 'sis' ? 100 : r.int(82, 99);

      const ownerKey = unidentified || mgmt === 'unmanaged' ? null
        : s.owner ?? (['support_server', 'network', 'historian'].includes(s.cat ?? '') ? 'admin' : siteCode === 'NFD' ? 'engineer' : siteCode === 'ASH' ? 'engineer2' : 'admin');
      const backupKey = !ownerKey ? null : ownerKey === 'approver2' ? (siteCode === 'ASH' ? 'engineer2' : 'engineer')
        : ownerKey === 'admin' ? (siteCode === 'PKS' ? 'analyst2' : 'analyst') : ownerKey === 'engineer' ? 'engineer2' : 'engineer';
      const tags = [...new Set([...(s.tags ?? []), ...(safety ? ['safety'] : []), ...(life === 'end_of_life' ? ['legacy'] : [])])];
      const role = at(s.roles, k)!;
      const fw = unidentified ? null : at(s.fw, k) ?? null;
      const desc = unidentified
        ? `Observed by ${collector} with no positive identification. MAC OUI ${s.oui} — vendor unknown. Requires investigation and an owner.`
        : mgmt === 'unmanaged' ? `${role}. Observed on the network but not registered in the engineering asset register.`
        : `${role} in ${loc.name}. Synthetic demonstration asset.`;

      const ref = await ctx.ref('AST');
      const id = await ins(ctx.db, 'assets', {
        org_id: ctx.orgId, ref, fingerprint, name, hostname, ip_addresses: [ip], mac_addresses: [mac], serial_number: serial,
        category_id: s.cat ? ctx.categories[s.cat] : null, vendor: s.vendor, model, firmware: fw, os: s.os ?? null,
        site_id: ctx.sites[siteCode].id, plant_id: plantCode ? ctx.sites[plantCode].id : null, area_id: areaCode ? ctx.sites[areaCode].id : null,
        zone_id: zone.id, purdue_level: purdue, owner_id: ownerKey ? ctx.users[ownerKey] : null, backup_owner_id: backupKey ? ctx.users[backupKey] : null,
        operational_role: role, criticality: crit, safety_relevant: safety, protocols: s.proto, first_seen: firstSeen, last_seen: lastSeen,
        discovery_source: discovery, id_confidence: conf, management_status: mgmt, lifecycle_status: life, support_status: support,
        procurement_date: unidentified ? null : day(procurement), commission_date: unidentified ? null : day(commission),
        support_expiry: supportExpiry ? day(supportExpiry) : null, eol_date: eol ? day(eol) : null, retirement_date: retirement ? day(retirement) : null,
        replacement_plan: replacement, patch_status: life === 'retired' ? 'not_applicable' : patch, backup_status: 'unknown', monitoring_coverage: monitoring,
        tags, custom: J(s.cat === 'plc' || s.cat === 'sis' || s.cat === 'dcs_controller' ? { rack: `${s.code}-CAB-${pad(num)}`, keyswitch: r.pick(['RUN', 'RUN', 'REMOTE', 'PROG']) } : {}),
        description: desc, created_at: firstSeen, updated_at: lastSeen,
      });
      list.push({ id, ref, name, hostname, ip, mac, categoryKey: s.cat, siteCode, plantCode, areaCode, zoneKey: ctx.zones[zoneKey] ? zoneKey : `${siteCode}:L1`,
        vendor: s.vendor, model, firmware: fw, os: s.os ?? null, criticality: crit, safety, management: mgmt, lifecycle: life, owner: ownerKey,
        protocols: s.proto, role, patchStatus: patch, monitoring });
    }
  }
  ctx.bag.assets = list;
  ctx.bag.assetByName = Object.fromEntries(list.map((a) => [a.name, a]));

  // ---- observations ---------------------------------------------------------------------------
  const obs: Record<string, unknown>[] = [];
  for (const a of list) {
    if (a.lifecycle === 'retired') continue;
    const n = a.management === 'unidentified' ? 2 : r.int(2, 3);
    for (let i = 0; i < n; i++) {
      const when = ctx.daysAgo(i * r.int(3, 20), 12);
      obs.push({ org_id: ctx.orgId, asset_id: a.id, source: `Passive — ${collectorFor(a.areaCode ?? a.plantCode ?? a.siteCode)}`, observed_at: when,
        attributes: J({ ip: a.ip, mac: a.mac, vendor: a.vendor ?? undefined, model: a.model ?? undefined,
          firmware: i === n - 1 && a.firmware && r.chance(0.25) ? `${a.firmware} (previous)` : a.firmware ?? undefined, protocols: a.protocols, hostname: a.hostname ?? undefined }) });
    }
  }
  await insMany(ctx.db, 'asset_observations', obs, false);

  // ---- relationships --------------------------------------------------------------------------
  const live = list.filter((a) => a.lifecycle !== 'retired' && a.management !== 'unidentified');
  const rels: Record<string, unknown>[] = [];
  const rel = (src: DemoAsset, dst: DemoAsset, kind: string, description: string, origin?: string) =>
    rels.push({ org_id: ctx.orgId, source_asset_id: src.id, target_asset_id: dst.id, kind, origin: origin ?? (r.chance(0.6) ? 'observed' : 'documented'), description });
  const controllers = (site: string) => live.filter((a) => a.siteCode === site && ['plc', 'dcs_controller', 'rtu', 'sis'].includes(a.categoryKey ?? ''));
  for (const site of ['NFD', 'ASH', 'PKS']) {
    const ctl = controllers(site);
    // HMIs supervise controllers in the same area (or plant)
    for (const h of live.filter((a) => a.siteCode === site && a.categoryKey === 'hmi')) {
      const near = ctl.filter((c) => c.categoryKey !== 'sis' && (c.areaCode ?? c.plantCode) === (h.areaCode ?? h.plantCode));
      for (const c of r.sample(near.length ? near : ctl.filter((c) => c.categoryKey !== 'sis'), Math.min(3, Math.max(1, near.length)))) rel(h, c, 'supervises', `${h.name} displays and operates ${c.name}`);
    }
    // EWS engineering access
    for (const e of live.filter((a) => a.siteCode === site && a.categoryKey === 'ews' && a.management === 'managed')) {
      const targets = r.sample(ctl, Math.min(ctl.length, r.int(3, 5)));
      for (const c of targets) rel(e, c, 'engineering_access', `Programming / configuration access from ${e.name}`);
    }
    // SCADA controls controllers
    const scada = live.filter((a) => a.siteCode === site && a.categoryKey === 'scada_server');
    for (const sc of scada) for (const c of ctl.filter((c) => c.categoryKey !== 'sis' && c.categoryKey !== 'plc' || r.chance(0.5)).slice(0, 10)) {
      if (c.categoryKey === 'sis') continue;
      rel(sc, c, 'controls', `${sc.name} polls and issues setpoints to ${c.name}`);
    }
    // historian depends on SCADA
    const hist = live.filter((a) => a.siteCode === site && a.categoryKey === 'historian');
    for (const h of hist) for (const sc of scada) rel(h, sc, 'depends_on', `${h.name} collects tags from ${sc.name}`, 'documented');
    if (hist.length > 1) rel(hist[1], hist[0], 'depends_on', 'DMZ replica fed by site historian (one-way replication)', 'documented');
    // backup server
    const bkp = live.find((a) => a.siteCode === site && /BKP/.test(a.name)) ?? live.find((a) => a.siteCode === site && /DC-01/.test(a.name));
    if (bkp) for (const t of live.filter((a) => a.siteCode === site && ['scada_server', 'historian', 'ews', 'support_server'].includes(a.categoryKey ?? '') && a.id !== bkp.id)) {
      rel(bkp, t, 'backs_up', `Nightly image / configuration backup of ${t.name}`, 'documented');
    }
    // domain controller dependency
    const dc = live.find((a) => a.siteCode === site && /-DC-01$/.test(a.name));
    if (dc) for (const w of live.filter((a) => a.siteCode === site && /Windows/.test(a.os ?? '') && a.id !== dc.id && a.management === 'managed').slice(0, 8)) {
      rel(w, dc, 'depends_on', 'Domain authentication & DNS', 'documented');
    }
    // SCADA hosts on core infrastructure: jump host access
    const jmp = live.find((a) => a.siteCode === site && /JMP/.test(a.name));
    if (jmp) for (const t of [...scada, ...live.filter((a) => a.siteCode === site && a.categoryKey === 'ews' && a.management === 'managed')]) rel(jmp, t, 'engineering_access', `Brokered remote access to ${t.name}`, 'documented');
  }
  // controller hosts remote I/O
  for (const rio of live.filter((a) => /RIO/.test(a.name))) {
    const plc = live.find((a) => a.areaCode === rio.areaCode && /-PLC-0[1-6]$/.test(a.name) && a.categoryKey === 'plc');
    if (plc) rel(plc, rio, 'controls', `PROFINET IO controller for ${rio.name}`, 'observed');
  }
  await insMany(ctx.db, 'asset_relationships', rels, false);
  ctx.bag.relationships = rels.map((x) => ({ src: x.source_asset_id as string, dst: x.target_asset_id as string, kind: x.kind as string }));

  // ---- groups -----------------------------------------------------------------------------------
  const groups: { name: string; kind: string; rule: unknown; description: string; owner: string; members: DemoAsset[] }[] = [
    { name: 'Critical assets (all sites)', kind: 'dynamic', rule: { criticality: ['critical'] }, description: 'Every asset rated critical.', owner: 'ciso',
      members: list.filter((a) => a.criticality === 'critical' && a.lifecycle !== 'retired') },
    { name: 'Unsupported & end-of-life', kind: 'dynamic', rule: { lifecycle_status: ['end_of_support', 'end_of_life'] }, description: 'Assets needing compensating controls or replacement.', owner: 'admin',
      members: list.filter((a) => ['end_of_support', 'end_of_life'].includes(a.lifecycle)) },
    { name: 'Unmanaged & unidentified devices', kind: 'dynamic', rule: { management_status: ['unmanaged', 'unidentified'] }, description: 'Devices awaiting identification and an owner.', owner: 'analyst',
      members: list.filter((a) => a.management !== 'managed') },
    { name: 'Safety instrumented systems', kind: 'dynamic', rule: { category_key: ['sis'] }, description: 'All SIS controllers. Changes require process-safety sign-off.', owner: 'approver2',
      members: list.filter((a) => a.categoryKey === 'sis') },
    { name: 'Reactor Hall crown jewels', kind: 'static', rule: null, description: 'Assets whose compromise could cause a loss of containment in the Reactor Hall.', owner: 'engineer',
      members: list.filter((a) => a.areaCode === 'NFD-SYN-RX' && ['critical'].includes(a.criticality)) },
    { name: 'Legacy Windows hosts', kind: 'static', rule: null, description: 'Windows 7 and Server 2008 R2 hosts tracked for replacement.', owner: 'admin',
      members: list.filter((a) => /Windows (7|Server 2008)/.test(a.os ?? '')) },
    { name: 'Vendor remote-access targets', kind: 'static', rule: null, description: 'Systems that vendors may reach through the secure remote access platform.', owner: 'analyst2',
      members: list.filter((a) => ['scada_server', 'dcs_controller'].includes(a.categoryKey ?? '') || /JMP/.test(a.name)) },
  ];
  for (const g of groups) {
    const gid = await ins(ctx.db, 'asset_groups', { org_id: ctx.orgId, name: g.name, kind: g.kind, rule: g.rule ? J(g.rule) : null, description: g.description,
      owner_id: ctx.users[g.owner], created_at: ctx.daysAgo(ctx.r.int(60, 300)) });
    if (g.members.length) await insMany(ctx.db, 'asset_group_members', g.members.map((m) => ({ group_id: gid, asset_id: m.id })), false);
  }
  void addHours;
}
