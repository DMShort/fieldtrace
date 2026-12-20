; Fieldtrace for Windows — Inno Setup script.
; Built by .github/workflows/windows-app.yml from the staged folder build\stage:
;   fieldtrace.exe, fieldtrace.ico, pgsql\, server\
; Compile: iscc /DAppVersion=1.2.3 desktop\installer.iss

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#define Stage "..\build\stage"

[Setup]
AppId={{6C1F3A52-6B0E-4C3B-9E3D-2D7F1A8B4E10}
AppName=Fieldtrace
AppVersion={#AppVersion}
AppPublisher=DS Technical
AppPublisherURL=https://fieldtrace-32d.pages.dev/welcome
DefaultDirName={autopf}\Fieldtrace
DefaultGroupName=Fieldtrace
DisableProgramGroupPage=yes
OutputDir=..\build\out
OutputBaseFilename=Fieldtrace-Setup-{#AppVersion}
SetupIconFile=fieldtrace.ico
UninstallDisplayIcon={app}\fieldtrace.ico
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
PrivilegesRequired=admin
WizardStyle=modern
; Closes a running Fieldtrace (and its database) before updating files.
CloseApplications=force
RestartApplications=no

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Dirs]
; Data lives outside the program folder so updates and uninstalls never touch it.
Name: "{commonappdata}\Fieldtrace"; Permissions: users-modify
Name: "{commonappdata}\Fieldtrace\backups"; Permissions: users-modify

[Icons]
Name: "{group}\Fieldtrace"; Filename: "{app}\fieldtrace.exe"; Parameters: """{app}\server\desktop\launcher.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\fieldtrace.ico"
Name: "{group}\Fieldtrace backups"; Filename: "{commonappdata}\Fieldtrace\backups"
Name: "{group}\Back up Fieldtrace now"; Filename: "{app}\fieldtrace.exe"; Parameters: """{app}\server\desktop\launcher.mjs"" --backup-now"; WorkingDir: "{app}"; IconFilename: "{app}\fieldtrace.ico"
Name: "{autodesktop}\Fieldtrace"; Filename: "{app}\fieldtrace.exe"; Parameters: """{app}\server\desktop\launcher.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\fieldtrace.ico"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Put a Fieldtrace icon on the desktop"; GroupDescription: "Shortcuts:"

[Run]
Filename: "{app}\fieldtrace.exe"; Parameters: """{app}\server\desktop\launcher.mjs"""; WorkingDir: "{app}"; Description: "Open Fieldtrace now"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallDelete]
Type: filesandordirs; Name: "{app}\server"

[Messages]
FinishedLabel=Fieldtrace is installed. Your records are kept in C:\ProgramData\Fieldtrace — uninstalling never deletes them.
