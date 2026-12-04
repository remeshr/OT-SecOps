OT Security Operations Collector
=============================

What it does
------------
The collector runs as a Windows service ("OT Security Operations Collector") and discovers devices on
every network (VLAN) this computer is connected to. It sends what it finds to OT Security Operations
every ~30 seconds over an outbound HTTPS connection. It opens no inbound ports.

How devices are discovered
--------------------------
Always on (passive - nothing is sent to devices):
  * ARP / neighbour table of this computer
  * DHCP broadcasts (device name, MAC, vendor class) when devices join the network
  * mDNS / Bonjour and SSDP / UPnP announcements
  * Passive packet capture of traffic and flows, if Npcap is installed (optional, see below)

Light discovery (on by default, can be switched off in the console):
  * A gentle ARP sweep of the local subnet (max 50 addresses per second)
  * One SSDP search and one mDNS query, DNS and NetBIOS name lookups

Service probing (OFF by default):
  * TCP connect checks on a short allow-list of ports. An administrator must mark the collector
    "active-capable" and enable probing in the console. Use exclusion lists for fragile PLCs and
    safety controllers. Never enable it on safety-instrumented networks without approval.

Seeing traffic between other devices
------------------------------------
On a normal switch port a computer only sees broadcasts and its own traffic. To discover
communication flows between PLCs, HMIs and servers, connect this computer to a SPAN / mirror port
(or network TAP) on the switch and install Npcap (https://npcap.com) - choose "Restrict Npcap
driver's access to Administrators only". Restart the service afterwards.

Useful commands (from an administrator command prompt in the install folder)
---------------------------------------------------------------------------------
  ots-collector status       Show configuration, service state and Npcap availability
  ots-collector test         Test the connection to the console
  ots-collector run          Run in the foreground for troubleshooting (stop the service first)
  ots-collector configure -url https://console.example.com -token otc_xxx

Files
-----
  Configuration: C:\ProgramData\OTSecurityCollector\config.json (SYSTEM and Administrators only)
  Log:           C:\ProgramData\OTSecurityCollector\logs\collector.log
  Offline queue: C:\ProgramData\OTSecurityCollector\spool (uploads resume automatically)

Silent install
--------------
  OTSecurityCollector-Setup-x.y.z.exe /VERYSILENT /URL=https://console.example.com /TOKEN=otc_xxx
