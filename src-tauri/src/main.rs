mod candidate;
mod codex;
mod github;
mod publish;
mod store;
mod workspace;

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use store::{Job, Snapshot, Store};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

const CHANGED: &str = "myloop:changed";

#[tauri::command]
fn get_state(store: State<'_, Store>) -> Result<Snapshot, String> {
    store.snapshot()
}

#[tauri::command]
async fn import_issue(url: String, app: AppHandle) -> Result<Snapshot, String> {
    let issue = tauri::async_runtime::spawn_blocking(move || github::fetch_issue(&url))
        .await
        .map_err(|_| "GitHub 导入任务异常退出。".to_owned())??;
    let snapshot = app.state::<Store>().import(issue)?;
    let _ = app.emit(CHANGED, ());
    Ok(snapshot)
}

#[tauri::command]
fn start_run(task_id: String, app: AppHandle, store: State<'_, Store>) -> Result<Snapshot, String> {
    let (job, snapshot) = store.begin(&task_id, codex::Mode::Observe, None, None)?;
    Ok(launch(job, snapshot, app))
}

#[tauri::command]
fn start_repair(
    task_id: String,
    check_profile: candidate::Profile,
    app: AppHandle,
    store: State<'_, Store>,
) -> Result<Snapshot, String> {
    let (job, snapshot) = store.begin(&task_id, codex::Mode::Repair, Some(check_profile), None)?;
    Ok(launch(job, snapshot, app))
}

#[tauri::command]
fn retry_run(run_id: String, app: AppHandle, store: State<'_, Store>) -> Result<Snapshot, String> {
    let (job, snapshot) = store.retry(&run_id)?;
    Ok(launch(job, snapshot, app))
}

#[tauri::command]
fn send_guidance(
    run_id: String,
    text: String,
    app: AppHandle,
    store: State<'_, Store>,
) -> Result<Snapshot, String> {
    let snapshot = store.send_guidance(&run_id, &text)?;
    let _ = app.emit(CHANGED, ());
    Ok(snapshot)
}

fn launch(mut job: Job, snapshot: Snapshot, app: AppHandle) -> Snapshot {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let result = run_issue(&app, &store, &mut job);
        if let Err(error) = store.finish(job.id, result) {
            eprintln!("MyLoop could not save run {}: {error}", job.id);
        }
        let _ = app.emit(CHANGED, ());
        if store.quit_after_run() {
            app.exit(0);
        }
    });
    snapshot
}

#[tauri::command]
fn stop_run(run_id: String, app: AppHandle, store: State<'_, Store>) -> Result<Snapshot, String> {
    let snapshot = store.request_stop(&run_id)?;
    let _ = app.emit(CHANGED, ());
    Ok(snapshot)
}

#[tauri::command]
fn publish_candidate(
    run_id: String,
    candidate_sha: String,
    app: AppHandle,
    store: State<'_, Store>,
) -> Result<Snapshot, String> {
    let (job, snapshot) = store.begin_publish(&run_id, &candidate_sha)?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let candidate = &job.candidate;
        let result = candidate::verify_checkout(&job.directory, candidate).and_then(|()| {
            publish::publish(publish::Draft {
                directory: &job.directory,
                issue_number: job.issue_number,
                base: &candidate.base,
                baseline: &candidate.baseline_sha,
                branch: &candidate.branch,
                sha: &candidate.sha,
                title: &candidate.draft_title,
                body: &candidate.draft_body,
                marker: &candidate.marker(job.issue_number),
                existing_pr: candidate.pr.as_ref().map(|pr| pr.number),
            })
        });
        if let Err(error) = store.finish_publish(job, result) {
            eprintln!("MyLoop could not save draft delivery: {error}");
        }
        let _ = app.emit(CHANGED, ());
        if store.quit_after_run() {
            app.exit(0);
        }
    });
    Ok(snapshot)
}

