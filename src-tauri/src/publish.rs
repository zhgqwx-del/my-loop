use crate::github::BOUND_REPOSITORY;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const OWNER: &str = "zhgqwx-del";
const ORIGIN: &str = "https://github.com/zhgqwx-del/my-loop.git";
const BASE_BRANCH: &str = "main";
const API_VERSION: &str = "2026-03-10";
const MAX_OUTPUT: usize = 1_048_576;

pub struct Draft<'a> {
    pub directory: &'a Path,
    pub issue_number: u64,
    pub existing_pr: Option<u64>,
    pub base: &'a str,
    pub branch: &'a str,
    pub baseline: &'a str,
    pub sha: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub marker: &'a str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub url: String,
    pub head_sha: String,
    pub draft: bool,
}

#[derive(Deserialize)]
struct Login {
    login: String,
}

#[derive(Deserialize)]
struct Repository {
    id: u64,
    full_name: String,
    default_branch: String,
    permissions: Option<RepositoryPermissions>,
}

#[derive(Deserialize)]
struct RepositoryPermissions {
    push: bool,
}

#[derive(Deserialize)]
struct RemoteRepository {
    id: u64,
    full_name: String,
}

#[derive(Deserialize)]
struct PullRef {
    #[serde(rename = "ref")]
    name: String,
    sha: String,
    repo: Option<RemoteRepository>,
}

#[derive(Deserialize)]
struct RemotePull {
    number: u64,
    html_url: String,
    state: String,
    draft: bool,
    title: String,
    body: Option<String>,
    head: PullRef,
    base: PullRef,
}

pub fn publish(plan: Draft<'_>) -> Result<PullRequest, String> {
    validate_plan(&plan)?;
    verify_workspace(&plan)?;

    let gh = github_cli()?;
    let login: Login = github_json(
        &gh,
        &["user"],
        "无法确认 GitHub CLI 登录，请先登录 github.com。",
    )?;
    if !login.login.eq_ignore_ascii_case(OWNER) {
        return Err(format!("R1 发布仅允许已登录的 GitHub 账号 {OWNER}。"));
    }

    let repository_endpoint = format!("repos/{BOUND_REPOSITORY}");
    let repository: Repository = github_json(
        &gh,
        &[&repository_endpoint],
        "无法读取当前 GitHub 账号的试点仓库权限。",
    )?;
    if repository.id == 0
        || !repository.full_name.eq_ignore_ascii_case(BOUND_REPOSITORY)
        || repository.default_branch != plan.base
        || !repository
            .permissions
            .is_some_and(|permissions| permissions.push)
    {
        return Err("账号没有试点仓库的写入权限，或仓库默认分支已变化。".to_owned());
    }

    let endpoint = format!("{repository_endpoint}/pulls");
    let reference = format!("refs/heads/{}", plan.branch);
    if let Some(existing) = reconcile(&gh, &endpoint, repository.id, &plan)? {
        return Ok(existing);
    }
    verify_remote_baseline(&gh, &repository_endpoint, plan.baseline)?;
    ensure_branch(&gh, &reference, &plan)?;
    verify_remote_baseline(&gh, &repository_endpoint, plan.baseline)?;

    let mut create = github(&gh);
    create.args([
        "--method",
        "POST",
        &endpoint,
        "--raw-field",
        &format!("title={}", plan.title),
        "--raw-field",
        &format!("body={}", plan.body),
        "--raw-field",
        &format!("head={}", plan.branch),
        "--raw-field",
        &format!("base={}", plan.base),
        "--field",
        "draft=true",
    ]);
    let submitted = run(&mut create, "未能确认 GitHub 收到草稿 PR 请求。");

    match reconcile(&gh, &endpoint, repository.id, &plan)? {
        Some(pull) => Ok(pull),
        None => match submitted {
            Ok(output) if output.status.success() => {
                Err("GitHub 已回应创建请求，暂未查到对应草稿。重试时会先核对远端。".to_owned())
            }
            _ => Err("未能确认草稿 PR 已创建。候选分支已核对，重试时会先查找对应草稿。".to_owned()),
        },
    }
}

