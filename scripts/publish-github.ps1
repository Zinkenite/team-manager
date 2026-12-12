# Creates Zinkenite/hacktrack on GitHub, sets the updater signing secret,
# pushes main, and publishes the signed v0.2.0 release with latest.json.
$ErrorActionPreference = "Stop"

$gh = "C:\Program Files\GitHub CLI\gh.exe"
$repo = "Zinkenite/team-manager"
$root = Split-Path $PSScriptRoot -Parent
$keyFile = "C:\Users\zinke\.gemini\antigravity\scratch\hacktrack-updater.key"

Set-Location $root

# 1. Verify GitHub login
& $gh auth status
if ($LASTEXITCODE -ne 0) {
    Write-Host "Logging into GitHub CLI..." -ForegroundColor Cyan
    & $gh auth login --web --git-protocol https
}

# 2. Create public repo if it doesn't exist yet (public enables unauthenticated Tauri auto-updates)
$exists = $false
& $gh repo view $repo *> $null
if ($LASTEXITCODE -eq 0) { $exists = $true }

if (-not $exists) {
    & $gh repo create $repo --public --source . --remote origin --push --description "Standalone game dev team management & automatic Godot/Blender activity tracker"
} else {
    git remote remove origin 2>$null
    git remote add origin "https://github.com/$repo.git"
    git push -u origin main
}

# 3. Upload Tauri updater private key to GitHub Actions secrets for automated future releases
if (Test-Path $keyFile) {
    Get-Content -Raw $keyFile | & $gh secret set TAURI_SIGNING_PRIVATE_KEY --repo $repo
    Write-Host "Set TAURI_SIGNING_PRIVATE_KEY secret on $repo" -ForegroundColor Green
}

# 4. Generate latest.json for v0.2.0 auto-updater and publish release
$nsisExe = Join-Path $root "src-tauri\target\release\bundle\nsis\HackTrack_0.5.1_x64-setup.exe"
$nsisSig = "$nsisExe.sig"

if ((Test-Path $nsisExe) -and (Test-Path $nsisSig)) {
    $sigContent = (Get-Content -Raw $nsisSig).Trim()
    $latestJson = @{
        version   = "0.5.1"
        notes     = "HackTrack v0.5.1 — Continuous active sessions (5m inactivity cutoff), live Manual Session with 10-min / 15-sec check-in popup, clear Project connected state, owner-only Project Settings, and Windows autostart enabled by default."
        pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        platforms = @{
            "windows-x86_64" = @{
                signature = $sigContent
                url       = "https://github.com/$repo/releases/download/v0.5.1/HackTrack_0.5.1_x64-setup.exe"
            }
        }
    } | ConvertTo-Json -Depth 5

    $latestPath = Join-Path $root "src-tauri\target\release\bundle\latest.json"
    [System.IO.File]::WriteAllText($latestPath, $latestJson, (New-Object System.Text.UTF8Encoding $false))

    & $gh release create v0.5.1 `
        $nsisExe $nsisSig $latestPath `
        --repo $repo `
        --title "HackTrack v0.5.1" `
        --notes "HackTrack v0.5.1 — Continuous sessions, live Manual Session with 10-min check-in popup, Project Settings, and signed auto-updater."
}

Write-Host "Done! Releases page: https://github.com/$repo/releases" -ForegroundColor Green
