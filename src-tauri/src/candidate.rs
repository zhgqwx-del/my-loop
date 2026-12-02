use crate::{codex, publish::PullRequest, store::Job, workspace};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{atomic::AtomicBool, Arc};

const COMMON_FILES: [&str; 2] = ["prototype/MyLoop.html", "prototype/dist/app.js"];
const HISTORY_CHECK: &str = "scripts/check-session-history.mjs";
const HISTORY_FIXTURE: &[u8] = include_bytes!("../../scripts/check-session-history.mjs");

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Profile {
    Workbench,
    SessionHistory,
}

impl Profile {
    fn summary(self) -> &'static str {
        match self {
            Self::Workbench => "打开搜索结果后保留搜索词、筛选及匹配结果。",
            Self::SessionHistory => "单仓任务启动新尝试时保留旧会话的记录、人工答复和尝试编号。",
        }
    }

    pub fn allowed_files(self) -> &'static [&'static str] {
        match self {
            Self::Workbench => &COMMON_FILES,
            Self::SessionHistory => &[
                COMMON_FILES[0],
                COMMON_FILES[1],
                "prototype/dist/integrations.js",
                "prototype/dist/integrations.css",
            ],
        }
    }

    pub fn verification(self) -> &'static [(&'static str, &'static [&'static str])] {
        match self {
            Self::Workbench => &[
                (
                    "单文件入口同步",
                    &["scripts/build-prototype.mjs", "--check"],
                ),
                ("工作台回归", &["scripts/check-workbench.mjs"]),
            ],
            Self::SessionHistory => &[
                (
                    "单文件入口同步",
                    &["scripts/build-prototype.mjs", "--check"],
                ),
                ("工作台回归", &["scripts/check-workbench.mjs"]),
                ("单仓会话历史回归", &[HISTORY_CHECK]),
            ],
        }
    }

    pub fn baseline_check(self) -> &'static [&'static str] {
        match self {
            Self::Workbench => &["scripts/check-workbench.mjs", "--expect-known-bug"],
            Self::SessionHistory => &[HISTORY_CHECK, "--expect-known-bug"],
        }
    }

    pub fn install_verifier(self, directory: &Path) -> Result<(), String> {
        if let Self::SessionHistory = self {
            use std::io::Write;
            let path = directory.join(HISTORY_CHECK);
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(mut file) => file
                    .write_all(HISTORY_FIXTURE)
                    .map_err(|_| "无法写入受信任的会话历史回归脚本。".to_owned())?,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    verify_verifier(&path)?
                }
                Err(_) => return Err("无法准备会话历史回归脚本。".to_owned()),
            }
        }
        Ok(())
    }
}

fn verify_verifier(path: &Path) -> Result<(), String> {
    let regular =
        std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_file());
    if !regular || std::fs::read(path).ok().as_deref() != Some(HISTORY_FIXTURE) {
        return Err("检查脚本与受信任版本不一致。".to_owned());
    }
    Ok(())
}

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
    pub fn marker(&self, issue_number: u64) -> String {
        format!("<!-- myloop-r1-issue-{issue_number}:{} -->", self.sha)
    }

    pub fn finalize(&mut self, job: &Job, profile: Profile, baseline: &Check) {
        self.verified = baseline.exit_code == 0
            && self.checks.len() == profile.verification().len()
            && self.checks.iter().all(|check| check.exit_code == 0);
        let results: String = self
            .checks
            .iter()
            .map(|check| format!("- `{}` · exit {}\n", check.command, check.exit_code))
            .collect();
        // Publish fixed check names, commands and exit codes. Full output stays in the local receipt.
        self.draft_body = format!(
            "## 变更\n\n{}\n\n对应 Issue #{} · {}\n\n## 受测版本\n\n- 基线 `{}`\n- 候选 `{}`\n\n## 回归证据\n\n- 基线 `{}` · exit {}，两个原型入口均复现故障。\n{}\n候选检查在 MyLoop 的只读检查环境运行，退出码与上述候选提交关联。\n\n{}",
            profile.summary(), job.issue.number, job.issue.url, self.baseline_sha, self.sha,
            baseline.command, baseline.exit_code, results, self.marker(job.issue.number),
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

pub fn commit(
    job: &Job,
    profile: Profile,
    directory: &Path,
    baseline: &str,
) -> Result<Candidate, String> {
    if sha(directory, "HEAD")? != baseline {
        return Err("工作副本已偏离本次基线，无法生成候选。".to_owned());
    }
    let status = git_text(
        directory,
        &["status", "--porcelain=v1", "--untracked-files=all", "-z"],
    )?;
    let mut files = Vec::new();
    for item in status.split_terminator('\0') {
        let name = if let Some(name) = item
            .strip_prefix(" M ")
            .filter(|name| profile.allowed_files().contains(name))
        {
            name
        } else if item == format!("?? {HISTORY_CHECK}")
            && matches!(profile, Profile::SessionHistory)
        {
            HISTORY_CHECK
        } else {
            return Err("工作副本有超出任务范围的变更，暂缓提交候选。".to_owned());
        };
        files.push(name.to_owned());
    }
    if !COMMON_FILES
        .iter()
        .all(|name| files.iter().any(|file| file == name))
    {
        return Err("候选需要包含工作台源码与生成的单文件原型。".to_owned());
    }
    if matches!(profile, Profile::SessionHistory) {
        verify_verifier(&directory.join(HISTORY_CHECK))?;
    }
    for name in &files {
        let metadata = std::fs::symlink_metadata(directory.join(name))
            .map_err(|_| "候选文件无法读取。".to_owned())?;
        if !metadata.file_type().is_file() {
            return Err("候选文件必须是常规文件。".to_owned());
        }
    }
    git_text(directory, &["diff", "--check", "HEAD", "--"])?;
    let mut add = vec!["add", "--"];
    add.extend(files.iter().map(String::as_str));
    git_text(directory, &add)?;
    git_text(directory, &["diff", "--check", "--cached", "HEAD", "--"])?;
    let title = format!(
        "修复 Issue #{} · {}",
        job.issue.number,
        job.issue
            .title
            .lines()
            .next()
            .unwrap_or("")
            .chars()
            .take(200)
            .collect::<String>()
    );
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
            &title,
        ],
    )?;
    let candidate = Candidate {
        sha: sha(directory, "HEAD")?,
        baseline_sha: baseline.to_owned(),
        branch: format!("myloop/issue-{}-r1", job.issue.number),
        base: job.issue.default_branch.clone(),
        files,
        checks: Vec::new(),
        verified: false,
        draft_title: title,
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
