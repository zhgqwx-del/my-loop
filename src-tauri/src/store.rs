use crate::{
    candidate::{Candidate, Profile},
    codex,
    github::Issue,
    publish::PullRequest,
    workspace::Prepared,
};
use fs2::FileExt;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, Sender},
    Arc, Mutex, MutexGuard,
};

pub struct Job {
    pub id: i64,
    pub issue: Issue,
    pub directory: PathBuf,
    pub stop: Arc<AtomicBool>,
    pub mode: codex::Mode,
    pub profile: Option<Profile>,
    pub guidance: Option<Receiver<codex::Guidance>>,
    pub carried: Vec<String>,
}

pub struct PublishJob {
    pub id: i64,
    pub directory: PathBuf,
    pub candidate: Candidate,
    pub issue_number: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    issue: Option<Issue>,
    run: Option<Run>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    id: String,
    task_id: String,
    status: String,
    mode: String,
    work_directory: Option<String>,
    baseline_sha: Option<String>,
    thread_id: Option<String>,
    turn_id: Option<String>,
    error: Option<String>,
    profile: Option<Profile>,
    resumed_from: Option<String>,
    issue_matches: bool,
    retains_delivery: bool,
    guidance: Vec<GuidanceRecord>,
    candidate: Option<Candidate>,
    events: Vec<Event>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    sequence: i64,
    kind: String,
    message: String,
    created_at: String,
}

#[derive(Serialize)]
struct GuidanceRecord {
    id: i64,
    text: String,
    status: String,
}

struct Active {
    id: i64,
    stop: Arc<AtomicBool>,
    guidance: Sender<codex::Guidance>,
}

struct Inner {
    db: Connection,
    active: Option<Active>,
    publishing: Option<i64>,
}

impl Inner {
    fn busy(&self) -> bool {
        self.active.is_some() || self.publishing.is_some()
    }
}

pub struct Store {
    inner: Mutex<Inner>,
    directory: PathBuf,
    quit: AtomicBool,
    _lock: File,
}

fn storage_error(error: impl std::fmt::Display) -> String {
    format!("本地任务记录无法访问。{error}")
}

