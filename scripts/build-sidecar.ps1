# 构建后端 sidecar（供 Tauri 壳以 externalBin 方式打包）
# 用法：在 AURA-AI 根目录执行  pwsh scripts/build-sidecar.ps1
# 依赖：backend/.venv 已安装依赖 + pip install pyinstaller
# 注意：本脚本产物为 Windows 可执行文件，需与 Tauri 构建在同一目标平台执行；
#       本机无 Rust 工具链，完整安装包构建需在具备 Rust + VS Build Tools 的环境完成（见 docs/DEVELOPMENT.md）。

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Py = Join-Path $Backend ".venv\Scripts\python.exe"
$BinDir = Join-Path $Root "apps\desktop\src-tauri\binaries"

if (-not (Test-Path $Py)) { throw "未找到后端虚拟环境：$Py" }
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# 目标三元组：Tauri externalBin 要求文件名带目标三元组后缀
$Triple = if (Get-Command rustc -ErrorAction SilentlyContinue) { & rustc --print host-tuple 2>$null }
if (-not $Triple) { $Triple = "x86_64-pc-windows-msvc" }
$Name = "aura-backend-$Triple"

& $Py -m PyInstaller --noconfirm --clean --onefile `
    --name $Name `
    --distpath $BinDir `
    --workpath (Join-Path $Root ".build\pyinstaller") `
    --specpath (Join-Path $Root ".build\pyinstaller") `
    --paths $Backend `
    --collect-all uvicorn `
    --collect-all sqlalchemy `
    --collect-all alembic `
    --collect-all aiosqlite `
    --collect-data jsonschema_specifications `
    --collect-data jsonschema `
    --collect-data pptx `
    --collect-data docx `
    --hidden-import app.main `
    --add-data "$Backend\alembic.ini;." `
    --add-data "$Backend\migrations;migrations" `
    (Join-Path $Backend "sidecar.py")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller 构建失败（exit $LASTEXITCODE）" }

$Exe = Join-Path $BinDir "$Name.exe"
if (-not (Test-Path $Exe)) { throw "未生成 sidecar：$Exe" }
Write-Host "sidecar 产物：$Exe ($([math]::Round((Get-Item $Exe).Length / 1MB, 1)) MB)"
Write-Host "检查清单：启动后访问 /healthz 应返回 {`"status`":`"ok`"}；首次启动能自动执行 alembic upgrade。"
