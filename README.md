# MyLoop

MyLoop 是一个研发协同桌面产品的交互原型。它演示如何围绕一项任务跟进 Agent 运行、处理人工澄清、核对检查结果并准备草稿 PR。

## 运行 R1 桌面版

桌面版用 Tauri、React 和 SQLite。在 macOS 上准备 Git、Xcode Command Line Tools、Rust stable、独立安装的 Node.js 22 或更新版本、pnpm 11，以及已登录的 Codex CLI。安装依赖后可启动开发窗口：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

导入预填的 GitHub Issue #1，再点击「启动 Codex」。应用匿名读取公开仓库的 Issue，从默认分支建立独立工作目录，并以 Codex App Server 的只读会话显示事件。可停止活动运行或刷新状态。任务、运行编号和事件保存在应用的本机数据目录。

可选环境变量 `MYLOOP_CODEX_BIN` 指定 Codex 可执行文件的绝对路径，`MYLOOP_DATA_DIR` 指定独立的本机数据目录。桌面版按当前阶段运行只读观察。原型继续用于查看后续交付交互。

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
