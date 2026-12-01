use std::time::Duration;

use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

pub const BOUND_REPOSITORY: &str = "zhgqwx-del/my-loop";

const API_ROOT: &str = "https://api.github.com/repos";
const INVALID_LINK: &str =
    "请输入 https://github.com/zhgqwx-del/my-loop/issues/1 格式的 Issue 链接。";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub task_id: String,
    pub number: u64,
    pub title: String,
    pub body: String,
    pub url: String,
    pub repository: String,
    pub default_branch: String,
    pub state: String,
    pub updated_at: String,
}

#[derive(Deserialize)]
struct RepositoryResponse {
    id: u64,
    full_name: String,
    default_branch: String,
}

#[derive(Deserialize)]
struct IssueResponse {
    number: u64,
    title: String,
    body: Option<String>,
    html_url: String,
    state: String,
    updated_at: String,
    pull_request: Option<serde::de::IgnoredAny>,
}

fn parse_issue_number(input: &str) -> Result<u64, String> {
    let invalid = || INVALID_LINK.to_string();
    let (scheme, address) = input.trim().split_once("://").ok_or_else(invalid)?;
    let (host, path) = address.split_once('/').ok_or_else(invalid)?;
    if !scheme.eq_ignore_ascii_case("https") || !host.eq_ignore_ascii_case("github.com") {
        return Err(invalid());
    }

    let (repository, number) = path.split_once("/issues/").ok_or_else(invalid)?;
    if !repository.eq_ignore_ascii_case(BOUND_REPOSITORY) {
        return Err(format!("本轮仅支持导入 {BOUND_REPOSITORY} 的 Issue。"));
    }

    if number.is_empty() || !number.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(invalid());
    }
    number
        .parse::<u64>()
        .ok()
        .filter(|number| *number > 0)
        .ok_or_else(invalid)
}

fn fetch_json<T: DeserializeOwned>(
    client: &Client,
    url: &str,
    resource: &str,
) -> Result<T, String> {
    let response = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2026-03-10")
        .send()
        .map_err(|error| {
            if error.is_timeout() {
                "读取 GitHub 超时，请稍后重试。".to_string()
            } else {
                "无法连接 GitHub，请检查网络后重试。".to_string()
            }
        })?;

    let status = response.status();
    if !status.is_success() {
        let rate_limited = status == StatusCode::TOO_MANY_REQUESTS
            || (status == StatusCode::FORBIDDEN
                && (response
                    .headers()
                    .get("x-ratelimit-remaining")
                    .is_some_and(|remaining| remaining.as_bytes() == b"0")
                    || response.headers().contains_key("retry-after")));

        return Err(if rate_limited {
            "GitHub 匿名读取达到限额，请稍后重试。".to_string()
        } else if status.is_redirection() {
            format!("GitHub 的{resource}地址已变化，请核对当前绑定。")
        } else if status == StatusCode::NOT_FOUND || status == StatusCode::GONE {
            format!("找不到公开的 GitHub {resource}，请核对链接和可见性。")
        } else if status == StatusCode::FORBIDDEN || status == StatusCode::UNAUTHORIZED {
            "GitHub 拒绝匿名读取，请核对仓库是否公开。".to_string()
        } else if status.is_server_error() {
            "GitHub 暂时无法响应，请稍后重试。".to_string()
        } else {
            format!("读取 GitHub {resource}失败（HTTP {status}）。")
        });
    }

    response
        .json()
        .map_err(|_| format!("GitHub 返回的{resource}数据无法读取，请重试。"))
}

pub fn fetch_issue(url: &str) -> Result<Issue, String> {
    let number = parse_issue_number(url)?;
    let client = Client::builder()
        .user_agent("MyLoop-R1")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .redirect(Policy::none())
        .build()
        .map_err(|_| "无法初始化 GitHub 连接。".to_string())?;

    let repository_url = format!("{API_ROOT}/{BOUND_REPOSITORY}");
    let repository: RepositoryResponse = fetch_json(&client, &repository_url, "仓库")?;
    if repository.id == 0
        || !repository.full_name.eq_ignore_ascii_case(BOUND_REPOSITORY)
        || repository.default_branch.trim().is_empty()
    {
        return Err("GitHub 返回的仓库信息与当前绑定不符。".to_string());
    }

    let issue_url = format!("{repository_url}/issues/{number}");
    let issue: IssueResponse = fetch_json(&client, &issue_url, "Issue")?;
    if issue.pull_request.is_some() {
        return Err("此编号对应 Pull Request，请提供 GitHub Issue 的链接。".to_string());
    }
    if issue.number != number || parse_issue_number(&issue.html_url).ok() != Some(number) {
        return Err("GitHub 返回的 Issue 与当前链接不符。".to_string());
    }

    Ok(Issue {
        task_id: format!("github-{}-{number}", repository.id),
        number,
        title: issue.title,
        body: issue.body.unwrap_or_default(),
        url: issue.html_url,
        repository: repository.full_name,
        default_branch: repository.default_branch,
        state: issue.state,
        updated_at: issue.updated_at,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_issue_number;

    #[test]
    fn accepts_bound_issue_links() {
        assert_eq!(
            parse_issue_number("https://github.com/zhgqwx-del/my-loop/issues/1"),
            Ok(1)
        );
        assert_eq!(
            parse_issue_number(" HTTPS://GitHub.com/zhgqwx-del/My-Loop/issues/42 "),
            Ok(42)
        );
    }

    #[test]
    fn rejects_an_issue_outside_the_bound_route() {
        for link in [
            "http://github.com/zhgqwx-del/my-loop/issues/1",
            "https://github.com.example/zhgqwx-del/my-loop/issues/1",
            "https://user@github.com/zhgqwx-del/my-loop/issues/1",
            "https://github.com:444/zhgqwx-del/my-loop/issues/1",
            "https://github.com/other/my-loop/issues/1",
            "https://github.com/zhgqwx-del/my-loop/pull/1",
            "https://github.com/zhgqwx-del/my-loop/issues/0",
            "https://github.com/zhgqwx-del/my-loop/issues/+1",
            "https://github.com/zhgqwx-del/my-loop/issues/1#issuecomment-2",
            "https://github.com/zhgqwx-del/my-loop/issues/1?foo=bar",
            "https://github.com/zhgqwx-del/my-loop/issues/1/extra",
            "https://github.com/zhgqwx-del/my-loop/issues/18446744073709551616",
        ] {
            assert!(parse_issue_number(link).is_err(), "{link}");
        }
    }
}
