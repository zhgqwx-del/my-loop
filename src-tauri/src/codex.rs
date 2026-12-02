use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

pub struct RunOptions {
    pub executable: PathBuf,
    pub cwd: PathBuf,
    pub prompt: String,
    pub mode: Mode,
}

#[derive(Clone, Copy)]
pub enum Mode {
    Observe,
    Repair,
}

impl Mode {
    fn sandbox_name(self) -> &'static str {
        match self {
            Self::Observe => "read-only",
            Self::Repair => "workspace-write",
        }
    }

    fn sandbox_policy(self) -> Value {
        match self {
            Self::Observe => json!({"type": "readOnly", "networkAccess": false}),
            Self::Repair => json!({
                "type": "workspaceWrite",
                "writableRoots": [],
                "networkAccess": false,
                "excludeTmpdirEnvVar": true,
                "excludeSlashTmp": true,
            }),
        }
    }
}

pub struct Event {
    pub kind: &'static str,
    pub message: String,
    pub thread_id: Option<String>,
    pub turn_id: Option<String>,
    pub guidance_id: Option<i64>,
}

pub struct Guidance {
    pub id: i64,
    pub text: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Completed,
    Interrupted,
}

pub struct CheckOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

const INITIALIZE: i64 = 1;
const START_THREAD: i64 = 2;
const START_TURN: i64 = 3;
const INTERRUPT_TURN: i64 = 4;
const EXEC_CHECK: i64 = 5;
const TERMINATE_CHECK: i64 = 6;
const CHECK_PROCESS: &str = "myloop-r1-check";
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const CHECK_OUTPUT_BYTES: usize = 16 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(50);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const INTERRUPT_TIMEOUT: Duration = Duration::from_secs(3);
const EXIT_TIMEOUT: Duration = Duration::from_secs(1);
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

struct Server {
    process: Child,
    input: Option<ChildStdin>,
    output: mpsc::Receiver<Result<Value, &'static str>>,
}

impl Server {
    fn spawn(executable: &Path, cwd: &Path) -> Result<Self, String> {
        // Keep platform paths for the local CLI and its account. Do not pass through
        // the app's environment tokens, SSH agent socket, or cloud/runner settings.
        let local_environment = [
            "PATH",
            "HOME",
            "CODEX_HOME",
            "USER",
            "LOGNAME",
            "LANG",
            "LC_ALL",
            "LC_CTYPE",
            "TMPDIR",
            "TMP",
            "TEMP",
            "USERPROFILE",
            "SYSTEMROOT",
            "WINDIR",
            "APPDATA",
            "LOCALAPPDATA",
            "XDG_CONFIG_HOME",
            "XDG_DATA_HOME",
            "XDG_RUNTIME_DIR",
        ];
        let process = Command::new(executable)
            .env_clear()
            .envs(
                local_environment
                    .iter()
                    .filter_map(|key| std::env::var_os(key).map(|value| (key, value))),
            )
            .args([
                "app-server",
                "--stdio",
                "--disable",
                "hooks",
                "--disable",
                "apps",
                "--disable",
                "plugins",
                "--disable",
                "multi_agent_v2",
                "-c",
                "mcp_servers={}",
                "-c",
                "sandbox_mode=\"read-only\"",
                "-c",
                "approval_policy=\"never\"",
                "-c",
                "sandbox_workspace_write.writable_roots=[]",
                "-c",
                "sandbox_workspace_write.network_access=false",
                "-c",
                "sandbox_workspace_write.exclude_tmpdir_env_var=true",
                "-c",
                "sandbox_workspace_write.exclude_slash_tmp=true",
                "-c",
                "web_search=\"disabled\"",
                "-c",
                "allow_login_shell=false",
                "-c",
                "shell_environment_policy.inherit=\"core\"",
                "-c",
                "shell_environment_policy.experimental_use_profile=false",
                "-c",
                "shell_environment_policy.set={}",
                "-c",
                "memories.use_memories=false",
                "-c",
                "memories.generate_memories=false",
                "-c",
                "analytics.enabled=false",
            ])
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "无法启动 Codex App Server，请检查执行文件和工作目录。".to_string())?;

