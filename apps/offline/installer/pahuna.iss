; Pahuna offline edition: Windows installer (Inno Setup 6). Built by scripts/package.mjs when ISCC.exe is installed:
;   ISCC /DVersion=0.1.0 /DSource=..\release\Pahuna /O..\release pahuna.iss   ->  Pahuna-Setup-0.1.0.exe
;
; What it does on the hotel's PC:
;   1. copies the signed release folder (pahuna.exe, PostgreSQL, manifest.json) to C:\Program Files\Pahuna
;   2. first install only: asks for the activation key and activates (needs internet once)
;   3. starts Pahuna with Windows (a scheduled task running as SYSTEM, so no one has to sign in to Windows)
;   4. lets phones on the hotel Wi-Fi reach port 8080 (private networks only)
;   5. puts "Pahuna" on the desktop, which opens http://localhost:8080
; Data stays in C:\ProgramData\Pahuna, also after uninstalling, so a reinstall picks up where it left off.

#ifndef Version
  #define Version "0.0.0"
#endif
#ifndef Source
  #define Source "..\release\Pahuna"
#endif

[Setup]
AppId={{6B0C3E52-8F4A-4C1B-9E0D-5A7A1C2F9D41}
AppName=Pahuna
AppVersion={#Version}
AppVerName=Pahuna {#Version}
AppPublisher=Cynatech
AppPublisherURL=https://pahuna.cynatech.in
AppSupportURL=https://pahuna.cynatech.in
DefaultDirName={autopf}\Pahuna
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=Pahuna-Setup-{#Version}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\pahuna.exe
CloseApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\Pahuna"; Filename: "http://localhost:8080"; IconFilename: "{app}\pahuna.exe"

[Run]
Filename: "{sys}\schtasks.exe"; Parameters: "/Create /F /TN ""Pahuna"" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR ""\""{app}\pahuna.exe\"" start"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Pahuna"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Pahuna"" dir=in action=allow protocol=TCP localport=8080 profile=private program=""{app}\pahuna.exe"""; Flags: runhidden
Filename: "{sys}\schtasks.exe"; Parameters: "/Run /TN ""Pahuna"""; Flags: runhidden
Filename: "http://localhost:8080"; Description: "Open Pahuna"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "{sys}\schtasks.exe"; Parameters: "/End /TN ""Pahuna"""; Flags: runhidden; RunOnceId: "EndTask"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM pahuna.exe"; Flags: runhidden; RunOnceId: "Kill"
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /F /TN ""Pahuna"""; Flags: runhidden; RunOnceId: "DeleteTask"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Pahuna"""; Flags: runhidden; RunOnceId: "Firewall"

[Code]
var
  KeyPage: TInputQueryWizardPage;

function Activated(): Boolean;
begin
  Result := FileExists(ExpandConstant('{commonappdata}\Pahuna\licence.json'));
end;

procedure InitializeWizard();
begin
  KeyPage := CreateInputQueryPage(wpReady, 'Activation key',
    'Enter the key Cynatech sent you. This computer needs the internet once, for activation.',
    'The key looks like PHN-XXXX-XXXX-XXXX-XXXX. It works on one computer only.');
  KeyPage.Add('Activation key:', False);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = KeyPage.ID) and Activated();
end;

{ An update: stop the running copy first so its files can be replaced. The database is crash-safe. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/End /TN "Pahuna"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM pahuna.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;

{ Activation runs after the files are copied, using the installed pahuna.exe; on failure the reason is shown. }
procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Log: String;
  Output: AnsiString;
begin
  if (CurStep <> ssPostInstall) or Activated() then Exit;
  Log := ExpandConstant('{tmp}\activate.txt');
  Exec(ExpandConstant('{cmd}'), '/C ""' + ExpandConstant('{app}\pahuna.exe') + '" activate ' + Trim(KeyPage.Values[0]) + ' > "' + Log + '" 2>&1"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then
  begin
    LoadStringFromFile(Log, Output);
    { Files stay installed; Pahuna won't start until activated, and running setup again asks for the key again. }
    MsgBox('Activation did not work:' + #13#10#13#10 + String(Output) + #13#10 + 'Run this setup again to retry. Nothing is lost.', mbError, MB_OK);
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  K: String;
begin
  Result := True;
  if CurPageID = KeyPage.ID then
  begin
    K := Uppercase(Trim(KeyPage.Values[0]));
    if (Length(K) <> 23) or (Copy(K, 1, 4) <> 'PHN-') then
    begin
      MsgBox('That doesn''t look like a Pahuna key (PHN-XXXX-XXXX-XXXX-XXXX). Check it and try again.', mbError, MB_OK);
      Result := False;
    end
    else KeyPage.Values[0] := K;
  end;
end;
