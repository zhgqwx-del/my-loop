use crate::{codex, publish::PullRequest, store::Job, workspace};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{atomic::AtomicBool, Arc};

pub const PILOT_BASELINE: &str = "59e433cd2d8e6f66f8ea155d1038003431565bc3";
const EXPECTED_FILES: [&str; 2] = ["prototype/MyLoop.html", "prototype/dist/app.js"];

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub name: String,
    pub command: String,
    pub exit_code: i32,
    pub output: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub sha: String,
    pub baseline_sha: String,
    pub branch: String,
    pub base: String,
    pub files: Vec<String>,
    pub checks: Vec<Check>,
    pub verified: bool,
    pub draft_title: String,
    pub draft_body: String,
    pub publishing: bool,
    pub publish_error: Option<String>,
    pub pr: Option<PullRequest>,
}

impl Candidate {
    pub fn marker(&self) -> String {
        format!("<!-- myloop-r1-issue-1:{} -->", self.sha)
    }

    pub fn finalize(&mut self, job: &Job, baseline: &Check) {
        self.verified = baseline.exit_code == 0
            && self.checks.len() == 2
            && self.checks.iter().all(|check| check.exit_code == 0);
        let results: String = self
            .checks
            .iter()
            .map(|check| format!("- `{}` · exit {}\n", check.command, check.exit_code))
            .collect();
        // The public report contains only fixed output lines from the pinned harness.
        let regression_lines =
            self.checks
                .last()
                .map(|check| &check.output)
                .into_iter()
                .flat_map(|text| text.lines())
                .filter(|line| {
                    matches!(*line,
                "dist/index.html retained the active filter, search query and result list." |
                "MyLoop.html retained the active filter, search query and result list.")
                })
                .collect::<Vec<_>>()
                .join("\n");
        self.draft_body = format!(
            "## 变更\n\n打开工作台搜索结果时保留队列的搜索词、筛选和匹配结果，并同步单文件入口。\n\n对应 Issue #{} · {}\n\n## 受测版本\n\n- 基线 `{}`\n- 候选 `{}`\n\n## 回归证据\n\n- 基线 `{}` · exit {}，两个原型入口均复现故障。\n{}\n```text\n{}\n```\n\n候选检查在 MyLoop 的只读检查环境运行，退出码与上述候选提交关联。请在 GitHub 核对差异、验收条件及检查记录。\n\n{}",
            job.issue.number, job.issue.url, self.baseline_sha, self.sha,
            baseline.command, baseline.exit_code, results, regression_lines, self.marker(),
        );
    }
}

pub fn node_executable() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("MYLOOP_NODE_BIN").map(PathBuf::from) {
        if path.is_absolute() && path.is_file() {
            return Ok(path);
        }
        return Err("MYLOOP_NODE_BIN 必须是有效的 Node.js 可执行文件路径。".to_owned());
    }
    if let Some(path) = std::env::var_os("PATH") {
        let name = if cfg!(windows) { "node.exe" } else { "node" };
        if let Some(node) = std::env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(name))
            .find(|path| path.is_file())
        {
            return Ok(node);
        }
    }
    if cfg!(target_os = "macos") {
        for path in [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/Applications/ChatGPT.app/Contents/Resources/node",
        ] {
            if Path::new(path).is_file() {
                return Ok(PathBuf::from(path));
            }
        }
    }
    Err("未找到 Node.js。请安装 Node.js 22 或更新版本，或设置 MYLOOP_NODE_BIN。".to_owned())
}

pub fn check(
    executable: &Path,
    node: &Path,
    directory: &Path,
    name: &str,
    args: &[&str],
    stop: Arc<AtomicBool>,
) -> Result<Check, String> {
    let node = node.to_str().ok_or("Node.js 路径必须是有效的 UTF-8。")?;
    let mut argv = vec![node.to_owned()];
    argv.extend(args.iter().map(|arg| (*arg).to_owned()));
    let result = codex::run_check(
        executable.to_path_buf(),
        directory.to_path_buf(),
        argv,
        stop,
    )?;
    let command = format!("node {}", args.join(" "));
    let output = [result.stdout.trim(), result.stderr.trim()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Check {
        name: name.to_owned(),
        command,
        exit_code: result.exit_code,
        output,
    })
}

pub fn commit(job: &Job, directory: &Path, baseline: &str) -> Result<Candidate, String> {
    if sha(directory, "HEAD")? != baseline {
        return Err("工作副本已偏离本次基线，无法生成候选。".to_owned());
    }
    let status = git_text(
        directory,
        &["status", "--porcelain=v1", "--untracked-files=all", "-z"],
    )?;
    let mut changed: Vec<&str> = status.split_terminator('\0').collect();
    changed.sort_unstable();
    let expected: Vec<String> = EXPECTED_FILES
        .iter()
        .map(|path| format!(" M {path}"))
        .collect();
    if changed != expected {
        return Err(
            "候选只允许修改工作台的 app.js 和生成的 MyLoop.html。请检查未提交的改动。".to_owned(),
        );
    }
    for name in EXPECTED_FILES {
        let metadata = std::fs::symlink_metadata(directory.join(name))
            .map_err(|_| "候选文件无法读取。".to_owned())?;
        if !metadata.file_type().is_file() {
            return Err("候选文件必须是常规文件。".to_owned());
        }
    }
    git_text(directory, &["diff", "--check", "HEAD", "--"])?;
    git_text(
        directory,
        &["add", "--", EXPECTED_FILES[0], EXPECTED_FILES[1]],
    )?;
    git_text(
        directory,
        &[
            "-c",
            "user.name=MyLoop (Codex)",
            "-c",
            "user.email=no-reply@myloop.example",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            "Preserve workbench search and filters when opening a task",
        ],
    )?;
    let candidate = Candidate {
        sha: sha(directory, "HEAD")?,
        baseline_sha: baseline.to_owned(),
        branch: "myloop/issue-1-r1".to_owned(),
        base: job.issue.default_branch.clone(),
        files: EXPECTED_FILES
            .iter()
            .map(|path| (*path).to_owned())
            .collect(),
        checks: Vec::new(),
        verified: false,
        draft_title: "修复工作台打开任务后清空搜索和筛选".to_owned(),
        draft_body: String::new(),
        publishing: false,
        publish_error: None,
        pr: None,
    };
    verify_checkout(directory, &candidate)?;
    Ok(candidate)
}

pub fn verify_checkout(directory: &Path, candidate: &Candidate) -> Result<(), String> {
    if sha(directory, "HEAD")? != candidate.sha
        || sha(directory, "HEAD^1")? != candidate.baseline_sha
        || !git_text(
            directory,
            &["status", "--porcelain=v1", "--untracked-files=all"],
        )?
        .is_empty()
    {
        return Err("工作副本与受测候选不匹配，需要重新检查。".to_owned());
    }
    Ok(())
}

fn sha(directory: &Path, reference: &str) -> Result<String, String> {
    let value = git_text(directory, &["rev-parse", "--verify", reference])?
        .trim()
        .to_owned();
    if value.len() != 40 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Git 没有返回有效的提交 SHA。".to_owned());
    }
    Ok(value)
}

fn git_text(directory: &Path, args: &[&str]) -> Result<String, String> {
    let result = workspace::git()
        .arg("-C")
        .arg(directory)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "无法运行本地 Git 检查。".to_owned())?;
    if !result.status.success() {
        return Err("本地 Git 检查失败，已保留工作副本。".to_owned());
    }
    String::from_utf8(result.stdout).map_err(|_| "Git 输出无法读取。".to_owned())
}