fn validate_plan(plan: &Draft<'_>) -> Result<(), String> {
    if !plan.directory.is_absolute()
        || plan.issue_number == 0
        || plan.existing_pr == Some(0)
        || plan.branch != format!("myloop/issue-{}-r1", plan.issue_number)
        || plan.base != BASE_BRANCH
        || !valid_sha(plan.baseline)
        || !valid_sha(plan.sha)
    {
        return Err("发布计划与 R1 绑定的工作区、分支或候选提交不符。".to_owned());
    }
    if plan.title.trim().is_empty()
        || plan.title.chars().count() > 256
        || plan.body.len() > 32_000
        || plan.title.contains('\0')
        || plan.body.contains('\0')
        || plan.marker.trim().is_empty()
        || plan.body.lines().last() != Some(plan.marker)
    {
        return Err("草稿 PR 缺少有效标题、正文或交付标记。".to_owned());
    }
    Ok(())
}

fn valid_sha(sha: &str) -> bool {
    sha.len() == 40
        && sha
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn verify_workspace(plan: &Draft<'_>) -> Result<(), String> {
    for arguments in [
        ["remote", "get-url", "--all", "origin"].as_slice(),
        ["remote", "get-url", "--push", "--all", "origin"].as_slice(),
    ] {
        let output = checked(
            git(plan.directory).args(arguments),
            "无法核对任务工作区的 GitHub origin。",
        )?;
        if output.trim() != ORIGIN {
            return Err("任务工作区的 origin 与绑定的 GitHub 仓库不符。".to_owned());
        }
    }

    let head = checked(
        git(plan.directory).args(["rev-parse", "--verify", "HEAD^{commit}"]),
        "无法读取任务工作区的 HEAD。",
    )?;
    let changes = checked(
        git(plan.directory).args(["status", "--porcelain", "--untracked-files=all"]),
        "无法检查工作区是否有未提交内容。",
    )?;
    if head.trim() != plan.sha || !changes.is_empty() {
        return Err("工作区含未提交修改，或 HEAD 与已验证候选不一致。".to_owned());
    }

    let baseline = checked(
        git(plan.directory).args(["rev-parse", "--verify", "HEAD^1"]),
        "无法读取候选提交的基线。",
    )?;
    if baseline.trim() != plan.baseline {
        return Err("候选提交的父提交与已验证基线不一致。".to_owned());
    }
    Ok(())
}

fn verify_remote_baseline(gh: &Path, endpoint: &str, baseline: &str) -> Result<(), String> {
    let endpoint = format!("{endpoint}/commits/{BASE_BRANCH}");
    let sha = checked(
        github(gh).args([&endpoint, "--jq", ".sha"]),
        "无法核对 GitHub 默认分支上的基线。",
    )?;
    if sha.trim() != baseline {
        return Err("GitHub 默认分支已更新。请从新基线重新运行并检查。".to_owned());
    }
    Ok(())
}

fn reconcile(
    gh: &Path,
    endpoint: &str,
    repository_id: u64,
    plan: &Draft<'_>,
) -> Result<Option<PullRequest>, String> {
    // Read every state for this head so a PR retargeted to a different base causes a conflict.
    let pulls: Vec<RemotePull> = github_json(
        gh,
        &[
            "--method",
            "GET",
            endpoint,
            "--raw-field",
            &format!("head={OWNER}:{}", plan.branch),
            "--raw-field",
            "state=all",
            "--field",
            "per_page=2",
        ],
        "无法核对 GitHub 上已有的草稿 PR，请稍后重试。",
    )?;
    reconcile_pulls(&pulls, repository_id, plan)
}

fn reconcile_pulls(
    pulls: &[RemotePull],
    repository_id: u64,
    plan: &Draft<'_>,
) -> Result<Option<PullRequest>, String> {
    match (pulls, plan.existing_pr) {
        ([], Some(expected)) => Err(format!(
            "本地已有草稿 PR #{expected} 的回执。当前分支未查到该 PR，请在 GitHub 核对。"
        )),
        ([pull], Some(expected)) if pull.number != expected => Err(format!(
            "候选分支上的 PR #{} 与本地回执 #{expected} 不符。请在 GitHub 核对。",
            pull.number
        )),
        ([], None) => Ok(None),
        ([pull], _) => exact_pull(pull, repository_id, plan).map(Some),
        _ => Err("候选分支已有多条 PR，请在 GitHub 核对。".to_owned()),
    }
}

fn exact_pull(
    pull: &RemotePull,
    repository_id: u64,
    plan: &Draft<'_>,
) -> Result<PullRequest, String> {
    let same_repository = |reference: &PullRef| {
        reference.repo.as_ref().is_some_and(|repo| {
            repo.id == repository_id && repo.full_name.eq_ignore_ascii_case(BOUND_REPOSITORY)
        })
    };
    let canonical_url = format!("https://github.com/{BOUND_REPOSITORY}/pull/{}", pull.number);
    if pull.number == 0
        || pull.html_url != canonical_url
        || pull.state != "open"
        || !pull.draft
        || pull.head.name != plan.branch
        || pull.base.name != plan.base
        || pull.head.sha != plan.sha
        || !same_repository(&pull.head)
        || !same_repository(&pull.base)
        || pull.title != plan.title
        || pull.body.as_deref() != Some(plan.body)
    {
        return Err(
            "候选分支已有 PR，状态、仓库、候选提交或交付材料与本次计划不符。请在 GitHub 核对。"
                .to_owned(),
        );
    }
    Ok(PullRequest {
        number: pull.number,
        url: pull.html_url.clone(),
        head_sha: pull.head.sha.clone(),
        draft: pull.draft,
    })
}

fn ensure_branch(gh: &Path, reference: &str, plan: &Draft<'_>) -> Result<(), String> {
    match remote_sha(plan.directory, reference)?.as_deref() {
        Some(sha) if sha == plan.sha => return Ok(()),
        Some(_) => return Err("远端候选分支含不同的提交。请在 GitHub 核对。".to_owned()),
        None => {}
    }

    let guard = PushGuard::new()?;
    let helper_dir = gh.parent().ok_or("找不到 GitHub CLI 的安装目录。")?;
    let inherited_path = std::env::var_os("PATH").unwrap_or_default();
    let helper_path = std::env::join_paths(
        std::iter::once(helper_dir.to_path_buf())
            .chain(std::env::split_paths(&inherited_path).filter(|path| path.is_absolute())),
    )
    .map_err(|_| "无法设置本次 Git 推送所需的 GitHub CLI 路径。")?;
    let mut hook_config = OsString::from("core.hooksPath=");
    hook_config.push(&guard.0);

    let mut push = git(plan.directory);
    push.env("PATH", helper_path)
        .env("MYLOOP_PUBLISH_REF", reference)
        .env("MYLOOP_PUBLISH_SHA", plan.sha)
        .arg("-c")
        .arg(hook_config)
        .args([
            "-c",
            "credential.https://github.com.helper=",
            "-c",
            "credential.https://github.com.helper=!gh auth git-credential",
            "push",
            "--porcelain",
            "--no-follow-tags",
            "--recurse-submodules=no",
            "--",
            "origin",
            &format!("{}:{reference}", plan.sha),
        ]);
    verify_workspace(plan)?;
    let _ = run(&mut push, "Git 推送未得到确认。");

    match remote_sha(plan.directory, reference)?.as_deref() {
        Some(sha) if sha == plan.sha => Ok(()),
        Some(_) => Err("远端候选分支现在指向不同的提交。请在 GitHub 核对。".to_owned()),
        None => Err("未能确认候选分支已推送，请检查已登录账号的写入权限和仓库规则。".to_owned()),
    }
}

fn remote_sha(directory: &Path, reference: &str) -> Result<Option<String>, String> {
    let failure = "无法核对 GitHub 上的候选分支。";
    let output = run(
        git(directory).args([
            "ls-remote",
            "--exit-code",
            "--heads",
            "--",
            "origin",
            reference,
        ]),
        failure,
    )?;
    if output.status.code() == Some(2) && output.stdout.is_empty() {
        return Ok(None);
    }
    if !output.status.success() {
        return Err(failure.to_owned());
    }
    let mut lines = output.stdout.lines();
    let (sha, name) = lines
        .next()
        .and_then(|line| line.split_once('\t'))
        .ok_or(failure)?;
    if name != reference || !valid_sha(sha) || lines.next().is_some() {
        return Err(failure.to_owned());
    }
    Ok(Some(sha.to_owned()))
}

/// Git passes the advertised remote object ID to pre-push. Require an absent ref
/// so even a concurrent fast-forward update never replaces another writer's branch.
struct PushGuard(PathBuf);

impl PushGuard {
    fn new() -> Result<Self, String> {
        let tick = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "系统时钟不允许创建推送检查。")?;
        let directory = std::env::temp_dir().join(format!(
            "myloop-push-{}-{}",
            std::process::id(),
            tick.as_nanos()
        ));
        let failure = "无法建立创建候选分支所需的 Git 推送检查。";
        fs::create_dir(&directory).map_err(|_| failure.to_owned())?;
        let guard = Self(directory);
        let hook = guard.0.join("pre-push");
        fs::write(
            &hook,
            b"#!/bin/sh\nwhile read -r local_ref local_sha remote_ref remote_sha; do\n  [ \"$local_sha\" = \"$MYLOOP_PUBLISH_SHA\" ] || exit 1\n  [ \"$remote_ref\" = \"$MYLOOP_PUBLISH_REF\" ] || exit 1\n  [ \"$remote_sha\" = 0000000000000000000000000000000000000000 ] || exit 1\ndone\n",
        )
        .map_err(|_| failure.to_owned())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o700))
                .map_err(|_| failure.to_owned())?;
        }
        Ok(guard)
    }
}

