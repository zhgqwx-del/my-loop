# MyLoop

MyLoop 是一个研发协同桌面项目。仓库包含 R1 桌面试点和可在浏览器打开的交互原型。

## 运行 R1 桌面版

桌面版用 Tauri、React 和 SQLite。在 macOS 上准备 Git、Xcode Command Line Tools、Rust stable、独立安装的 Node.js 22 或更新版本、pnpm 11，以及已登录的 Codex CLI。发布草稿 PR 时还需要登录 GitHub CLI。安装依赖后可启动开发窗口：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

输入 `zhgqwx-del/my-loop` 的 GitHub Issue 链接，导入后可以「只读运行」。要修复开放的 Issue，先按缺陷选择「工作台筛选回归」或「会话历史回归」，再点「修复并检查」。应用记录运行时 `main` 的完整 SHA，并为每次尝试建立独立工作目录。先在基线复现，再让 Codex 执行修复，最后对同一候选 SHA 运行单文件同步和对应的回归检查。任务、运行事件及检查记录保存在本机数据目录。

运行中可以提交补充说明。收到 Codex 的回执后，界面显示「已接收」。可暂停桌面跟进，再通过「重新同步」读取最新进度。主动停止或遇到失败后，可带上已记录的补充说明，在新目录和新会话中重试。

候选通过检查后，核对草稿预览里的候选 SHA、目标分支和检查结果，再确认发布。R1 使用已有的 GitHub CLI 登录，从该 Issue 的候选分支向 `main` 创建草稿 PR。「核对已有草稿」会读取并核对同一条 PR。单人仓库由负责人核对后决定是否合并，多人试点由另一名有权限的成员在 GitHub 复核。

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

## 检查原型

使用 Node.js 22 或更新版本，在仓库根目录运行工作台回归，检查打开搜索结果后是否保留搜索词、筛选和匹配结果。

- `node scripts/check-workbench.mjs` 验证两个入口。原始基线 `59e433c` 可用该命令的 `--expect-known-bug` 参数复现故障。
- `node scripts/check-session-history.mjs` 验证新尝试开始后能回看上轮的人工答复。在尚未合入 [PR #4](https://github.com/zhgqwx-del/my-loop/pull/4) 的基线上，使用 `--expect-known-bug` 复现原型故障。

## 更新单文件入口

修改 `prototype/dist/` 后运行 `node scripts/build-prototype.mjs`，从分文件版本重新生成 `prototype/MyLoop.html`。用 `node scripts/build-prototype.mjs --check` 检查两种入口是否同步。
