; Pahuna offline edition: Windows installer (Inno Setup 6). Built by scripts/package.mjs when ISCC.exe is installed:
;   ISCC /DVersion=0.1.0 /DSource=..\release\Pahuna /DRedist=vc_redist.x64.exe /O..\release pahuna.iss  ->  Pahuna-Setup-0.1.0.exe
;
; One installer for every hotel PC. It asks what this computer is for:
;
;   Main computer (64-bit Windows 10 or 11; one per hotel). It keeps the hotel's data:
;     1. installs Microsoft's Visual C++ runtime if this PC doesn't have it (PostgreSQL needs it)
;     2. copies the signed release folder (pahuna.exe, PostgreSQL, manifest.json) to C:\Program Files\Pahuna
;     3. first install only: asks for the activation key and activates (needs internet once)
;     4. starts Pahuna with Windows (a scheduled task running as SYSTEM, so no one has to sign in to Windows)
;     5. lets phones and counter computers on the hotel network reach port 8080 (private networks only)
;     6. puts "Pahuna" on the desktop and in Start, opening http://localhost:8080
;
;   Counter computer (any Windows 10 or 11, 32-bit too). It opens Pahuna from the main computer: nothing runs on it,
;   it only gets the "Pahuna" shortcuts to http://<main computer>:8080. A 32-bit Windows can only be a counter computer:
;   the hotel's database (PostgreSQL) has no 32-bit Windows version.
;
; Data stays in C:\ProgramData\Pahuna, also after uninstalling, so a reinstall picks up where it left off.
; USB updates (pahuna.exe update) run this silently; the choice made the first time is kept.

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
; No ArchitecturesAllowed: the setup runs on 32-bit Windows too, where it offers the counter computer only.
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=Pahuna-Setup-{#Version}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile=pahuna.ico
WizardSmallImageFile=wizard-small.bmp
UninstallDisplayIcon={app}\pahuna.ico
CloseApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
WindowsVersionNotSupported=Pahuna needs Windows 10 or Windows 11. This computer has an older Windows.%n%nPlease update Windows, or open Pahuna on this computer's browser from the hotel's main Pahuna computer. Cynatech can help: +91 94111 34142.

; 1.4.3: an update first removes the old screens and migrations. Their file names change with each build, so files
; left behind by the previous version made Pahuna's own file check refuse to start ("file_added: web/assets/...").
; Data lives in C:\ProgramData\Pahuna and is never touched here.
[InstallDelete]
Type: filesandordirs; Name: "{app}\web"; Check: IsMain
Type: filesandordirs; Name: "{app}\migrations"; Check: IsMain

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: IsMain
Source: "{#Source}\pahuna.ico"; DestDir: "{app}"; Flags: ignoreversion; Check: not IsMain
Source: "{#Source}\starting.html"; DestDir: "{app}"; Flags: ignoreversion; Check: not IsMain
#ifdef Redist
Source: "{#Redist}"; DestDir: "{tmp}"; DestName: "vc_redist.x64.exe"; Flags: deleteafterinstall; Check: IsMain and NeedsVCRedist
#endif

[Icons]
; Pahuna opens in its own window (Edge's app mode: no address bar or tabs, its own taskbar icon), or the browser without Edge.
; The window first shows starting.html, which waits until Pahuna answers, so nobody sees "can't reach this page".
Name: "{autodesktop}\Pahuna"; Filename: "{code:OpenerExe}"; Parameters: "{code:OpenerArgs}"; IconFilename: "{app}\pahuna.ico"
Name: "{autoprograms}\Pahuna"; Filename: "{code:OpenerExe}"; Parameters: "{code:OpenerArgs}"; IconFilename: "{app}\pahuna.ico"

[Run]
#ifdef Redist
Filename: "{tmp}\vc_redist.x64.exe"; Parameters: "/install /quiet /norestart"; StatusMsg: "Installing the Microsoft Visual C++ runtime that Pahuna's database needs..."; Flags: runhidden waituntilterminated; Check: IsMain and NeedsVCRedist
#endif
; The "Pahuna" startup task is created and started in [Code] (StartPahuna), after activation.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Pahuna"""; Flags: runhidden; Check: IsMain
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Pahuna"" dir=in action=allow protocol=TCP localport=8080 profile=private program=""{app}\pahuna.exe"""; Flags: runhidden; Check: IsMain
Filename: "{code:OpenerExe}"; Parameters: "{code:OpenerArgs}"; Description: "Open Pahuna"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{sys}\schtasks.exe"; Parameters: "/End /TN ""Pahuna"""; Flags: runhidden; RunOnceId: "EndTask"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM pahuna.exe"; Flags: runhidden; RunOnceId: "Kill"
; The database runs on its own (started by pg_ctl), so it is stopped too. The data stays in C:\ProgramData\Pahuna.
Filename: "{app}\pgsql\bin\pg_ctl.exe"; Parameters: "stop -D ""{commonappdata}\Pahuna\db"" -m fast -w -t 60"; Flags: runhidden; RunOnceId: "StopDb"; Check: IsMain
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /F /TN ""Pahuna"""; Flags: runhidden; RunOnceId: "DeleteTask"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Pahuna"""; Flags: runhidden; RunOnceId: "Firewall"

[Code]
var
  RolePage: TInputOptionWizardPage;
  AddressPage: TInputQueryWizardPage;
  KeyPage: TInputQueryWizardPage;

{ The main computer keeps the data; it needs 64-bit Windows (x64, or ARM64 running x64 programs). }
function IsMain(): Boolean;
begin
  Result := Is64BitInstallMode and (RolePage.SelectedValueIndex = 0);
end;

function Activated(): Boolean;
begin
  Result := FileExists(ExpandConstant('{commonappdata}\Pahuna\licence.json'));
end;

{ Microsoft's Visual C++ 2015-2022 runtime, x64, recent enough for PostgreSQL 16 (14.30 or later). }
function NeedsVCRedist(): Boolean;
var
  Installed, Minor: Cardinal;
begin
  Result := True;
  if RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', Installed) and (Installed = 1) and
     RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Minor', Minor) and (Minor >= 30) then
    Result := False;
end;

{ "192.168.1.20", "http://pc-name:8080/" or "PC-NAME" -> "192.168.1.20:8080" (the port is added when missing). }
function CleanAddress(A: String): String;
var
  P: Integer;
begin
  A := Trim(A);
  if Pos('://', A) > 0 then A := Copy(A, Pos('://', A) + 3, Length(A));
  P := Pos('/', A);
  if P > 0 then A := Copy(A, 1, P - 1);
  if (A <> '') and (Pos(':', A) = 0) then A := A + ':8080';
  Result := A;
end;

function PahunaUrl(Param: String): String;
begin
  if IsMain() then Result := 'http://localhost:8080'
  else Result := 'http://' + CleanAddress(AddressPage.Values[0]);
end;

{ Microsoft Edge (part of Windows 10 and 11), or '' when it isn't there. }
function EdgePath(): String;
var
  Key: String;
begin
  Key := 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe';
  Result := '';
  if not RegQueryStringValue(HKLM, Key, '', Result) then
    if not RegQueryStringValue(HKCU, Key, '', Result) then
      Result := ExpandConstant('{commonpf32}\Microsoft\Edge\Application\msedge.exe');
  Result := RemoveQuotes(Result);
  if not FileExists(Result) then Result := '';
end;

{ Shortcuts open Pahuna as an app window with Edge (--app), or the address in the usual browser without Edge. }
function OpenerExe(Param: String): String;
begin
  Result := EdgePath();
  if Result = '' then Result := PahunaUrl('');
end;

{ The waiting page as a file:/// address (starting.html: "Pahuna is starting..." until Pahuna answers, then Pahuna itself). }
function StartingPage(): String;
begin
  Result := ExpandConstant('{app}\starting.html');
  StringChangeEx(Result, '\', '/', True);
  StringChangeEx(Result, ' ', '%20', True);
  Result := 'file:///' + Result + '?u=' + PahunaUrl('');
end;

function OpenerArgs(Param: String): String;
begin
  if EdgePath() <> '' then Result := '--app=' + StartingPage() else Result := '';
end;

procedure InitializeWizard();
begin
  RolePage := CreateInputOptionPage(wpWelcome, 'What is this computer for?',
    'Pahuna keeps the hotel''s data on one main computer. Other computers open it over the hotel''s network.',
    'Choose one:', True, False);
  RolePage.Add('Main computer: keeps the hotel''s data. Install this on one computer only.');
  RolePage.Add('Counter computer: opens Pahuna from the main computer (reception, restaurant counter, office).');
  if Is64BitInstallMode then
    RolePage.SelectedValueIndex := StrToIntDef(GetPreviousData('Role', '0'), 0)
  else
  begin
    { 32-bit Windows: the database can't run here, so this can only be a counter computer. }
    RolePage.CheckListBox.ItemEnabled[0] := False;
    RolePage.SelectedValueIndex := 1;
    RolePage.SubCaptionLabel.Caption := 'This computer has 32-bit Windows, so it can be a counter computer. The main computer needs 64-bit Windows 10 or 11.';
  end;

  AddressPage := CreateInputQueryPage(RolePage.ID, 'The main computer',
    'Where is Pahuna running? This computer will open it from there.',
    'On the main computer, Pahuna shows its address under Admin → Staff & access → Pair phone (for example 192.168.1.20:8080). ' +
    'Both computers must be on the same network.');
  AddressPage.Add('Main computer''s address:', False);
  AddressPage.Values[0] := GetPreviousData('MainAddress', '');

  KeyPage := CreateInputQueryPage(wpReady, 'Activation key',
    'Enter the key Cynatech sent you. This computer needs the internet once, for activation.',
    'The key looks like PHN-XXXX-XXXX-XXXX-XXXX. It works on one computer only.');
  KeyPage.Add('Activation key:', False);
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Role', IntToStr(RolePage.SelectedValueIndex));
  SetPreviousData(PreviousDataKey, 'MainAddress', AddressPage.Values[0]);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = KeyPage.ID) and (not IsMain() or Activated())) or ((PageID = AddressPage.ID) and IsMain());
end;

{ An update: stop the running copy first so its files can be replaced. The database is crash-safe. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  if IsMain() then
  begin
    Exec(ExpandConstant('{sys}\schtasks.exe'), '/End /TN "Pahuna"', '', SW_HIDE, ewWaitUntilTerminated, Code);
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM pahuna.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
    { The database runs on its own (pg_ctl), so stop it too, or its files can't be replaced. }
    if FileExists(ExpandConstant('{app}\pgsql\bin\pg_ctl.exe')) then
      Exec(ExpandConstant('{app}\pgsql\bin\pg_ctl.exe'), 'stop -D "' + ExpandConstant('{commonappdata}\Pahuna\db') + '" -m fast -w -t 60',
        '', SW_HIDE, ewWaitUntilTerminated, Code);
  end;
  Result := '';
end;

{ The task that runs Pahuna in the background from when Windows starts, before anyone signs in. Made with PowerShell
  because a schtasks.exe task only starts on mains power (a laptop on battery never starts Pahuna) and is stopped after
  3 days. This one runs on battery, never times out, and restarts Pahuna up to 3 times if it stops. }
procedure StartPahuna();
var
  Code: Integer;
  Exe, Dir, Ps: String;
begin
  Exe := ExpandConstant('{app}\pahuna.exe');
  Dir := ExpandConstant('{app}');
  Ps := '$a=New-ScheduledTaskAction -Execute ''' + Exe + ''' -Argument ''start'' -WorkingDirectory ''' + Dir + ''';'
    + '$t=New-ScheduledTaskTrigger -AtStartup;'
    + '$p=New-ScheduledTaskPrincipal -UserId ''SYSTEM'' -LogonType ServiceAccount -RunLevel Highest;'
    + '$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)'
    + ' -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable;'
    + 'Register-ScheduledTask -TaskName ''Pahuna'' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null';
  if (not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' + Ps + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code)) or (Code <> 0) then
    { No PowerShell: the plain task still works on mains power. }
    Exec(ExpandConstant('{sys}\schtasks.exe'), '/Create /F /TN "Pahuna" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "\"' + Exe + '\" start"',
      '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/Run /TN "Pahuna"', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

{ Activation runs after the files are copied, using the installed pahuna.exe; on failure the reason is shown.
  Then Pahuna is started; an update (already activated) only starts it. }
procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Log: String;
  Output: AnsiString;
begin
  if (CurStep <> ssPostInstall) or not IsMain() then Exit;
  if Activated() then
  begin
    StartPahuna();
    Exit;
  end;
  Log := ExpandConstant('{tmp}\activate.txt');
  Exec(ExpandConstant('{cmd}'), '/C ""' + ExpandConstant('{app}\pahuna.exe') + '" activate ' + Trim(KeyPage.Values[0]) + ' > "' + Log + '" 2>&1"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then
  begin
    LoadStringFromFile(Log, Output);
    { Files stay installed; Pahuna won't start until activated, and running setup again asks for the key again. }
    MsgBox('Activation did not work:' + #13#10#13#10 + String(Output) + #13#10 + 'Run this setup again to retry. Nothing is lost.', mbError, MB_OK);
  end
  else StartPahuna();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  K: String;
begin
  Result := True;
  if CurPageID = AddressPage.ID then
  begin
    if CleanAddress(AddressPage.Values[0]) = '' then
    begin
      MsgBox('Type the main computer''s address, for example 192.168.1.20:8080.', mbError, MB_OK);
      Result := False;
    end
    else AddressPage.Values[0] := CleanAddress(AddressPage.Values[0]);
  end;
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