        let (sender, output) = mpsc::sync_channel(64);
        let mut server = Self {
            process,
            input: None,
            output,
        };
        server.input = server.process.stdin.take();
        let stdout = server
            .process
            .stdout
            .take()
            .ok_or("无法打开 Codex 进程的输出管道。")?;
        thread::Builder::new()
            .name("myloop-codex-stdout".to_string())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = Vec::new();
                loop {
                    line.clear();
                    let received = match reader
                        .by_ref()
                        .take((MAX_MESSAGE_BYTES + 1) as u64)
                        .read_until(b'\n', &mut line)
                    {
                        Ok(0) => break,
                        Ok(size) if size <= MAX_MESSAGE_BYTES => serde_json::from_slice(&line)
                            .map_err(|_| "Codex 返回了无效的协议消息。"),
                        Ok(_) => Err("Codex 协议消息超出了允许的大小。"),
                        Err(_) => Err("无法读取 Codex 的协议消息。"),
                    };
                    let failed = received.is_err();
                    if sender.send(received).is_err() || failed {
                        break;
                    }
                }
            })
            .map_err(|_| "无法启动 Codex 输出读取器。".to_string())?;
        Ok(server)
    }

    fn initialize(&mut self, stop: &AtomicBool) -> Result<bool, String> {
        self.request(INITIALIZE, "initialize", json!({"clientInfo": {"name": "myloop", "title": "MyLoop", "version": env!("CARGO_PKG_VERSION")}}))?;
        if self
            .reply(
                INITIALIZE,
                stop,
                "Codex 初始化失败，请确认本机 App Server 版本。",
            )?
            .is_none()
        {
            return Ok(false);
        }
        self.send(json!({"method": "initialized"}))?;
        Ok(true)
    }

    fn send(&mut self, message: Value) -> Result<(), String> {
        let mut line = serde_json::to_vec(&message).map_err(|_| "无法编码 Codex 协议请求。")?;
        line.push(b'\n');
        let input = self.input.as_mut().ok_or("Codex 输入管道已经关闭。")?;
        input
            .write_all(&line)
            .and_then(|_| input.flush())
            .map_err(|_| "无法向 Codex 发送协议请求。".to_string())
    }

    fn request(&mut self, id: i64, method: &'static str, params: Value) -> Result<(), String> {
        self.send(json!({"id": id, "method": method, "params": params}))
    }

    fn receive(&self) -> Result<Option<Value>, String> {
        match self.output.recv_timeout(POLL_INTERVAL) {
            Ok(Ok(message)) => Ok(Some(message)),
            Ok(Err(error)) => Err(error.to_string()),
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                Err("Codex 进程在返回运行结果前关闭了输出。".to_string())
            }
        }
    }

    fn reply(
        &mut self,
        id: i64,
        stop: &AtomicBool,
        failure: &'static str,
    ) -> Result<Option<Value>, String> {
        let deadline = Instant::now() + REQUEST_TIMEOUT;
        while !stop.load(Ordering::Acquire) && Instant::now() < deadline {
            let Some(message) = self.receive()? else {
                continue;
            };
            if let Some(method) = message["method"].as_str() {
                if let Some(id) = message.get("id") {
                    self.deny(id, method)?;
                    return Err("Codex 在运行初始化期间发起了此模式不支持的请求。".to_string());
                }
                continue;
            }
            if message["id"].as_i64() == Some(id) {
                return message
                    .get("result")
                    .cloned()
                    .map(Some)
                    .ok_or_else(|| failure.to_string());
            }
        }
        if stop.load(Ordering::Acquire) {
            return Ok(None);
        }
        Err("等待 Codex 初始化响应超时。".to_string())
    }

    fn deny(&mut self, id: &Value, method: &str) -> Result<(), String> {
        let rejection = match method {
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
                json!({"id": id, "result": {"decision": "decline"}})
            }
            "execCommandApproval" | "applyPatchApproval" => {
                json!({"id": id, "result": {"decision": {"denied": {"rejection": "MyLoop restricted mode"}}}})
            }
            "item/permissions/requestApproval" => {
                json!({"id": id, "result": {"permissions": {}, "scope": "turn"}})
            }
            "mcpServer/elicitation/request" => {
                json!({"id": id, "result": {"action": "decline", "content": null}})
            }
            _ => {
                json!({"id": id, "error": {"code": -32601, "message": "Unsupported in MyLoop restricted mode"}})
            }
        };
        self.send(rejection)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        // Close stdio before giving the server a short window to shut down itself.
        self.input.take();
        let deadline = Instant::now() + EXIT_TIMEOUT;
        while Instant::now() < deadline {
            match self.process.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(POLL_INTERVAL),
                Err(_) => break,
            }
        }
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn protocol_id(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| {
        !id.is_empty()
            && id.len() <= 128
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

fn report(
    emit: &mut impl FnMut(Event),
    kind: &'static str,
    message: &'static str,
    thread_id: Option<&str>,
    turn_id: Option<&str>,
) {
    emit(Event {
        kind,
        message: message.to_string(),
        thread_id: thread_id.map(str::to_owned),
        turn_id: turn_id.map(str::to_owned),
        guidance_id: None,
    });
}

struct PendingGuidance {
    id: i64,
    request_id: String,
    deadline: Instant,
}

struct GuidanceQueue {
    incoming: mpsc::Receiver<Guidance>,
    pending: Option<PendingGuidance>,
    thread_id: Option<String>,
    turn_id: Option<String>,
}

impl GuidanceQueue {
    fn send_next(&mut self, server: &mut Server, emit: &mut impl FnMut(Event)) {
        if let Some(pending) = &self.pending {
            if Instant::now() < pending.deadline {
                return;
            }
            let id = pending.id;
            self.pending = None;
            self.report(id, false, emit);
        }
        let (Some(thread_id), Some(turn_id)) = (&self.thread_id, &self.turn_id) else {
            return;
        };
        let Ok(guidance) = self.incoming.try_recv() else {
            return;
        };
        let request_id = format!("myloop-steer-{}", guidance.id);
        // expectedTurnId prevents a delayed request from joining a different turn.
        if server
            .send(json!({
                "id": request_id,
                "method": "turn/steer",
                "params": {
                    "threadId": thread_id,
                    "expectedTurnId": turn_id,
                    "input": [{"type": "text", "text": guidance.text}],
                },
            }))
            .is_err()
        {
            self.report(guidance.id, false, emit);
            return;
        }
        self.pending = Some(PendingGuidance {
            id: guidance.id,
            request_id,
            deadline: Instant::now() + REQUEST_TIMEOUT,
        });
    }

    fn handle_reply(&mut self, message: &Value, emit: &mut impl FnMut(Event)) -> bool {
        let Some(pending) = &self.pending else {
            return false;
        };
        if message.get("method").is_some() || message["id"] != pending.request_id {
            return false;
        }
        let acknowledged = Instant::now() < pending.deadline
            && message.get("error").is_none()
            && self
                .turn_id
                .as_deref()
                .is_some_and(|turn_id| message["result"]["turnId"] == turn_id);
        let id = pending.id;
        self.pending = None;
        self.report(id, acknowledged, emit);
        true
    }

    fn defer_remaining(&mut self, emit: &mut impl FnMut(Event)) {
        if let Some(pending) = self.pending.take() {
            self.report(pending.id, false, emit);
        }
        for guidance in self.incoming.try_iter() {
            self.report(guidance.id, false, emit);
        }
    }

    fn report(&self, id: i64, acknowledged: bool, emit: &mut impl FnMut(Event)) {
        let (kind, message) = if acknowledged {
            ("guidance_acknowledged", "Codex 已确认接收这条补充。")
        } else {
            ("guidance_deferred", "本轮未确认这条补充，已保留记录。")
        };
        emit(Event {
            kind,
            message: message.to_owned(),
            thread_id: self.thread_id.clone(),
            turn_id: self.turn_id.clone(),
            guidance_id: Some(id),
        });
    }
}

fn matches_workspace_path(value: &Value, cwd: &Path) -> bool {
    value.as_str().map(Path::new).is_some_and(|path| {
        path == cwd || (path.is_absolute() && path.canonicalize().is_ok_and(|actual| actual == cwd))
    })
}

fn verify_thread<'a>(result: &'a Value, mode: Mode, cwd: &Path) -> Result<&'a str, String> {
    let sandbox = &result["sandbox"];
    // Codex omits networkAccess when it has the schema's default false value.
    let no_network = sandbox
        .get("networkAccess")
        .map_or(true, |value| value.as_bool() == Some(false));
    let verified_scope = match mode {
        Mode::Observe => sandbox["type"] == "readOnly",
        Mode::Repair => {
            let cwd_only = sandbox.get("writableRoots").map_or(true, |roots| {
                roots
                    .as_array()
                    .is_some_and(|roots| match roots.as_slice() {
                        [] => true,
                        [root] => matches_workspace_path(root, cwd),
                        _ => false,
                    })
            });
            sandbox["type"] == "workspaceWrite"
                && matches_workspace_path(&result["cwd"], cwd)
                && cwd_only
                && sandbox["excludeTmpdirEnvVar"].as_bool() == Some(true)
                && sandbox["excludeSlashTmp"].as_bool() == Some(true)
        }
    };
    if !verified_scope || !no_network || result["approvalPolicy"] != "never" {
        return Err(match mode {
            Mode::Observe => "Codex 未确认只读、禁止工具联网且不升级权限的设置，运行已停止。",
            Mode::Repair => {
                "Codex 未确认仅可写任务目录、禁止工具联网且不升级权限的设置，修复已停止。"
            }
        }
        .to_owned());
    }
    protocol_id(&result["thread"]["id"]).ok_or_else(|| "Codex 没有返回有效的线程标识。".to_string())
}