impl Drop for PushGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("pre-push"));
        let _ = fs::remove_dir(&self.0);
    }
}

fn github_cli() -> Result<PathBuf, String> {
    let name = if cfg!(windows) { "gh.exe" } else { "gh" };
    if let Some(path) = std::env::var_os("PATH") {
        if let Some(found) = std::env::split_paths(&path)
            .filter(|directory| directory.is_absolute())
            .map(|directory| directory.join(name))
            .find(|candidate| candidate.is_file())
        {
            return Ok(found);
        }
    }
    if cfg!(target_os = "macos") {
        for location in ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] {
            if Path::new(location).is_file() {
                return Ok(PathBuf::from(location));
            }
        }
    }
    Err("找不到 GitHub CLI。请先安装并登录 github.com。".to_owned())
}

fn github(executable: &Path) -> Command {
    let mut command = Command::new(executable);
    using_cli_account(&mut command);
    command.args([
        "api",
        "--hostname",
        "github.com",
        "--header",
        &format!("X-GitHub-Api-Version: {API_VERSION}"),
    ]);
    command
}

fn using_cli_account(command: &mut Command) {
    command
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN")
        .env_remove("GH_ENTERPRISE_TOKEN")
        .env_remove("GITHUB_ENTERPRISE_TOKEN")
        .env_remove("GH_DEBUG")
        .env_remove("GH_HOST")
        .env("GH_PROMPT_DISABLED", "1");
}