impl Store {
    pub fn open(directory: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&directory).map_err(storage_error)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(directory.join("instance.lock"))
            .map_err(storage_error)?;
        FileExt::try_lock_exclusive(&lock)
            .map_err(|_| "已有 MyLoop 正在使用该工作目录。".to_owned())?;
        let db = Connection::open(directory.join("myloop.sqlite3")).map_err(storage_error)?;
        db.execute_batch(
            "PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS issue (task_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS selection (
               id INTEGER PRIMARY KEY CHECK(id=1), task_id TEXT NOT NULL REFERENCES issue(task_id)
             );
             CREATE TABLE IF NOT EXISTS run (
               id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES issue(task_id),
               issue_snapshot TEXT NOT NULL, status TEXT NOT NULL, work_directory TEXT, baseline_sha TEXT,
               thread_id TEXT, turn_id TEXT, error TEXT
             );
             CREATE INDEX IF NOT EXISTS run_task ON run(task_id,id);
             CREATE TABLE IF NOT EXISTS delivery (
               run_id INTEGER PRIMARY KEY REFERENCES run(id), mode TEXT NOT NULL, candidate TEXT
             );
             CREATE TABLE IF NOT EXISTS attempt_settings (
               run_id INTEGER PRIMARY KEY REFERENCES run(id), profile TEXT,
               resumed_from INTEGER REFERENCES run(id)
             );
             CREATE TABLE IF NOT EXISTS guidance (
               id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES run(id),
               text TEXT NOT NULL, status TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS guidance_run ON guidance(run_id,id);
             CREATE TABLE IF NOT EXISTS event (
               sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES run(id),
               kind TEXT NOT NULL, message TEXT NOT NULL,
               created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
             );
             CREATE INDEX IF NOT EXISTS event_run ON event(run_id,sequence);
             BEGIN;
             INSERT INTO event(run_id,kind,message)
               SELECT id,'interrupted','上次应用退出，运行未收到结束确认。' FROM run
               WHERE status IN ('starting','running','stopping','checking');
             UPDATE run SET status='interrupted' WHERE status IN ('starting','running','stopping','checking');
             UPDATE guidance SET status='deferred' WHERE status='pending';
             UPDATE delivery SET candidate=json_set(candidate, '$.publishing', json('false'),
               '$.publishError', '上次发布尚未确认。重试时会先核对 GitHub。')
               WHERE json_extract(candidate,'$.publishing')=1;
             COMMIT;",
        ).map_err(storage_error)?;
        Ok(Self {
            inner: Mutex::new(Inner {
                db,
                active: None,
                publishing: None,
            }),
            directory,
            quit: AtomicBool::new(false),
            _lock: lock,
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, Inner>, String> {
        self.inner.lock().map_err(storage_error)
    }

    pub fn snapshot(&self) -> Result<Snapshot, String> {
        let inner = self.lock()?;
        snapshot_from(&inner.db)
    }

    pub fn import(&self, issue: Issue) -> Result<Snapshot, String> {
        let mut inner = self.lock()?;
        if inner.busy() {
            return Err("请先完成或停止当前运行，再导入工单。".to_owned());
        }
        let payload = serde_json::to_string(&issue).map_err(storage_error)?;
        let tx = inner.db.transaction().map_err(storage_error)?;
        tx.execute(
            "INSERT INTO issue(task_id,snapshot) VALUES (?1,?2)
             ON CONFLICT(task_id) DO UPDATE SET snapshot=excluded.snapshot",
            params![issue.task_id, payload],
        )
        .map_err(storage_error)?;
        tx.execute(
            "INSERT INTO selection(id,task_id) VALUES (1,?1)
             ON CONFLICT(id) DO UPDATE SET task_id=excluded.task_id",
            [&issue.task_id],
        )
        .map_err(storage_error)?;
        let snapshot = snapshot_from(&tx)?;
        tx.commit().map_err(storage_error)?;
        Ok(snapshot)
    }

    pub fn begin(
        &self,
        task_id: &str,
        mode: codex::Mode,
        profile: Option<Profile>,
        resumed_from: Option<i64>,
    ) -> Result<(Job, Snapshot), String> {
        let mut inner = self.lock()?;
        if inner.busy() || self.quit_after_run() {
            return Err("已有活动运行。".to_owned());
        }
        let tx = inner.db.transaction().map_err(storage_error)?;
        let payload: String = tx.query_row(
            "SELECT issue.snapshot FROM selection JOIN issue USING(task_id) WHERE selection.task_id=?1",
            [task_id], |row| row.get(0),
        ).optional().map_err(storage_error)?.ok_or_else(|| "请先导入并选中 GitHub Issue。".to_owned())?;
        let issue: Issue = serde_json::from_str(&payload).map_err(storage_error)?;
        if latest_run(&tx, task_id)?.is_some_and(|run| run.retains_delivery) {
            return Err("请继续处理这个工单已有的候选或草稿回执。".to_owned());
        }
        if matches!(mode, codex::Mode::Repair) {
            if issue.state != "open" || issue.default_branch != "main" || profile.is_none() {
                return Err("请在已绑定仓库的 main 上选择开放的 Issue 和检查方案。".to_owned());
            }
            let published: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM delivery JOIN run ON run.id=delivery.run_id
                 WHERE run.task_id=?1 AND json_type(delivery.candidate,'$.pr')='object')",
                    [task_id],
                    |row| row.get(0),
                )
                .map_err(storage_error)?;
            if published {
                return Err("此试点已经有草稿 PR，请在 GitHub 继续复核。".to_owned());
            }
        }
        let carried = if let Some(previous) = resumed_from {
            let eligible: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM run WHERE id=?1 AND task_id=?2
                 AND status IN ('failed','interrupted') AND id=(SELECT max(id) FROM run WHERE task_id=?2))",
                params![previous,task_id], |row| row.get(0),
            ).map_err(storage_error)?;
            if !eligible {
                return Err("该尝试已变化，请刷新后重试。".to_owned());
            }
            load_guidance(&tx, previous)?
                .into_iter()
                .map(|item| item.text)
                .collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        tx.execute(
            "INSERT INTO run(task_id,issue_snapshot,status) VALUES (?1,?2,'starting')",
            params![task_id, payload],
        )
        .map_err(storage_error)?;
        let id = tx.last_insert_rowid();
        let stored_mode = match mode {
            codex::Mode::Observe => "observe",
            codex::Mode::Repair => "repair",
        };
        tx.execute(
            "INSERT INTO delivery(run_id,mode) VALUES (?1,?2)",
            params![id, stored_mode],
        )
        .map_err(storage_error)?;
        let stored_profile = profile
            .map(|value| serde_json::to_string(&value))
            .transpose()
            .map_err(storage_error)?;
        tx.execute(
            "INSERT INTO attempt_settings(run_id,profile,resumed_from) VALUES (?1,?2,?3)",
            params![id, stored_profile, resumed_from],
        )
        .map_err(storage_error)?;
        insert_event(&tx, id, "starting", "已提交 Codex 启动请求。")?;
        if let Some(previous) = resumed_from {
            insert_event(
                &tx,
                id,
                "resumed",
                &format!(
                    "从尝试 #{previous} 继续。已保留上次工单和补充说明，正在准备新的隔离工作目录。"
                ),
            )?;
            for text in &carried {
                tx.execute(
                    "INSERT INTO guidance(run_id,text,status) VALUES (?1,?2,'carried')",
                    params![id, text],
                )
                .map_err(storage_error)?;
            }
        }
        let snapshot = snapshot_from(&tx)?;
        tx.commit().map_err(storage_error)?;
        let stop = Arc::new(AtomicBool::new(false));
        let (sender, receiver) = mpsc::channel();
        inner.active = Some(Active {
            id,
            stop: stop.clone(),
            guidance: sender,
        });
        let directory = self.directory.join("runs").join(format!("run-{id}"));
        Ok((
            Job {
                id,
                issue,
                directory,
                stop,
                mode,
                profile,
                guidance: Some(receiver),
                carried,
            },
            snapshot,
        ))
    }

    pub fn retry(&self, run_id: &str) -> Result<(Job, Snapshot), String> {
        let snapshot = self.snapshot()?;
        let run = snapshot
            .run
            .filter(|run| {
                run.id == run_id && matches!(run.status.as_str(), "failed" | "interrupted")
            })
            .ok_or("请先选中已停止或失败的当前尝试。")?;
        let previous: i64 = run.id.parse().map_err(|_| "运行标识无效。".to_owned())?;
        let mode = if run.mode == "repair" {
            codex::Mode::Repair
        } else {
            codex::Mode::Observe
        };
        let profile = match mode {
            codex::Mode::Repair => run.profile.or(Some(Profile::Workbench)),
            codex::Mode::Observe => None,
        };
        self.begin(&run.task_id, mode, profile, Some(previous))
    }

    pub fn send_guidance(&self, run_id: &str, text: &str) -> Result<Snapshot, String> {
        let text = text.trim();
        if text.is_empty() || text.chars().count() > 500 {
            return Err("请填写 1–500 个字符的补充说明。".to_owned());
        }
        let mut inner = self.lock()?;
        let id: i64 = run_id.parse().map_err(|_| "运行标识无效。".to_owned())?;
        let sender = inner
            .active
            .as_ref()
            .filter(|active| active.id == id)
            .map(|active| active.guidance.clone())
            .ok_or("该尝试已结束，请刷新查看状态。")?;
        let tx = inner.db.transaction().map_err(storage_error)?;
        let accepts: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM run WHERE id=?1 AND status IN ('starting','running'))",
                [id],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if !accepts {
            return Err("当前尝试已停止接收补充。".to_owned());
        }
        tx.execute(
            "INSERT INTO guidance(run_id,text,status) VALUES (?1,?2,'pending')",
            params![id, text],
        )
        .map_err(storage_error)?;
        let guidance_id = tx.last_insert_rowid();
        insert_event(
            &tx,
            id,
            "guidance_pending",
            "补充说明已记录，等待 Codex 回执。",
        )?;
        tx.commit().map_err(storage_error)?;
        if sender
            .send(codex::Guidance {
                id: guidance_id,
                text: text.to_owned(),
            })
            .is_err()
        {
            let tx = inner.db.transaction().map_err(storage_error)?;
            tx.execute(
                "UPDATE guidance SET status='deferred' WHERE id=?1",
                [guidance_id],
            )
            .map_err(storage_error)?;
            insert_event(
                &tx,
                id,
                "guidance_deferred",
                "当前轮已关闭。这条补充未确认接收，已保留记录。",
            )?;
            tx.commit().map_err(storage_error)?;
        }
        snapshot_from(&inner.db)
    }

    pub fn note(&self, id: i64, kind: &str, message: &str) -> Result<(), String> {
        insert_event(&self.lock()?.db, id, kind, message)
    }

    pub fn set_workspace(&self, id: i64, prepared: &Prepared) -> Result<(), String> {
        let mut inner = self.lock()?;
        let tx = inner.db.transaction().map_err(storage_error)?;
        tx.execute(
            "UPDATE run SET work_directory=?1,baseline_sha=?2 WHERE id=?3",
            params![prepared.directory.to_string_lossy(), prepared.baseline, id],
        )
        .map_err(storage_error)?;
        insert_event(&tx, id, "workspace", "独立工作目录已就绪，基线已记录。")?;
        tx.commit().map_err(storage_error)
    }

    pub fn record(&self, id: i64, event: codex::Event) -> Result<(), String> {
        let mut inner = self.lock()?;
        let tx = inner.db.transaction().map_err(storage_error)?;
        tx.execute(
            "UPDATE run SET thread_id=coalesce(?1,thread_id), turn_id=coalesce(?2,turn_id),
               status=CASE WHEN status='starting' AND ?3='turn_started' THEN 'running' ELSE status END
               WHERE id=?4",
            params![event.thread_id, event.turn_id, event.kind, id],
        ).map_err(storage_error)?;
        if let Some(guidance_id) = event.guidance_id {
            let status = match event.kind {
                "guidance_acknowledged" => "accepted",
                "guidance_deferred" => "deferred",
                _ => return Err("收到未识别的补充说明回执。".to_owned()),
            };
            tx.execute(
                "UPDATE guidance SET status=?1 WHERE id=?2 AND run_id=?3 AND status='pending'",
                params![status, guidance_id, id],
            )
            .map_err(storage_error)?;
        }
        insert_event(&tx, id, event.kind, &event.message)?;
        tx.commit().map_err(storage_error)
    }

    pub fn request_stop(&self, run_id: &str) -> Result<Snapshot, String> {
        let mut inner = self.lock()?;
        let id = run_id
            .parse::<i64>()
            .map_err(|_| "运行标识无效。".to_owned())?;
        if inner.active.as_ref().map(|run| run.id) != Some(id) {
            return snapshot_from(&inner.db);
        }
        mark_stop(&mut inner)?;
        snapshot_from(&inner.db)
    }

    pub fn stop_before_quit(&self) -> bool {
        let Ok(mut inner) = self.lock() else {
            return false;
        };
        if let Some(run) = &inner.active {
            self.quit.store(true, Ordering::Release);
            run.stop.store(true, Ordering::Release);
            let _ = mark_stop(&mut inner);
            return true;
        }
        if inner.publishing.is_some() {
            self.quit.store(true, Ordering::Release);
            return true;
        }
        false
    }

    pub fn quit_after_run(&self) -> bool {
        self.quit.load(Ordering::Acquire)
    }

    pub fn finish(&self, id: i64, result: Result<codex::Outcome, String>) -> Result<(), String> {
        let mut inner = self.lock()?;
        let was_stopped = inner
            .active
            .as_ref()
            .is_some_and(|run| run.id == id && run.stop.load(Ordering::Acquire));
        let (status, message, error) = match result {
            Ok(_) if was_stopped => ("interrupted", "本次运行已停止。", None),
            Ok(codex::Outcome::Completed) => ("completed", "本次运行已完成。", None),
            Ok(codex::Outcome::Interrupted) => ("interrupted", "本次运行已停止。", None),
            Err(error) => ("failed", "本次运行已结束，请查看异常原因。", Some(error)),
        };
        let tx = inner.db.transaction().map_err(storage_error)?;
        tx.execute(
            "UPDATE run SET status=?1,error=?2 WHERE id=?3",
            params![status, error, id],
        )
        .map_err(storage_error)?;
        let deferred = tx
            .execute(
                "UPDATE guidance SET status='deferred' WHERE run_id=?1 AND status='pending'",
                [id],
            )
            .map_err(storage_error)?;
        if deferred > 0 {
            insert_event(
                &tx,
                id,
                "guidance_deferred",
                "结束前未确认接收的说明已保留记录。",
            )?;
        }
        insert_event(&tx, id, status, message)?;
        tx.commit().map_err(storage_error)?;
        inner.active = None;
        Ok(())
    }

    pub fn checking(&self, id: i64) -> Result<bool, String> {
        let mut inner = self.lock()?;
        let tx = inner.db.transaction().map_err(storage_error)?;
        let changed = tx
            .execute(
                "UPDATE run SET status='checking' WHERE id=?1 AND status='running'",
                [id],
            )
            .map_err(storage_error)?;
        if changed == 0 {
            return Ok(false);
        }
        insert_event(
            &tx,
            id,
            "checking",
            "Codex 已结束修复，正在核对候选并运行回归。",
        )?;
        tx.commit().map_err(storage_error)?;
        Ok(true)
    }

    pub fn save_candidate(&self, id: i64, candidate: &Candidate) -> Result<(), String> {
        let inner = self.lock()?;
        update_candidate(&inner.db, id, candidate)
    }

    pub fn begin_publish(&self, run_id: &str, sha: &str) -> Result<(PublishJob, Snapshot), String> {
        let mut inner = self.lock()?;
        if inner.busy() || self.quit_after_run() {
            return Err("已有正在执行的操作。".to_owned());
        }
        let id = run_id
            .parse::<i64>()
            .map_err(|_| "运行标识无效。".to_owned())?;
        let snapshot = snapshot_from(&inner.db)?;
        let issue = snapshot.issue.as_ref().ok_or("请先选择工单。")?;
        let issue_number = issue.number;
        let run = snapshot
            .run
            .filter(|run| run.id == run_id && run.status == "completed" && run.mode == "repair")
            .ok_or("请刷新并复核当前候选。")?;
        let directory = PathBuf::from(run.work_directory.ok_or("该候选没有可用的工作目录。")?);
        let expected = self
            .directory
            .join("runs")
            .join(format!("run-{id}"))
            .join("checkout");
        if directory != expected {
            return Err("工作目录与当前运行的记录不符。".to_owned());
        }
        let required_checks = run
            .profile
            .map_or(2, |profile| profile.verification().len());
        let mut candidate = run
            .candidate
            .filter(|candidate| {
                candidate.verified
                    && candidate.sha == sha
                    && !candidate.publishing
                    && candidate.checks.len() == required_checks
                    && candidate.checks.iter().all(|check| check.exit_code == 0)
            })
            .ok_or("候选已变化或检查尚未通过，请重新核对。")?;
        if candidate.pr.is_none() && (!run.issue_matches || issue.state != "open") {
            return Err("工单已关闭或验收资料已更新，请核对后再交付。".to_owned());
        }
        candidate.publishing = true;
        candidate.publish_error = None;
        let tx = inner.db.transaction().map_err(storage_error)?;
        update_candidate(&tx, id, &candidate)?;
        insert_event(
            &tx,
            id,
            "publishing",
            "已确认受测候选，正在核对 GitHub 草稿交付。",
        )?;
        let snapshot = snapshot_from(&tx)?;
        tx.commit().map_err(storage_error)?;
        inner.publishing = Some(id);
        Ok((
            PublishJob {
                id,
                directory,
                candidate,
                issue_number,
            },
            snapshot,
        ))
    }

    pub fn finish_publish(
        &self,
        mut job: PublishJob,
        result: Result<PullRequest, String>,
    ) -> Result<(), String> {
        let mut inner = self.lock()?;
        inner.publishing = None;
        job.candidate.publishing = false;
        let (kind, message) = match result {
            Ok(pr) => {
                let reused = job.candidate.pr.is_some();
                job.candidate.pr = Some(pr);
                if reused {
                    (
                        "reconciled",
                        "已复用 GitHub 上的原草稿 PR，候选与回执一致。",
                    )
                } else {
                    (
                        "published",
                        "GitHub 草稿 PR 已核对，候选 SHA 与检查记录一致。",
                    )
                }
            }
            Err(error) => {
                job.candidate.publish_error = Some(error);
                ("publish_failed", "草稿 PR 尚未确认，请核对错误和远端状态。")
            }
        };
        let tx = inner.db.transaction().map_err(storage_error)?;
        update_candidate(&tx, job.id, &job.candidate)?;
        insert_event(&tx, job.id, kind, message)?;
        tx.commit().map_err(storage_error)
    }
}

