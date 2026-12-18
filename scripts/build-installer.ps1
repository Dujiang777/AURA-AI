# AURA AI Windows 安装包一键构建（阶段六）
# 用法：在 AURA-AI 根目录执行  pwsh scripts/build-installer.ps1
# 产物：apps/desktop/src-tauri/target/release/bundle/nsis/*.exe 与 wix/*.msi
#
# 依赖（缺一不可，缺则明确报错并退出，不伪装成功）：
#   1. backend/.venv 已安装依赖 + pip install pyinstaller
#   2. Rust（rustup，MSVC toolchain）
#   3. Visual Studio Build Tools（C++ 工作负载 + Windows SDK）
#   4. WebView2 Runtime（Win11 自带；Win10 需安装 Evergreen）
#   5. Node.js 22+ 且已在 apps/desktop 执行过 npm install

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Failed = @()

function Test-Command($Name) {
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

Write-Host "==> [1/5] 工具链预检" -ForegroundColor Cyan
if (-not (Test-Command "rustc")) {
    $Failed += "缺少 Rust：请安装 rustup（https://rustup.rs）并选择 MSVC toolchain"
} else {
    $Triple = (rustc -vV | Select-String "host:").ToString().Split(" ")[-1]
    Write-Host "    rustc host = $Triple"
    if ($Triple -notlike "*-pc-windows-msvc") {
        $Failed += "Rust host 三元组应为 *-pc-windows-msvc，当前为 $Triple（Tauri Windows 打包需要 MSVC）"
    }
}
if (-not (Test-Command "cargo")) { $Failed += "缺少 cargo" }

$VsWhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $VsWhere)) {
    $Failed += "缺少 vswhere / Visual Studio Build Tools（C++ 工作负载 + Windows SDK）"
} else {
    $VsPath = & $VsWhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (-not $VsPath) {
        $Failed += "已装 VS 但未找到 C++ 工作负载（Microsoft.VisualStudio.Component.VC.Tools.x86.x64）"
    } else {
        Write-Host "    VS Build Tools: $VsPath"
    }
}

if (-not (Test-Command "node")) { $Failed += "缺少 Node.js" }
$Py = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $Py)) { $Failed += "缺少后端虚拟环境：$Py" }

if ($Failed.Count -gt 0) {
    Write-Host ""
    Write-Host "工具链预检未通过，无法编译安装包（脚本不会伪造产物）：" -ForegroundColor Red
    $Failed | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
    Write-Host ""
    Write-Host "可先单独验证 sidecar：pwsh scripts/build-sidecar.ps1（仅需 Python venv + PyInstaller）" -ForegroundColor Cyan
    exit 1
}

Write-Host "==> [2/5] 构建 PyInstaller sidecar" -ForegroundColor Cyan
& (Join-Path $PSScriptRoot "build-sidecar.ps1")
if ($LASTEXITCODE -ne 0) { throw "sidecar 构建失败" }

$Triple = (rustc -vV | Select-String "host:").ToString().Split(" ")[-1]
$SidecarExe = Join-Path $Root "apps\desktop\src-tauri\binaries\aura-backend-$Triple.exe"
if (-not (Test-Path $SidecarExe)) { throw "sidecar 产物缺失：$SidecarExe" }
$SidecarMB = [math]::Round((Get-Item $SidecarExe).Length / 1MB, 1)
Write-Host "    sidecar: $SidecarExe - ${SidecarMB} MB"

Write-Host "==> [3/5] 构建前端" -ForegroundColor Cyan
Push-Location (Join-Path $Root "apps\desktop")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "前端构建失败" }
} finally {
    Pop-Location
}

Write-Host "==> [4/5] tauri build（NSIS + MSI）" -ForegroundColor Cyan
Push-Location (Join-Path $Root "apps\desktop")
try {
    npm run tauri build
    if ($LASTEXITCODE -ne 0) { throw "tauri build 失败" }
} finally {
    Pop-Location
}

Write-Host "==> [5/5] 产物校验" -ForegroundColor Cyan
$Bundle = Join-Path $Root "apps\desktop\src-tauri\target\release\bundle"
$Nsis = Get-ChildItem -Path (Join-Path $Bundle "nsis") -Filter "*.exe" -ErrorAction SilentlyContinue
$Msi = Get-ChildItem -Path (Join-Path $Bundle "wix") -Filter "*.msi" -ErrorAction SilentlyContinue
if (-not $Nsis) { throw "未找到 NSIS 安装包：$Bundle\nsis" }
if (-not $Msi) { throw "未找到 MSI 安装包：$Bundle\wix" }

Write-Host ""
Write-Host "构建成功：" -ForegroundColor Green
foreach ($f in $Nsis) {
    $mb = [math]::Round($f.Length / 1MB, 1)
    Write-Host "  NSIS: $($f.FullName) - ${mb} MB"
}
foreach ($f in $Msi) {
    $mb = [math]::Round($f.Length / 1MB, 1)
    Write-Host "  MSI : $($f.FullName) - ${mb} MB"
}
Write-Host ""
Write-Host "手动验收：安装后首次启动应出现向导（欢迎 → 环境检查 → 配置模型 → 完成）；/healthz 返回 status=ok。"
