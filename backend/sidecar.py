"""Sidecar 入口：由 Tauri 壳以子进程方式拉起，或经 PyInstaller 打包成单文件可执行程序。

所有运行参数来自环境变量（由 Tauri 壳注入，不落盘、不在命令行明文出现）：
    AURA_HOST        仅允许回环地址（Settings 校验器强制）
    AURA_PORT        壳分配的空闲端口
    AURA_AUTH_TOKEN  壳生成的 32 字节随机令牌
    AURA_DATA_DIR    数据目录（db / workspace / artifacts / runtime）
"""

from __future__ import annotations

import os
import sys
import threading


def main() -> int:
    import uvicorn

    from app.core.config import get_settings

    settings = get_settings()
    desktop = os.environ.pop("AURA_DESKTOP_PIPE", "") == "1"
    config = uvicorn.Config(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        log_level=settings.log_level.lower(),
        access_log=False,
        timeout_graceful_shutdown=2 if desktop else None,
    )
    server = uvicorn.Server(config)
    if desktop:
        # 桌面壳独占 stdin。正常退出发一个字节，壳意外退出时管道返回 EOF。
        def watch_host() -> None:
            try:
                os.read(sys.stdin.fileno(), 1)
            except OSError:
                pass
            server.should_exit = True

        threading.Thread(target=watch_host, daemon=True).start()
    server.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