pub fn run(
    options: RunOptions,
    stop: Arc<AtomicBool>,
    guidance: mpsc::Receiver<Guidance>,
    mut emit: impl FnMut(Event),
) -> Result<Outcome, String> {
    let mut guidance = GuidanceQueue {
        incoming: guidance,
        pending: None,
        thread_id: None,
        turn_id: None,
    };
    let result = run_session(options, &stop, &mut guidance, &mut emit);
    guidance.defer_remaining(&mut emit);
    result
}

fn run_session(
    options: RunOptions,
    stop: &AtomicBool,
    guidance: &mut GuidanceQueue,
    emit: &mut impl FnMut(Event),
) -> Result<Outcome, String> {
    if stop.load(Ordering::Acquire) {
        return Ok(Outcome::Interrupted);
    }
    let directory = match options.mode {
        Mode::Observe => options.cwd,
        Mode::Repair => options
            .cwd
            .canonicalize()
            .map_err(|_| "无法解析修复工作目录。")?,
    };
    let cwd = directory
        .to_str()
        .ok_or("Codex 工作目录需要有效的 UTF-8 路径。")?;
    let mut server = Server::spawn(&options.executable, &directory)?;
    report(
        emit,
        "server_started",
        "已启动本地 Codex App Server。",
        None,
        None,
    );
    if !server.initialize(stop)? {
        return Ok(Outcome::Interrupted);
    }
    server.request(
        START_THREAD,
        "thread/start",
        json!({
            "cwd": cwd, "sandbox": options.mode.sandbox_name(), "approvalPolicy": "never", "ephemeral": true,
        }),
    )?;
    let Some(result) = server.reply(
        START_THREAD,
        stop,
        "Codex 无法以指定权限启动线程，请检查本机配置和目录访问权限。",
    )?
    else {
        return Ok(Outcome::Interrupted);
    };
    let thread_id = verify_thread(&result, options.mode, &directory)?;
    guidance.thread_id = Some(thread_id.to_owned());
    report(
        emit,
        "thread_started",
        match options.mode {
            Mode::Observe => "已建立只读 Codex 线程。",
            Mode::Repair => "已建立仅可写任务目录的 Codex 线程。",
        },
        Some(thread_id),
        None,
    );
    if stop.load(Ordering::Acquire) {
        return Ok(Outcome::Interrupted);
    }
    server.request(
        START_TURN,
        "turn/start",
        json!({
            "threadId": thread_id,
            "input": [{"type": "text", "text": options.prompt}],
            "approvalPolicy": "never",
            "cwd": cwd,
            "sandboxPolicy": options.mode.sandbox_policy(),
        }),
    )?;
    run_turn(&mut server, thread_id, stop, guidance, emit)
}

