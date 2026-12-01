# MyLoop

MyLoop 是一个研发协同桌面项目。仓库包含 R1 桌面试点和可在浏览器打开的交互原型。

## 运行 R1 桌面版

桌面版用 Tauri、React 和 SQLite。在 macOS 上准备 Git、Xcode Command Line Tools、Rust stable、独立安装的 Node.js 22 或更新版本、pnpm 11，以及已登录的 Codex CLI。安装依赖后可启动开发窗口：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

导入预填的 GitHub Issue #1，选择「只读运行」或「修复并检查」。应用从 `zhgqwx-del/my-loop` 的 `main` 建立独立工作目录。修复钮先验证固定基线可复现，再让 Codex 修改任务目录，随后提交候选并对同一 SHA 运行单文件同步和工作台回归检查。任务、运行事件及检查记录保存在本机数据目录。

候选检查通过后，展开草稿预览并核对候选 SHA、目标分支和回执，再确认发布。R1 使用已有 GitHub CLI 登录的 `zhgqwx-del` 账号，从候选分支向 `main` 创建草稿 PR。完成后在 GitHub 使用另一个有权限的账号复核。

可选环境变量 `MYLOOP_CODEX_BIN` 和 `MYLOOP_NODE_BIN` 分别指定 Codex 和 Node.js 的绝对路径，`MYLOOP_DATA_DIR` 指定独立的本机数据目录。

### 构建本地 macOS 调试应用

```sh
pnpm build
cargo build --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm tauri bundle --debug --bundles app --config '{"bundle":{"active":true,"icon":["icons/icon.png"]}}' --no-sign
open src-tauri/target/debug/bundle/macos/MyLoop.app
```

## 打开原型

下载仓库后，用浏览器打开 [`prototype/MyLoop.html`](prototype/MyLoop.html)。也可以打开 [`prototype/dist/index.html`](prototype/dist/index.html) 查看分文件版本。项目、账号、仓库地址、任务、候选及检查结果均为本地演示数据。

## 复现工作台缺陷

在「活动平台 → 工作台」选中「推进中」，搜索 `分页空白`，打开唯一结果 `BUG-128`。初始版本会清空搜索与筛选。预期是详情打开后，搜索词、筛选和匹配结果都保留。

使用 Node.js 22 或更新版本，在仓库根目录运行：

```sh
node scripts/check-workbench.mjs --expect-known-bug
```

修复后运行 `node scripts/check-workbench.mjs` 验证预期行为。

## 更新单文件入口

修改 `prototype/dist/` 后运行 `node scripts/build-prototype.mjs`，从分文件版本重新生成 `prototype/MyLoop.html`。用 `node scripts/build-prototype.mjs --check` 检查两种入口是否同步。
