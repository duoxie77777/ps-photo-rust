# PS Photo 开发与发版指南

面向本仓库（Tauri v2 + React + Vite + pnpm）的运行、打包、发版与自动更新说明。

- 仓库：`https://github.com/duoxie77777/ps-photo-rust`
- 应用标识：`com.tencent.ps-photo`
- 安装包格式：NSIS（Windows，支持静默更新）
- 自动更新清单：`https://github.com/duoxie77777/ps-photo-rust/releases/latest/download/latest.json`

---

## 一、环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | 20 及以上 | CI 使用 20 |
| pnpm | 9 | `npm i -g pnpm@9` |
| Rust | stable | `rustup default stable` |
| MSVC 生成工具 | 2019/2022 | Windows 下编译 Rust 必需 |
| WebView2 | 系统自带 | Win10/11 默认已装 |

首次 `pnpm install` 会拉取前端依赖，首次 `cargo build` 会下载 Rust crate（较慢，属正常）。

---

## 二、本地运行

### 1. 纯前端调试（不起桌面壳）

```powershell
pnpm install
pnpm dev
```

浏览器打开 `http://localhost:1420`。

注意：浏览器环境没有 Tauri IPC，「检查更新」按钮只会提示“浏览器预览环境不支持自动更新”，**导出图片也无法保存**，只适合调 UI。

### 2. 桌面端调试（推荐）

```powershell
pnpm tauri dev
```

会启动真实窗口（Tauri + WebView2），导出、自动更新、文件对话框都可正常使用。改前端代码有热更新，改 Rust 代码会自动重新编译。

---

## 三、本地打包

打包会同时生成**安装包**和**更新包**，后者需要私钥签名，因此必须先设置签名环境变量，否则报错：

```
Signing updater artifacts requires the private key
```

### 1. 设置签名变量（当前 PowerShell 会话有效）

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "$HOME\.tauri\ps-photo.key"
# 如果生成密钥时设置过密码：
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "你的密码"
```

也可以只给路径（私钥文件路径方式）：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY_PATH = "$HOME\.tauri\ps-photo.key"
```

### 2. 执行打包

```powershell
pnpm tauri build
```

### 3. 产物位置

`src-tauri/target/release/bundle/nsis/` 下：

| 文件 | 用途 |
|---|---|
| `ps-photo_0.1.0_x64-setup.exe` | 安装包，发给用户手动安装 |
| `ps-photo_0.1.0_x64-setup.nsis.zip` | 更新包，自动更新下载的就是它 |
| `ps-photo_0.1.0_x64-setup.nsis.zip.sig` | 更新包签名，校验用 |

CI 会额外生成 `latest.json` 并一起上传到 Release。

---

## 四、自动更新是怎么工作的

### 1. 程序内置的两样东西

在 `src-tauri/tauri.conf.json`：

```json
"plugins": {
  "updater": {
    "endpoints": [
      "https://github.com/duoxie77777/ps-photo-rust/releases/latest/download/latest.json"
    ],
    "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6..."
  }
}
```

- `endpoints`：去哪儿拿版本清单
- `pubkey`：公钥，用来校验更新包没被篡改（私钥在 CI 里）

### 2. 点击「检查更新」后发生什么

```
读取 latest.json → 取 version 与当前版本比较
  → 无新版本：提示"已是最新版本"
  → 有新版：弹窗显示版本号/更新说明
       → 下载 .nsis.zip → 用公钥校验 .sig 签名
            → 校验通过：静默安装 → 提示重启 → 新版本生效
```

界面逻辑在 `src/components/UpdateChecker.tsx`，按钮挂在 `src/components/HeaderBar.tsx` 顶栏右侧。

### 3. latest.json 长什么样（CI 自动生成，无需手写）

```json
{
  "version": "0.1.1",
  "notes": "更新说明",
  "pub_date": "2026-12-09T10:30:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "签名内容",
      "url": "https://github.com/duoxie77777/ps-photo-rust/releases/download/v0.1.1/ps-photo_0.1.1_x64-setup.nsis.zip"
    }
  }
}
```

---

## 五、发版流程（日常最重要）

### 关键规则

1. **版本号必须改三处**，漏一处会导致「更新后版本号没变、一直提示更新」：

| 文件 | 字段 |
|---|---|
| `package.json` | `version` |
| `src-tauri/tauri.conf.json` | `version` |
| `src-tauri/Cargo.toml` | `[package] version` |

2. **只有推 tag 才发版**，普通 push 不会。
3. **tag 名用 `v` + 版本号**，例如 `v0.1.1`。
4. **同一个 tag 不能重复推送**，失败重试要先删 tag。

### 完整步骤

```powershell
# 1. 改完功能后提交
git add -A
git commit -m "feat: xxx"
git push

# 2. 三处版本号改成 0.1.1（可用编辑器改，注意三处一致）
#    package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml

# 3. 提交版本号
git add -A
git commit -m "chore: release v0.1.1"
git push

# 4. 打 tag 并推送（这一步触发 CI 构建发版）
git tag v0.1.1
git push origin v0.1.1
```

