# Fast signed production build for HackTrack (Windows NSIS installer + updater .sig).
$ErrorActionPreference = "Stop"
$vc = "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.39.33519"
$sdk = "C:\Program Files (x86)\Windows Kits\10"
$ver = "10.0.22000.0"

$env:PATH = "$vc\bin\Hostx64\x64;$sdk\bin\$ver\x64;$env:USERPROFILE\.cargo\bin;$env:APPDATA\fnm\aliases\default;$env:PATH"
$env:LIB = "$vc\lib\x64;$sdk\Lib\$ver\ucrt\x64;$sdk\Lib\$ver\um\x64"
$env:INCLUDE = "$vc\include;$sdk\Include\$ver\ucrt;$sdk\Include\$ver\um;$sdk\Include\$ver\shared"

$keyPath = "C:\Users\zinke\.gemini\antigravity\scratch\hacktrack-updater.key"
if ((Test-Path $keyPath) -and (-not $env:TAURI_SIGNING_PRIVATE_KEY)) {
    $env:TAURI_SIGNING_PRIVATE_KEY = $keyPath
}

Set-Location (Split-Path $PSScriptRoot -Parent)
pnpm tauri build