pub fn run_check(
    executable: PathBuf,
    cwd: PathBuf,
    argv: Vec<String>,
    stop: Arc<AtomicBool>,
) -> Result<CheckOutput, String> {
    if stop.load(Ordering::Acquire) {
        return Err("回归检查已取消。".to_owned());
    }
    if argv.first().is_none_or(String::is_empty) {
        return Err("没有配置回归检查命令。".to_owned());
    }
    let directory = cwd.to_str().ok_or("回归检查目录需要有效的 UTF-8 路径。")?;
    let mut server = Server::spawn(&executable, &cwd)?;
    if !server.initialize(&stop)? || stop.load(Ordering::Acquire) {
        return Err("回归检查已取消。".to_owned());
    }
    server.request(
        EXEC_CHECK,
        "command/exec",
        json!({
            "command": argv,
            "cwd": directory,
            "processId": CHECK_PROCESS,
            "timeoutMs": CHECK_TIMEOUT.as_millis() as u64,
            "outputBytesCap": CHECK_OUTPUT_BYTES,
            "sandboxPolicy": Mode::Observe.sandbox_policy(),
        }),
    )?;

    let deadline = Instant::now() + CHECK_TIMEOUT + INTERRUPT_TIMEOUT;
    let failure = loop {
        if stop.load(Ordering::Acquire) {
            break "回归检查已取消。";
        }
        if Instant::now() >= deadline {
            break "等待回归检查回执超时。";
        }
        let Some(message) = server.receive()? else {
            continue;
        };
        if let Some(method) = message["method"].as_str() {
            if let Some(id) = message.get("id") {
                server.deny(id, method)?;
                break "回归检查发起了不支持的交互请求。";
            }
            continue;
        }
        if message["id"].as_i64() == Some(EXEC_CHECK) {
            return parse_check_output(&message["result"]);
        }
    };

    // A cancellation can race command exit. Give the server time to deliver
    // the original response before letting Drop close and reap the process.
    if server
        .request(
            TERMINATE_CHECK,
            "command/exec/terminate",
            json!({"processId": CHECK_PROCESS}),
        )
        .is_ok()
    {
        let deadline = Instant::now() + INTERRUPT_TIMEOUT;
        while Instant::now() < deadline {
            match server.receive() {
                Ok(Some(message)) if message["id"].as_i64() == Some(EXEC_CHECK) => break,
                Err(_) => break,
                _ => (),
            }
        }
    }
    Err(failure.to_owned())
}