### 发版后验证

1. `https://github.com/duoxie77777/ps-photo-rust/actions` 里 `Release` 工作流变绿（首次约 10~20 分钟，之后有缓存会快）。
2. `Releases` 页面出现 `v0.1.1`，资产含 `setup.exe`、`.nsis.zip`、`.nsis.zip.sig`、`latest.json`。
3. 无痕窗口打开 `https://github.com/duoxie77777/ps-photo-rust/releases/latest/download/latest.json`，能看到 JSON。
4. 打开旧版本应用 → 点「检查更新」→ 弹新版本 → 更新 → 重启 → 版本变化。

### 重发 / 构建失败后重试

tag 已推送但构建失败时，同名 tag 无法重复使用，需要删掉重打：

```powershell
git tag -d v0.1.1                 # 删本地 tag
git push origin :v0.1.1           # 删远程 tag
git tag v0.1.1
git push origin v0.1.1            # 重新触发
```

---

## 六、CI 工作流

文件：`.github/workflows/release.yml`

- **触发**：推送 `v*` 格式的 tag
- **运行环境**：`windows-latest`
- **步骤**：检出代码 → 装 pnpm/Node → 装 Rust → `pnpm install --frozen-lockfile` → `tauri-apps/tauri-action`（编译 / 签名 / 发 Release / 上传 latest.json）

### 仓库必须配置的 Secrets

路径：仓库 **Settings → Secrets and variables → Actions**

| Secret 名 | 内容 |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | `%USERPROFILE%\.tauri\ps-photo.key` 的完整文件内容 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 生成密钥时设置的密码；空密码可不配 |

`GITHUB_TOKEN` 由 Actions 自动提供，无需手配。

---

## 七、签名密钥管理

| 项 | 说明 |
|---|---|
| 私钥位置 | `C:\Users\<你>\.tauri\ps-photo.key` |
| 公钥位置 | 同名 `.pub`，已写入 `tauri.conf.json` 的 `pubkey` |
| 备份 | **务必另存一份到安全位置**（密码管理器/离线介质） |
| 泄漏后果 | 任何人可伪造更新包推送给所有用户 |
| 丢失后果 | 无法再发布可被现有用户接受的更新，只能让用户手动重装新版 |

私钥、密码**绝不能**提交到仓库或发到聊天工具里。

---

## 八、常见问题排查

| 现象 | 原因 / 处理 |
|---|---|
| `Found version mismatched Tauri packages` | `tauri` crate 与 `@tauri-apps/api` 的 major.minor 必须一致，升级一侧后同步另一侧，如 `pnpm add @tauri-apps/api@^2.13.0` |
| `Could not fetch a valid release JSON from the remote` | `latest.json` 拉不到：还没有 Release / 仓库变 private / 构建未完成 |
| `{"error":"Not Found"}` 打开 latest.json | 同上，CI 还没上传资产 |
| `failed to decode secret key` | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 与实际密码不符，或私钥粘贴不完整 |
| `Signing updater artifacts requires the private key` | 本地打包没设 `TAURI_SIGNING_PRIVATE_KEY`，或 CI 缺该 Secret |
| 更新后版本号没变 / 一直提示更新 | 三处版本号没同步，改的是 `Cargo.toml` 但 `tauri.conf.json` 没改 |
| 点击检查更新提示“浏览器环境不支持” | 用的是 `pnpm dev` 浏览器模式，改用 `pnpm tauri dev` 或安装包 |
| 安装时 Windows 提示“未知发布者” | 没有代码签名证书，SmartScreen 拦截；点“更多信息 → 仍要运行”，不影响 updater 自身签名校验 |
| Actions 提示 `Node.js 20 is deprecated` | 仅为警告，不影响构建 |
| `git tag` 报 `already exists` | tag 已存在，先删本地和远程 tag 再打 |

---

## 九、关键文件速查

| 文件 | 作用 |
|---|---|
| `src/components/UpdateChecker.tsx` | 检查更新按钮 + 更新弹窗/进度条 |
| `src/components/HeaderBar.tsx` | 顶栏，挂载更新按钮 |
| `src/components/composeWatermark.ts` | 水印合成管线（预览与导出一致） |
| `src/components/PreviewArea.tsx` | 预览区、合成预览、水印拖拽 |
| `src-tauri/tauri.conf.json` | 窗口、bundle、updater（endpoint/pubkey） |
| `src-tauri/src/lib.rs` | 注册 updater / process 插件与导出命令 |
| `src-tauri/capabilities/default.json` | 权限（updater、process） |
| `.github/workflows/release.yml` | 打 tag 自动构建签名并发布 |

---

## 十、用户数据与升级

- 水印预设等配置存在 `localStorage`，WebView2 数据目录位于：
  `%LOCALAPPDATA%\com.tencent.ps-photo\EBWebView`
- NSIS 覆盖安装（含自动更新）**不会**清除该目录，用户配置默认保留。
- 若将来改动存储结构，需在代码中做兼容迁移，不要依赖升级清空数据。