fn update_candidate(db: &Connection, id: i64, candidate: &Candidate) -> Result<(), String> {
    let payload = serde_json::to_string(candidate).map_err(storage_error)?;
    db.execute(
        "UPDATE delivery SET candidate=?1 WHERE run_id=?2",
        params![payload, id],
    )
    .map_err(storage_error)?;
    Ok(())
}

fn mark_stop(inner: &mut Inner) -> Result<(), String> {
    let Some(run) = &inner.active else {
        return Ok(());
    };
    run.stop.store(true, Ordering::Release);
    let tx = inner.db.transaction().map_err(storage_error)?;
    let changed = tx
        .execute(
            "UPDATE run SET status='stopping' WHERE id=?1 AND status!='stopping'",
            [run.id],
        )
        .map_err(storage_error)?;
    if changed > 0 {
        insert_event(&tx, run.id, "stopping", "已请求停止，等待运行确认。")?;
    }
    tx.commit().map_err(storage_error)
}

fn insert_event(db: &Connection, id: i64, kind: &str, message: &str) -> Result<(), String> {
    db.execute(
        "INSERT INTO event(run_id,kind,message) VALUES (?1,?2,?3)",
        params![id, kind, message],
    )
    .map_err(storage_error)?;
    Ok(())
}

fn snapshot_from(db: &Connection) -> Result<Snapshot, String> {
    let payload: Option<String> = db
        .query_row(
            "SELECT issue.snapshot FROM selection JOIN issue USING(task_id) WHERE selection.id=1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?;
    let issue: Option<Issue> = payload
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(storage_error)?;
    let run = issue
        .as_ref()
        .map(|issue| latest_run(db, &issue.task_id))
        .transpose()?
        .flatten();
    Ok(Snapshot { issue, run })
}

fn latest_run(db: &Connection, task_id: &str) -> Result<Option<Run>, String> {
    let row = db
        .query_row(
            "SELECT run.id,status,work_directory,baseline_sha,thread_id,turn_id,error,
                    coalesce(delivery.mode,'observe'),delivery.candidate,attempt_settings.profile,attempt_settings.resumed_from,
                    json_extract(run.issue_snapshot,'$.title') IS json_extract(issue.snapshot,'$.title')
                    AND json_extract(run.issue_snapshot,'$.body') IS json_extract(issue.snapshot,'$.body')
                    AND json_extract(run.issue_snapshot,'$.state') IS json_extract(issue.snapshot,'$.state')
                    AND json_extract(run.issue_snapshot,'$.defaultBranch') IS json_extract(issue.snapshot,'$.defaultBranch')
             FROM run JOIN issue USING(task_id) LEFT JOIN delivery ON delivery.run_id=run.id
             LEFT JOIN attempt_settings ON attempt_settings.run_id=run.id
             WHERE task_id=?1 ORDER BY run.id DESC LIMIT 1",
            [task_id],
            |row| {
                let id: i64 = row.get(0)?;
                Ok((
                    id,
                    Run {
                        id: id.to_string(),
                        task_id: task_id.to_owned(),
                        status: row.get(1)?,
                        work_directory: row.get(2)?,
                        baseline_sha: row.get(3)?,
                        thread_id: row.get(4)?,
                        turn_id: row.get(5)?,
                        error: row.get(6)?,
                        mode: row.get(7)?,
                        profile: None,
                        resumed_from: row.get::<_, Option<i64>>(10)?.map(|previous| previous.to_string()),
                        issue_matches: row.get(11)?,
                        retains_delivery: false,
                        guidance: Vec::new(),
                        candidate: None,
                        events: Vec::new(),
                    },
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                ))
            },
        )
        .optional()
        .map_err(storage_error)?;
    let Some((id, mut run, candidate, profile)) = row else {
        return Ok(None);
    };
    run.candidate = candidate
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(storage_error)?;
    run.profile = profile
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(storage_error)?;
    run.guidance = load_guidance(db, id)?;
    let mut statement = db
        .prepare(
            "SELECT sequence,kind,message,created_at FROM event WHERE run_id=?1 ORDER BY sequence",
        )
        .map_err(storage_error)?;
    run.events = statement
        .query_map([id], |row| {
            Ok(Event {
                sequence: row.get(0)?,
                kind: row.get(1)?,
                message: row.get(2)?,
                created_at: row.get(3)?,
            })
        })
        .map_err(storage_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(storage_error)?;
    run.retains_delivery = run.status == "completed"
        && run.candidate.as_ref().is_some_and(|candidate| {
            candidate.verified
                && (run.issue_matches
                    || candidate.pr.is_some()
                    || run.events.iter().any(|event| event.kind == "publishing"))
        });
    Ok(Some(run))
}

fn load_guidance(db: &Connection, id: i64) -> Result<Vec<GuidanceRecord>, String> {
    let mut query = db
        .prepare("SELECT id,text,status FROM guidance WHERE run_id=?1 ORDER BY id")
        .map_err(storage_error)?;
    let rows = query
        .query_map([id], |row| {
            Ok(GuidanceRecord {
                id: row.get(0)?,
                text: row.get(1)?,
                status: row.get(2)?,
            })
        })
        .map_err(storage_error)?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(storage_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reimport_keeps_one_task_and_run_events_survive_restart() {
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory =
            std::env::temp_dir().join(format!("myloop-store-{}-{suffix}", std::process::id()));
        let issue = Issue {
            task_id: "github-1-1".into(),
            number: 1,
            title: "示例标题".into(),
            body: String::new(),
            url: "https://github.com/zhgqwx-del/my-loop/issues/1".into(),
            repository: "zhgqwx-del/my-loop".into(),
            default_branch: "main".into(),
            state: "open".into(),
            updated_at: "2026-12-01T00:00:00Z".into(),
        };
        let store = Store::open(directory.clone()).unwrap();
        store.import(issue.clone()).unwrap();
        store.import(issue.clone()).unwrap();
        assert_eq!(
            store
                .lock()
                .unwrap()
                .db
                .query_row("SELECT count(*) FROM issue", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );

        let (job, starting) = store
            .begin(&issue.task_id, codex::Mode::Observe, None, None)
            .unwrap();
        assert_eq!(starting.run.unwrap().status, "starting");
        assert!(store
            .begin(&issue.task_id, codex::Mode::Observe, None, None)
            .is_err());
        store
            .record(
                job.id,
                codex::Event {
                    kind: "turn_started",
                    message: "已开始".into(),
                    thread_id: Some("thread-test".into()),
                    turn_id: Some("turn-test".into()),
                    guidance_id: None,
                },
            )
            .unwrap();
        assert_eq!(store.snapshot().unwrap().run.unwrap().status, "running");
        store
            .send_guidance(&job.id.to_string(), "保留旧记录")
            .unwrap();
        let sent = job.guidance.as_ref().unwrap().try_recv().unwrap();
        store
            .record(
                job.id,
                codex::Event {
                    kind: "guidance_acknowledged",
                    message: "已确认".into(),
                    thread_id: Some("thread-test".into()),
                    turn_id: Some("turn-test".into()),
                    guidance_id: Some(sent.id),
                },
            )
            .unwrap();
        store
            .send_guidance(&job.id.to_string(), "新尝试保持独立")
            .unwrap();
        let stopped = store.request_stop(&job.id.to_string()).unwrap();
        assert_eq!(stopped.run.unwrap().status, "stopping");
        assert!(job.stop.load(Ordering::Acquire));
        assert!(!store.checking(job.id).unwrap());
        store.finish(job.id, Ok(codex::Outcome::Completed)).unwrap();
        drop(store);

        let reopened = Store::open(directory.clone()).unwrap();
        let snapshot = reopened.snapshot().unwrap();
        assert_eq!(snapshot.issue.unwrap().task_id, issue.task_id);
        let run = snapshot.run.unwrap();
        assert_eq!(run.status, "interrupted");
        assert_eq!(run.turn_id.as_deref(), Some("turn-test"));
        assert_eq!(run.guidance[0].status, "accepted");
        assert_eq!(run.guidance[1].status, "deferred");
        let (retry, snapshot) = reopened.retry(&run.id).unwrap();
        let new_run = snapshot.run.unwrap();
        assert_eq!(new_run.resumed_from.as_deref(), Some(run.id.as_str()));
        assert_eq!(retry.carried, ["保留旧记录", "新尝试保持独立"]);
        assert!(new_run
            .guidance
            .iter()
            .all(|entry| entry.status == "carried"));
        drop(reopened);
        fs::remove_dir_all(directory).unwrap();
    }
}