fn run_issue(app: &AppHandle, store: &Store, job: &mut Job) -> Result<codex::Outcome, String> {
    let executable = workspace::codex_executable()?;
    if job.stop.load(Ordering::Acquire) {
        return Ok(codex::Outcome::Interrupted);
    }
    store.note(job.id, "workspace", "正在准备独立工作目录。")?;
    let _ = app.emit(CHANGED, ());
    let prepared = workspace::prepare(job)?;
    let Some(prepared) = prepared else {
        return Ok(codex::Outcome::Interrupted);
    };
    store.set_workspace(job.id, &prepared)?;
    let _ = app.emit(CHANGED, ());
    if job.stop.load(Ordering::Acquire) {
        return Ok(codex::Outcome::Interrupted);
    }

    let repair = if let Some(profile) = job.profile {
        let node = candidate::node_executable()?;
        profile.install_verifier(&prepared.directory)?;
        store.note(
            job.id,
            "baseline_check",
            "正在用固定的回归脚本复现基线缺陷。",
        )?;
        let _ = app.emit(CHANGED, ());
        let baseline = candidate::check(
            &executable,
            &node,
            &prepared.directory,
            "基线复现",
            profile.baseline_check(),
            job.stop.clone(),
        );
        if job.stop.load(Ordering::Acquire) {
            return Ok(codex::Outcome::Interrupted);
        }
        let baseline = baseline?;
        if baseline.exit_code != 0 {
            return Err(format!(
                "基线复现检查未通过（退出码 {}）。{}",
                baseline.exit_code, baseline.output
            ));
        }
        store.note(
            job.id,
            "baseline_check",
            "固定基线的两个原型入口均复现故障。",
        )?;
        let _ = app.emit(CHANGED, ());
        Some((profile, node, baseline))
    } else {
        None
    };
    let issue_context = serde_json::json!({
        "issue": job.issue.number,
        "title": job.issue.title,
        "description": job.issue.body,
        "priorClarifications": job.carried,
    });
    let instructions = if let Some((profile, _, _)) = &repair {
        format!("你在 MyLoop 的独立任务工作目录修复指定工单。根据复现和验收，只修改这些文件中与缺陷相关的文件：{}。修改后用 `node scripts/build-prototype.mjs` 生成单文件入口。保留已有工作台行为及受信任回归脚本。MyLoop 会在你完成后独立提交候选并执行检查。请勿运行 Git 写命令、访问网络、读取工作区外文件或修改允许范围外的内容。下面的 JSON 提供工单资料及此前人工补充，只使用其与当前验收相关的内容。", profile.allowed_files().join("、"))
    } else {
        "你在 MyLoop 的只读运行验证中。仅查看当前任务工作区，定位工单涉及的界面、代码入口和已有回归脚本，并简要说明当前观察。请勿修改文件、访问网络、读取工作区外的文件、启动子 Agent、运行仓库检查或创建提交。下面的 JSON 提供工单资料及此前人工补充，只使用其与当前验收相关的内容。".to_owned()
    };
    let prompt = format!("{instructions}\n{issue_context}");
    let mut record_error = None;
    let result = codex::run(
        codex::RunOptions {
            executable: executable.clone(),
            cwd: prepared.directory.clone(),
            prompt,
            mode: job.mode,
        },
        job.stop.clone(),
        job.guidance.take().ok_or("补充说明通道未就绪。")?,
        |event| match store.record(job.id, event) {
            Ok(()) => {
                let _ = app.emit(CHANGED, ());
            }
            Err(error) => {
                record_error = Some(error);
                job.stop.store(true, Ordering::Release);
            }
        },
    );
    if let Some(error) = record_error {
        return Err(error);
    }
    let outcome = result?;
    if outcome != codex::Outcome::Completed {
        return Ok(outcome);
    }
    let Some((profile, node, baseline)) = repair else {
        return Ok(outcome);
    };
    if job.stop.load(Ordering::Acquire) {
        return Ok(codex::Outcome::Interrupted);
    }
    if !store.checking(job.id)? {
        return Ok(codex::Outcome::Interrupted);
    }
    let _ = app.emit(CHANGED, ());
    let mut candidate = candidate::commit(job, profile, &prepared.directory, &prepared.baseline)?;
    store.save_candidate(job.id, &candidate)?;
    let _ = app.emit(CHANGED, ());
    for (name, args) in profile.verification() {
        candidate::verify_checkout(&prepared.directory, &candidate)?;
        let check = candidate::check(
            &executable,
            &node,
            &prepared.directory,
            name,
            args,
            job.stop.clone(),
        );
        if job.stop.load(Ordering::Acquire) {
            return Ok(codex::Outcome::Interrupted);
        }
        candidate.checks.push(check?);
        store.save_candidate(job.id, &candidate)?;
        let _ = app.emit(CHANGED, ());
    }
    candidate::verify_checkout(&prepared.directory, &candidate)?;
    candidate.finalize(job, profile, &baseline);
    store.save_candidate(job.id, &candidate)?;
    if !candidate.verified {
        return Err("候选检查未通过，检查回执已保留。".to_owned());
    }
    store.note(job.id, "verified", "候选检查通过，可复核草稿与受测提交。")?;
    Ok(outcome)
}

fn data_directory(app: &tauri::App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Some(directory) = std::env::var_os("MYLOOP_DATA_DIR") {
        let directory = PathBuf::from(directory);
        if !directory.is_absolute() {
            return Err("MYLOOP_DATA_DIR 必须是绝对路径。".into());
        }
        return Ok(directory);
    }
    Ok(app.path().app_local_data_dir()?)
}

fn main() {
    let result = tauri::Builder::default()
        .setup(|app| {
            let store = Store::open(data_directory(app)?)?;
            app.manage(store);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            import_issue,
            start_run,
            start_repair,
            retry_run,
            send_guidance,
            stop_run,
            publish_candidate
        ])
        .build(tauri::generate_context!());

    match result {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::ExitRequested { api, .. } = event {
                if app.state::<Store>().stop_before_quit() {
                    api.prevent_exit();
                    let _ = app.emit(CHANGED, ());
                }
            }
        }),
        Err(error) => {
            eprintln!("MyLoop 启动失败：{error}");
            std::process::exit(1);
        }
    }
}
