# MyLoop

MyLoop 是一个研发协同桌面产品的交互原型。它演示如何围绕一项任务跟进 Agent 运行、处理人工澄清、核对检查结果并准备草稿 PR。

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