fn parse_check_output(result: &Value) -> Result<CheckOutput, String> {
    let exit_code = result["exitCode"]
        .as_i64()
        .and_then(|code| i32::try_from(code).ok());
    let stdout = result["stdout"].as_str();
    let stderr = result["stderr"].as_str();
    let (Some(exit_code), Some(stdout), Some(stderr)) = (exit_code, stdout, stderr) else {
        return Err("Codex 未返回有效的回归检查回执。".to_owned());
    };
    if stdout.len() > CHECK_OUTPUT_BYTES || stderr.len() > CHECK_OUTPUT_BYTES {
        return Err("回归检查结果超过输出上限。".to_owned());
    }
    Ok(CheckOutput {
        exit_code,
        stdout: stdout.to_owned(),
        stderr: stderr.to_owned(),
    })
}

fn run_turn(
    server: &mut Server,
    thread_id: &str,
    stop: &AtomicBool,
    guidance: &mut GuidanceQueue,
    emit: &mut impl FnMut(Event),
) -> Result<Outcome, String> {
    let start_deadline = Instant::now() + REQUEST_TIMEOUT;
    let mut turn_id: Option<String> = None;
    let mut interrupt_deadline = None;
    let mut interrupt_sent = false;
    let mut agent_activity_reported = false;
    loop {
        let now = Instant::now();
        if stop.load(Ordering::Acquire) {
            interrupt_deadline.get_or_insert(now + INTERRUPT_TIMEOUT);
        }
        if let Some(deadline) = interrupt_deadline {
            if now >= deadline {
                report(
                    emit,
                    "turn_interrupted",
                    "未收到 Codex 中断回执，开始回收本地进程。",
                    Some(thread_id),
                    turn_id.as_deref(),
                );
                return Ok(Outcome::Interrupted);
            }
            if let Some(id) = &turn_id {
                if !interrupt_sent {
                    interrupt_sent = true;
                    if server
                        .request(
                            INTERRUPT_TURN,
                            "turn/interrupt",
                            json!({"threadId": thread_id, "turnId": id}),
                        )
                        .is_err()
                    {
                        report(
                            emit,
                            "turn_interrupted",
                            "无法向 Codex 发送中断请求，开始回收本地进程。",
                            Some(thread_id),
                            Some(id),
                        );
                        return Ok(Outcome::Interrupted);
                    }
                    report(
                        emit,
                        "interrupt_requested",
                        "已请求 Codex 中断当前轮。",
                        Some(thread_id),
                        Some(id),
                    );
                }
            }
        } else if turn_id.is_none() && now >= start_deadline {
            return Err("等待 Codex 开始当前轮超时。".to_string());
        }
        if interrupt_deadline.is_none() {
            guidance.send_next(server, emit);
        }

        let message = match server.receive() {
            Ok(Some(message)) => message,
            Ok(None) => continue,
            Err(_) if interrupt_deadline.is_some() => {
                report(
                    emit,
                    "turn_interrupted",
                    "Codex 已断开连接，未返回中断回执。",
                    Some(thread_id),
                    turn_id.as_deref(),
                );
                return Ok(Outcome::Interrupted);
            }
            Err(error) => return Err(error),
        };
        if guidance.handle_reply(&message, emit) {
            continue;
        }
        let method = message["method"].as_str();
        let params = &message["params"];
        if let (Some(method), Some(id)) = (method, message.get("id")) {
            server.deny(id, method)?;
            let (kind, text) = match method {
                "item/commandExecution/requestApproval"
                | "item/fileChange/requestApproval"
                | "item/permissions/requestApproval"
                | "execCommandApproval"
                | "applyPatchApproval" => ("approval_denied", "已拒绝 Codex 的权限升级请求。"),
                _ => {
                    interrupt_deadline.get_or_insert_with(|| Instant::now() + INTERRUPT_TIMEOUT);
                    (
                        "input_unsupported",
                        "Codex 请求了当前运行不支持的输入，将中断本轮。",
                    )
                }
            };
            report(emit, kind, text, Some(thread_id), turn_id.as_deref());
            continue;
        }

        let start_response = message["id"].as_i64() == Some(START_TURN);
        let turn_notification = [Some("turn/started"), Some("turn/completed")].contains(&method)
            && params["threadId"] == thread_id;
        if start_response || turn_notification {
            let turn = if start_response {
                &message["result"]["turn"]
            } else {
                &params["turn"]
            };
            let Some(id) = protocol_id(&turn["id"]) else {
                return Err("Codex 未能开始本轮，请检查本机登录、模型可用性与连接。".to_string());
            };
            if turn_id.as_deref().is_some_and(|current| current != id) {
                continue;
            }
            if method != Some("turn/completed") && turn["status"] == "inProgress" {
                guidance.turn_id.get_or_insert_with(|| id.to_owned());
            }
            if turn_id.is_none() {
                turn_id = Some(id.to_owned());
                report(
                    emit,
                    "turn_started",
                    "Codex 已开始处理当前轮。",
                    Some(thread_id),
                    Some(id),
                );
            }
            if method == Some("turn/completed") {
                return match turn["status"].as_str() {
                    Some("completed") => {
                        report(
                            emit,
                            "turn_completed",
                            "Codex 当前轮已完成。",
                            Some(thread_id),
                            Some(id),
                        );
                        Ok(Outcome::Completed)
                    }
                    Some("interrupted") => {
                        report(
                            emit,
                            "turn_interrupted",
                            "Codex 已确认当前轮中断。",
                            Some(thread_id),
                            Some(id),
                        );
                        Ok(Outcome::Interrupted)
                    }
                    Some("failed") if interrupt_deadline.is_some() => {
                        report(
                            emit,
                            "turn_interrupted",
                            "Codex 在等待中断回执期间结束了当前轮。",
                            Some(thread_id),
                            Some(id),
                        );
                        Ok(Outcome::Interrupted)
                    }
                    Some("failed") => {
                        Err("Codex 当前轮失败，请检查本机登录、模型可用性与连接。".to_string())
                    }
                    _ => Err("Codex 返回了无法识别的运行结果。".to_string()),
                };
            }
            continue;
        }

        if interrupt_deadline.is_some() {
            continue;
        }
        let Some(id) = turn_id.as_deref() else {
            continue;
        };
        if params["threadId"] != thread_id || params["turnId"] != id {
            continue;
        }
        // Forward only event labels. Raw protocol payloads and diagnostics may contain secrets.
        let progress = match (method, params["item"]["type"].as_str()) {
            (Some("item/agentMessage/delta"), _) | (Some("item/started"), Some("agentMessage"))
                if !agent_activity_reported =>
            {
                agent_activity_reported = true;
                Some(("agent_activity", "Codex 正在生成回复。"))
            }
            (Some("item/started"), Some("commandExecution")) => {
                Some(("tool_started", "Codex 开始执行受沙箱约束的本地命令。"))
            }
            (Some("item/completed"), Some("commandExecution")) => {
                Some(("tool_completed", "Codex 已结束一项本地命令。"))
            }
            _ => None,
        };
        if let Some((kind, text)) = progress {
            report(emit, kind, text, Some(thread_id), Some(id));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guidance_needs_the_exact_request_and_turn_acknowledgement() {
        let (_, incoming) = mpsc::channel();
        let mut queue = GuidanceQueue {
            incoming,
            pending: None,
            thread_id: Some("thread-1".into()),
            turn_id: Some("turn-1".into()),
        };
        for (reply, kind) in [
            (
                json!({"result": {"turnId": "turn-1"}}),
                "guidance_acknowledged",
            ),
            (json!({"result": {"turnId": "turn-2"}}), "guidance_deferred"),
            (json!({"error": {"code": -32602}}), "guidance_deferred"),
        ] {
            queue.pending = Some(PendingGuidance {
                id: 7,
                request_id: "myloop-steer-7".into(),
                deadline: Instant::now() + REQUEST_TIMEOUT,
            });
            let mut events = Vec::new();
            let mut unrelated = reply.clone();
            unrelated["id"] = json!("myloop-steer-8");
            assert!(!queue.handle_reply(&unrelated, &mut |event| events.push(event)));
            assert!(events.is_empty());

            let mut reply = reply;
            reply["id"] = json!("myloop-steer-7");
            assert!(queue.handle_reply(&reply, &mut |event| events.push(event)));
            assert_eq!(events[0].kind, kind);
            assert_eq!(events[0].guidance_id, Some(7));
            assert_eq!(events[0].turn_id.as_deref(), Some("turn-1"));
        }
    }

    #[test]
    fn accepts_only_verified_read_only_threads() {
        let cwd = Path::new("/checkout");
        let mut reply = json!({
            "sandbox": {"type": "readOnly"},
            "approvalPolicy": "never",
            "thread": {"id": "thread-1"},
        });
        assert_eq!(
            verify_thread(&reply, Mode::Observe, cwd).unwrap(),
            "thread-1"
        );
        reply["sandbox"]["networkAccess"] = json!(true);
        assert!(verify_thread(&reply, Mode::Observe, cwd).is_err());
        reply["sandbox"]["networkAccess"] = json!(false);
        reply["approvalPolicy"] = json!("on-request");
        assert!(verify_thread(&reply, Mode::Observe, cwd).is_err());
        reply["approvalPolicy"] = json!("never");
        reply["sandbox"]["type"] = json!("workspaceWrite");
        assert!(verify_thread(&reply, Mode::Observe, cwd).is_err());
    }

    #[test]
    fn repair_scope_excludes_other_paths_network_and_temp() {
        let cwd = Path::new("/checkout");
        let reply = json!({
            "sandbox": Mode::Repair.sandbox_policy(),
            "cwd": "/checkout",
            "approvalPolicy": "never",
            "thread": {"id": "thread-1"},
        });
        assert_eq!(
            verify_thread(&reply, Mode::Repair, cwd).unwrap(),
            "thread-1"
        );
        let mut reported_root = reply.clone();
        reported_root["sandbox"]["writableRoots"] = json!(["/checkout"]);
        assert!(verify_thread(&reported_root, Mode::Repair, cwd).is_ok());
        for (key, value) in [
            ("type", json!("readOnly")),
            ("writableRoots", json!(["/outside"])),
            ("writableRoots", json!(["/checkout", "/outside"])),
            ("networkAccess", json!(true)),
            ("excludeTmpdirEnvVar", json!(false)),
            ("excludeSlashTmp", Value::Null),
        ] {
            let mut unexpected = reply.clone();
            unexpected["sandbox"][key] = value;
            assert!(verify_thread(&unexpected, Mode::Repair, cwd).is_err());
        }
        let mut unexpected = reply;
        unexpected["cwd"] = json!("/outside");
        assert!(verify_thread(&unexpected, Mode::Repair, cwd).is_err());
    }
}
