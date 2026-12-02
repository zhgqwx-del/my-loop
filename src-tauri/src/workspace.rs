use crate::store::Job;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

const REPOSITORY: &str = "https://github.com/zhgqwx-del/my-loop.git";

pub struct Prepared {
    pub directory: PathBuf,
    pub baseline: String,
}

pub fn codex_executable() -> Result<PathBuf, String> {
    if let Some(configured) = std::env::var_os("MYLOOP_CODEX_BIN").map(PathBuf::from) {
        if configured.is_absolute() && configured.is_file() {
            return Ok(configured);
        }
        return Err("MYLOOP_CODEX_BIN 必须指向有效的 Codex 可执行文件。".to_owned());
    }

    let executable = if cfg!(windows) { "codex.exe" } else { "codex" };
    if let Some(path) = std::env::var_os("PATH") {
        if let Some(found) = std::env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(executable))
            .find(|path| path.is_file())
        {
            return Ok(found);
        }
    }

    if cfg!(target_os = "macos") {
        for path in [
            "/opt/homebrew/bin/codex",
            "/usr/local/bin/codex",
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        ] {
            if Path::new(path).is_file() {
                return Ok(PathBuf::from(path));
            }
        }
    }
    Err("找不到 Codex CLI。可以安装 Codex CLI 或设置 MYLOOP_CODEX_BIN。".to_owned())
}

pub fn prepare(job: &Job) -> Result<Option<Prepared>, String> {
    let parent = job.directory.parent().ok_or("任务路径无效。")?;
    std::fs::create_dir_all(parent).map_err(|error| format!("无法建立任务目录。{error}"))?;
    std::fs::create_dir(&job.directory)
        .map_err(|error| format!("无法建立独立任务目录。{error}"))?;
    let metadata = job.directory.join("repository.git");
    let mut repository = git();
    repository
        .args([
            "clone",
            "--quiet",
            "--bare",
            "--depth",
            "1",
            "--single-branch",
            "--no-tags",
            "--branch",
            &job.issue.default_branch,
            "--",
            REPOSITORY,
        ])
        .arg(&metadata);
    if !run_git(&mut repository, job, "无法从 GitHub 下载公开基线。")? {
        return Ok(None);
    }

    let reference = format!("refs/heads/{}^{{commit}}", job.issue.default_branch);
    let output = git()
        .arg("--git-dir")
        .arg(&metadata)
        .args(["rev-parse", "--verify", &reference])
        .output()
        .map_err(|_| "无法读取检出的 Git 提交。".to_owned())?;
    let baseline = String::from_utf8(output.stdout)
        .map_err(|_| "Git 返回了无效的提交标识。".to_owned())?
        .trim()
        .to_owned();
    if !output.status.success()
        || baseline.len() != 40
        || !baseline.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err("目标分支没有可用的固定基线。".to_owned());
    }

    let directory = job.directory.join("checkout");
    let branch = format!("myloop/issue-{}-run-{}", job.issue.number, job.id);
    let mut add = git();
    add.arg("--git-dir")
        .arg(&metadata)
        .args(["worktree", "add", "--quiet", "-b", &branch])
        .arg(&directory)
        .arg(&baseline);
    if !run_git(&mut add, job, "无法创建任务工作副本。")? {
        return Ok(None);
    }
    Ok(Some(Prepared {
        directory,
        baseline,
    }))
}

pub(crate) fn git() -> Command {
    let mut command = Command::new("git");
    command
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env_remove("GIT_CONFIG_COUNT")
        .env_remove("GIT_CONFIG_PARAMETERS")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "-c",
            "credential.helper=",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "http.lowSpeedLimit=1",
            "-c",
            "http.lowSpeedTime=20",
        ]);
    command
}

fn run_git(command: &mut Command, job: &Job, failure: &str) -> Result<bool, String> {
    if job.stop.load(Ordering::Acquire) {
        return Ok(false);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| format!("{failure} 请确认 Git 已安装。"))?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(true),
            Ok(Some(_)) => return Err(failure.to_owned()),
            Ok(None) => (),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(failure.to_owned());
            }
        }
        let stopped = job.stop.load(Ordering::Acquire);
        if stopped || started.elapsed() >= Duration::from_secs(90) {
            let _ = child.kill();
            let _ = child.wait();
            return if stopped {
                Ok(false)
            } else {
                Err(format!("{failure} 等待 Git 超时。"))
            };
        }
        thread::sleep(Duration::from_millis(100));
    }
}
