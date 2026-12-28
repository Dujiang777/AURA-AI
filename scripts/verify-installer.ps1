# 可在构建后独立运行。只校验当前版本，避免上一次构建的文件掩盖缺失产物。
$ErrorActionPreference = "Stop"
$Tauri = Join-Path (Split-Path -Parent $PSScriptRoot) "apps\desktop\src-tauri"
$Config = Get-Content -Raw -LiteralPath (Join-Path $Tauri "tauri.conf.json") | ConvertFrom-Json
$Bundle = Join-Path $Tauri "target\release\bundle"
$Stem = "$($Config.productName)_$($Config.version)_x64"
$Expected = @(
    "nsis\$Stem-setup.exe"
    foreach ($Language in $Config.bundle.windows.wix.language) {
        "msi\$($Stem)_$Language.msi"
    }
)
foreach ($Relative in $Expected) {
    $File = Get-Item -LiteralPath (Join-Path $Bundle $Relative)
    if ($File.Length -le 0) { throw "产物为空 $($File.FullName)" }
    $Digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $File.FullName).Hash.ToLowerInvariant()
    Write-Host "$($File.FullName)  $([math]::Round($File.Length / 1MB, 1)) MiB"
    Write-Host "  SHA-256  $Digest"
}
