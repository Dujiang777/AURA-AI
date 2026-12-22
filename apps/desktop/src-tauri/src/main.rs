// AURA AI 桌面壳（Tauri 2）
// 职责边界（安全设计，见 docs/SECURITY.md）：
//   1. 启动时生成 32 字节随机令牌（CSPRNG）与随机空闲端口，经环境变量注入后端；
//   2. 以 sidecar 方式拉起 Python 后端（FastAPI），后端只监听 127.0.0.1；
//   3. 经 IPC 命令 `get_runtime_info` 向前端交付 { port, token }，页面脚本不落盘令牌；
//   4. 应用退出时终止后端进程。
// 前端没有 shell / fs 权限：capabilities/default.json 只授予 core:default。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpListener;
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{Manager, RunEvent, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// sidecar 名称：对应 tauri.conf.json 的 bundle.externalBin = ["binaries/aura-backend"]
/// 实际文件由 scripts/build-sidecar.ps1 生成：binaries/aura-backend-<target-triple>.exe
const BACKEND_SIDECAR: &str = "aura-backend";
const LOOPBACK: &str = "127.0.0.1";

struct BackendState {
    port: u16,
    token: String,
    child: Mutex<Option<(CommandChild, mpsc::Receiver<()>)>>,
}

#[derive(Serialize)]
struct RuntimeInfo {
    port: u16,
    token: String,
}

#[tauri::command]
fn get_runtime_info(state: State<'_, BackendState>) -> RuntimeInfo {
    RuntimeInfo {
        port: state.port,
        token: state.token.clone(),
    }
}

/// 32 字节 = 256 bit 熵，十六进制展开为 64 字符令牌
fn random_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).expect("系统 CSPRNG 不可用，拒绝以弱令牌启动");
    use std::fmt::Write as _;
    let mut out = String::with_capacity(64);
    for b in buf {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// 向操作系统要一个当前空闲的回环端口；释放后由后端立即绑定（极小概率竞争，后端绑定失败即退出）
fn pick_free_port() -> u16 {
    TcpListener::bind((LOOPBACK, 0))
        .and_then(|l| l.local_addr())
        .map(|addr| addr.port())
        .expect("无法在 127.0.0.1 上分配空闲端口")
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![get_runtime_info])
        .setup(|app| {
            let handle = app.handle();

            // 数据目录固定在系统的应用本地数据目录，后端据此创建 db / workspace / artifacts / runtime
            let data_dir = handle.path().app_local_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let data_dir_str = data_dir.to_string_lossy().into_owned();

            let port = pick_free_port();
            let token = random_token();

            let command = handle
                .shell()
                .sidecar(BACKEND_SIDECAR)
                .map_err(|e| format!("未找到后端 sidecar `{BACKEND_SIDECAR}`（请先执行 scripts/build-sidecar.ps1）：{e}"))?;

            let (mut rx, child) = command
                .set_process_group(true)
                .env("AURA_DESKTOP_PIPE", "1")
                .env("AURA_HOST", LOOPBACK)
                .env("AURA_PORT", port.to_string())
                .env("AURA_AUTH_TOKEN", &token)
                .env("AURA_DATA_DIR", &data_dir_str)
                .spawn()
                .map_err(|e| format!("启动本地后端失败：{e}"))?;

            // 持续排空子进程输出，避免管道写满阻塞后端；日志带前缀以便定位
            let (terminated, stopped) = mpsc::channel();
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(bytes) => {
                            println!("[aura-backend] {}", String::from_utf8_lossy(&bytes));
                        }
                        CommandEvent::Stderr(bytes) => {
                            eprintln!("[aura-backend] {}", String::from_utf8_lossy(&bytes));
                        }
                        CommandEvent::Error(err) => eprintln!("[aura-backend] error: {err}"),
                        CommandEvent::Terminated(payload) => {
                            let _ = terminated.send(());
                            eprintln!("[aura-backend] exited: {:?}", payload.code);
                        }
                        _ => {}
                    }
                }
            });

            app.manage(BackendState {
                port,
                token,
                child: Mutex::new(Some((child, stopped))),
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("构建 AURA 桌面应用上下文失败（检查 tauri.conf.json 与图标）")
        .run(|app_handle, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<BackendState>() {
                    if let Ok(mut guard) = state.child.lock() {
                        if let Some((mut child, stopped)) = guard.take() {
                            // 先让 Uvicorn 关闭数据库、PyInstaller 清理解压目录。超时才结束整个进程组。
                            let _ = child.write(b"\n");
                            if stopped.recv_timeout(Duration::from_secs(5)).is_err() {
                                let _ = child.kill();
                            }
                        }
                    }
                }
            }
        });
}
