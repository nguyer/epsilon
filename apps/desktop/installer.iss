[Setup]
AppId=stream.opendev.epsilon.desktop
AppName=Epsilon
AppVersion={#ReleaseVersion}
AppVerName=Epsilon {#ReleaseVersion}
VersionInfoVersion={#NumericVersion}
VersionInfoProductVersion={#NumericVersion}
AppPublisher=Epsilon
DefaultDirName={localappdata}\Programs\Epsilon
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
DisableWelcomePage=no
WizardStyle=modern
SetupIconFile=dist\Epsilon.ico
UninstallDisplayIcon={app}\Epsilon.exe
OutputDir=dist
OutputBaseFilename=Epsilon-{#ReleaseVersion}-Windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "dist\Epsilon-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\..\LICENSE"; DestDir: "{app}"; DestName: "Epsilon-LICENSE.txt"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Epsilon"; Filename: "{app}\Epsilon.exe"
Name: "{userdesktop}\Epsilon"; Filename: "{app}\Epsilon.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Epsilon.exe"; Description: "{cm:LaunchProgram,Epsilon}"; Flags: nowait postinstall skipifsilent
