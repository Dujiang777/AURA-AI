# AURA AI 本地账户

## 在现有 Windows 开发环境启用

后端启动时自动执行 Alembic 0006。旧进程不会热加载新接口。先等本地任务结束，在原启动终端用 Ctrl+C 关闭旧服务。在 AURA-AI 项目目录用两个 PowerShell 窗口分别启动。保留原来的 AURA_DATA_DIR。不要让两个后端同时管理同一个工作区。

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

```powershell
Set-Location apps/desktop
npm.cmd install
npm.cmd run dev
```

在工作台左下角选择「未登录用户 → 创建账号」。首个账号为 Super Admin，之后自行注册默认为 Member。无需邮箱。注册、修改和重置密码时均可使用 8–128 个字符，不能全部为空白。已有密码继续有效。注册完成时请单独保存一次性恢复码。忘记密码时用用户名及恢复码重置，重置后请在「安全与隐私」生成新码。密码恢复不会取消 MFA。保留好验证器，尤其是唯一管理员的验证器。

## 身份与数据范围

- 未登录可继续使用原有本地工作台。账户仅属于当前本地数据库，不自动创建云端身份，不上传工作区。组织、分组和邀请只在这一安装的数据目录内生效。
- 现有工作区共用对话、任务、文件及模型配置。账户之间没有操作系统级隔离。保密资料应存放在独立系统用户和数据目录中。删除账户不会清除共享资料。
- 用户管理、角色定义、启停账户、团队及项目分配共五项管理权限。内置角色只读，自定义角色可组合权限。不能授予超出自己权限范围的角色或管理自身。移除最后一个可用 Super Admin 会被拒绝。
- 项目默认共享。设置「组织与团队 → 项目访问权限」后，仅该组直接成员与项目管理员可访问项目接口。全量数据操作要求有权访问全部项目。项目权限无法限制操作系统自身的文件访问。
- 账户接口位于 /api/v1/account。沿用原有本地服务 Bearer 验证，另以 X-Aura-Session 绑定用户。独立开发模式原有的 runtime/auth_token 是本地服务启动令牌，仍由原代理读取，请保护好数据目录。生产壳使用注入的启动令牌。
- 密码使用 Argon2id。会话、恢复码和邀请码只在库中保存摘要。未勾选记住时用户会话只放在内存中，服务端最长 12 小时。记住登录使用 IndexedDB 和不可导出的本机 Web Crypto 密钥加密存储，最长 30 天。短会话策略对新登录生效，最长 1 小时。退出会撤销服务端会话。
- MFA 密钥保存在系统凭据库。Passkey 依赖当前窗口支持 WebAuthn 的用户验证及可发现凭证，开发时使用 http://localhost:1420 并保持相同域名。不同域名的凭证不能混用。桌面壳和设备不支持时仍可用密码。
- 邮箱可选，验证后可用作登录名。要启用验证码与邮件通知，为后端配置 AURA_SMTP_HOST、AURA_SMTP_FROM、AURA_SMTP_PORT（默认 465，隐式 TLS），如需认证，再设置 AURA_SMTP_USER。使用系统凭据库保存 SMTP 密码，服务名 AURA-AI，条目 account:smtp。可在 backend 目录运行下列交互式命令，密码不会写入命令历史。

```powershell
.\.venv\Scripts\python.exe -m keyring set AURA-AI account:smtp
```

## 回归验证

- 在 backend 目录运行 `.\.venv\Scripts\python.exe -m pytest -q`。
- 在 apps/desktop 目录运行 `npm.cmd run typecheck` 和 `npm.cmd run build`。
- 从仓库根目录运行 `node scripts/test-accounts.cjs`。需要 Chrome、Node 可解析的 playwright-core、Python 测试依赖和可用的 15421、18765 端口。脚本构建独立预览，使用全新测试库、内存凭据库和虚拟 WebAuthn 设备，在 .selftest 下输出验收截图。