fn git(directory: &Path) -> Command {
    let mut command = Command::new("git");
    using_cli_account(&mut command);
    command
        .current_dir(directory)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env_remove("GIT_CONFIG_COUNT")
        .env_remove("GIT_CONFIG_PARAMETERS")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_ASKPASS")
        .env_remove("GIT_SSL_NO_VERIFY")
        .env_remove("GIT_TRACE")
        .env_remove("GIT_TRACE_CURL")
        .env_remove("GIT_CURL_VERBOSE")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "-c",
            "credential.helper=",
            "-c",
            "http.sslVerify=true",
            "-c",
            "http.lowSpeedLimit=1",
            "-c",
            "http.lowSpeedTime=15",
        ]);
    command
}

fn github_json<T: DeserializeOwned>(
    gh: &Path,
    arguments: &[&str],
    failure: &str,
) -> Result<T, String> {
    let output = checked(github(gh).args(arguments), failure)?;
    serde_json::from_str(&output).map_err(|_| failure.to_owned())
}

struct CommandOutput {
    status: ExitStatus,
    stdout: String,
}

fn checked(command: &mut Command, failure: &str) -> Result<String, String> {
    let output = run(command, failure)?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(failure.to_owned())
    }
}

fn run(command: &mut Command, failure: &str) -> Result<CommandOutput, String> {
    let timeout = Duration::from_secs(35);
    let start = Instant::now();
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failure.to_owned())?;
    let stdout = child.stdout.take().ok_or(failure)?;
    let (sender, receiver) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take((MAX_OUTPUT + 1) as u64).read_to_end(&mut bytes);
        let _ = sender.send(result.map(|_| bytes));
    });

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(failure.to_owned());
            }
        }
    };
    let bytes = receiver
        .recv_timeout(timeout.saturating_sub(start.elapsed()))
        .map_err(|_| failure.to_owned())?
        .map_err(|_| failure.to_owned())?;
    if bytes.len() > MAX_OUTPUT {
        return Err(failure.to_owned());
    }
    let stdout = String::from_utf8(bytes).map_err(|_| failure.to_owned())?;
    Ok(CommandOutput { status, stdout })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn remote_draft(plan: &Draft<'_>, pull_number: u64) -> RemotePull {
        let source = json!({ "id": 42, "full_name": BOUND_REPOSITORY });
        serde_json::from_value(json!({
            "number": pull_number,
            "html_url": format!("https://github.com/{BOUND_REPOSITORY}/pull/{pull_number}"),
            "state": "open",
            "draft": true,
            "title": plan.title,
            "body": plan.body,
            "head": { "ref": plan.branch, "sha": plan.sha, "repo": source },
            "base": { "ref": plan.base, "sha": plan.baseline, "repo": source },
        }))
        .unwrap()
    }

    #[test]
    fn reconciles_only_the_same_open_draft_and_delivery_material() {
        let directory = std::env::current_dir().unwrap();
        let plan = Draft {
            directory: &directory,
            issue_number: 1,
            existing_pr: None,
            base: "main",
            branch: "myloop/issue-1-r1",
            baseline: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            sha: "0123456789012345678901234567890123456789",
            title: "Fix the workbench search",
            body: "Issue #1\nEvidence: passed\n<!-- myloop-test -->",
            marker: "<!-- myloop-test -->",
        };
        let remote = remote_draft(&plan, 2);

        validate_plan(&plan).unwrap();
        assert!(reconcile_pulls(&[], 42, &plan).unwrap().is_none());
        assert_eq!(
            reconcile_pulls(&[remote_draft(&plan, 2)], 42, &plan)
                .unwrap()
                .unwrap()
                .number,
            2
        );
        assert_eq!(exact_pull(&remote, 42, &plan).unwrap().number, 2);
        assert!(exact_pull(&remote, 43, &plan).is_err());

        let mut conflict = remote;
        conflict.body = Some("Issue #1\nDifferent evidence\n<!-- myloop-test -->".into());
        assert!(exact_pull(&conflict, 42, &plan).is_err());
        conflict.body = Some(plan.body.into());
        conflict.state = "closed".into();
        assert!(exact_pull(&conflict, 42, &plan).is_err());
    }

    #[test]
    fn second_issue_reuses_only_its_own_candidate_branch() {
        let directory = std::env::current_dir().unwrap();
        let mut plan = Draft {
            directory: &directory,
            issue_number: 3,
            existing_pr: Some(4),
            base: "main",
            branch: "myloop/issue-3-r1",
            baseline: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            title: "Fix the next workbench issue",
            body: "Issue #3\nEvidence: passed\n<!-- myloop-test-3 -->",
            marker: "<!-- myloop-test-3 -->",
        };
        validate_plan(&plan).unwrap();
        assert!(reconcile_pulls(&[], 42, &plan).is_err());
        assert!(reconcile_pulls(&[remote_draft(&plan, 5)], 42, &plan).is_err());
        let mut remote = [remote_draft(&plan, 4)];
        let receipt = reconcile_pulls(&remote, 42, &plan).unwrap().unwrap();
        assert_eq!(receipt.number, 4);
        assert_eq!(receipt.head_sha, plan.sha);

        remote[0].head.name = "myloop/issue-1-r1".into();
        assert!(reconcile_pulls(&remote, 42, &plan).is_err());
        plan.branch = "myloop/issue-1-r1";
        assert!(validate_plan(&plan).is_err());
    }
}
