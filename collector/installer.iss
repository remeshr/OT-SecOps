; OT Security Operations Collector — Windows installer (Inno Setup 6)
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define AppName "OT Security Operations Collector"
#define ExeName "ots-collector.exe"

[Setup]
AppId={{6F3B1E2A-8C4D-4E7B-9A51-0F2C7D9E4B13}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=OT Security Operations
VersionInfoVersion={#AppVersion}
DefaultDirName={autopf}\OT Security Operations Collector
DefaultGroupName=OT Security Operations Collector
DisableProgramGroupPage=yes
OutputDir=dist
OutputBaseFilename=OTSecurityCollector-Setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\{#ExeName}
SetupLogging=yes

[Files]
Source: "dist\{#ExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[Dirs]
Name: "{commonappdata}\OTSecurityCollector"; Permissions: system-full admins-full

[Icons]
Name: "{group}\Collector status"; Filename: "{cmd}"; Parameters: "/k ""{app}\{#ExeName}"" status"
Name: "{group}\Collector log"; Filename: "{commonappdata}\OTSecurityCollector\logs\collector.log"
Name: "{group}\Uninstall collector"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\{#ExeName}"; Parameters: "service install"; Flags: runhidden waituntilterminated; StatusMsg: "Registering the Windows service…"
Filename: "{sys}\sc.exe"; Parameters: "start OTSecurityCollector"; Flags: runhidden waituntilterminated; StatusMsg: "Starting the collector…"
Filename: "https://npcap.com/#download"; Description: "Download Npcap (optional — enables passive traffic capture and flow discovery)"; Flags: postinstall shellexec skipifsilent unchecked

[UninstallRun]
Filename: "{app}\{#ExeName}"; Parameters: "service uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"

[UninstallDelete]
Type: filesandordirs; Name: "{commonappdata}\OTSecurityCollector\spool"

[Code]
var
  ConnPage: TInputQueryWizardPage;

function ConfigFile: String;
begin
  Result := ExpandConstant('{commonappdata}\OTSecurityCollector\config.json');
end;

procedure InitializeWizard;
begin
  ConnPage := CreateInputQueryPage(wpSelectDir,
    'Connect to OT Security Operations',
    'Enter the console address and this collector''s enrollment token.',
    'In the console open Integrations > OT Sensors & Collectors > Register collector. ' +
    'Copy the console URL and the one-time token shown there. The collector only makes outbound ' +
    'connections to this address; no inbound ports are opened on this computer.');
  ConnPage.Add('Console URL (for example https://console.company.com or http://10.0.0.5:4000):', False);
  ConnPage.Add('Enrollment token (starts with otc_):', True);
  ConnPage.Values[0] := ExpandConstant('{param:URL|}');
  ConnPage.Values[1] := ExpandConstant('{param:TOKEN|}');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Url, Token: String;
begin
  Result := True;
  if CurPageID = ConnPage.ID then begin
    Url := Trim(ConnPage.Values[0]);
    Token := Trim(ConnPage.Values[1]);
    if (Pos('http://', Lowercase(Url)) <> 1) and (Pos('https://', Lowercase(Url)) <> 1) then begin
      MsgBox('Enter the full console URL starting with https:// (or http:// on a lab network).', mbError, MB_OK);
      Result := False;
    end else if Pos('otc_', Token) <> 1 then begin
      MsgBox('The enrollment token must start with otc_. Generate one in the console under Integrations > OT Sensors & Collectors.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function JsonEscape(S: String): String;
begin
  StringChangeEx(S, '\', '\\', True);
  StringChangeEx(S, '"', '\"', True);
  Result := S;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Json, Url: String;
  Code: Integer;
begin
  if CurStep = ssPostInstall then begin
    Url := Trim(ConnPage.Values[0]);
    while (Length(Url) > 0) and (Url[Length(Url)] = '/') do Delete(Url, Length(Url), 1);
    Json := '{' + #13#10 + '  "serverUrl": "' + JsonEscape(Url) + '",' + #13#10 +
            '  "token": "' + JsonEscape(Trim(ConnPage.Values[1])) + '"' + #13#10 + '}';
    ForceDirectories(ExpandConstant('{commonappdata}\OTSecurityCollector'));
    SaveStringToFile(ConfigFile, Json, False);
    // Restrict the config (contains the token) to SYSTEM and Administrators.
    Exec(ExpandConstant('{sys}\icacls.exe'), '"' + ConfigFile + '" /inheritance:r /grant:r *S-1-5-18:F *S-1-5-32-544:F', '', SW_HIDE, ewWaitUntilTerminated, Code);
    // Verify the connection now so problems surface during setup, not later.
    if Exec(ExpandConstant('{app}\ots-collector.exe'), 'test', '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0) then
      Log('Connection test succeeded')
    else
      MsgBox('The collector was installed, but it could not reach the console with these details yet.' + #13#10 +
             'It will keep retrying automatically. Check the URL, token and firewall, or run "ots-collector test" from the install folder.' + #13#10 +
             'Log: ' + ExpandConstant('{commonappdata}\OTSecurityCollector\logs\collector.log'), mbInformation, MB_OK);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    if MsgBox('Remove the collector configuration and logs as well?', mbConfirmation, MB_YESNO) = IDYES then
      DelTree(ExpandConstant('{commonappdata}\OTSecurityCollector'), True, True, True);
end;
