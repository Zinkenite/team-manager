# Creates Zinkenite/runetrack on GitHub, sets the updater signing secret,
# pushes main, and publishes the signed v0.2.0 release with latest.json.
$ErrorActionPreference = "Stop"

$gh = "C:\Program Files\GitHub CLI\gh.exe"
$repo = "Zinkenite/team-manager"
$root = Split-Path $PSScriptRoot -Parent
$keyFile = "C:\Users\zinke\.gemini\antigravity\scratch\runetrack-updater.key"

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
$nsisExe = Join-Path $root "src-tauri\target\release\bundle\nsis\Runetrack_0.3.0_x64-setup.exe"
$nsisSig = "$nsisExe.sig"
$msiFile = Join-Path $root "src-tauri\target\release\bundle\msi\Runetrack_0.3.0_x64_en-US.msi"
$msiSig = "$msiFile.sig"

if ((Test-Path $nsisExe) -and (Test-Path $nsisSig)) {
    $sigContent = (Get-Content -Raw $nsisSig).Trim()
    $latestJson = @{
        version   = "0.3.0"
        notes     = "Runetrack v0.3.0 — Multi-board To-Do with editable/deletable columns (Ideas/To Do/In Progress/Done), WebView2-proof pointer drag-and-drop for Tasks & Feedback, simplified Bug descriptions, and Roadmap removed."
        pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        platforms = @{
            "windows-x86_64" = @{
                signature = $sigContent
                url       = "https://github.com/$repo/releases/download/v0.3.0/Runetrack_0.3.0_x64-setup.exe"
            }
        }
    } | ConvertTo-Json -Depth 5

    $latestPath = Join-Path $root "src-tauri\target\release\bundle\latest.json"
    Set-Content -Path $latestPath -Value $latestJson -Encoding UTF8

    & $gh release create v0.3.0 `
        $nsisExe $nsisSig $msiFile $msiSig $latestPath `
        --repo $repo `
        --title "Runetrack v0.3.0" `
        --notes "Multi-board To-Do, working drag-and-drop for Tasks & Feedback, simplified Bug descriptions, and signed auto-updater."
}

Write-Host "Done! Releases page: https://github.com/$repo/releases" -ForegroundColor Green
