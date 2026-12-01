import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import CandidatePanel, { type Candidate } from './CandidatePanel';

const pilotRepository = 'zhgqwx-del/my-loop';
const pilotIssueUrl = `https://github.com/${pilotRepository}/issues/1`;

type Issue = {
  taskId: string;
  number: number;
  title: string;
  body: string | null;
  url: string;
  repository: string;
  defaultBranch: string;
  state: string;
  updatedAt: string | number;
};

type RunStatus = 'starting' | 'running' | 'checking' | 'stopping' | 'completed' | 'failed' | 'interrupted';

type RunEvent = {
  sequence: number;
  kind: string;
  message: string;
  createdAt: string | number;
};

type Run = {
  id: string;
  taskId: string;
  mode?: 'observe' | 'repair';
  status: RunStatus;
  workDirectory?: string | null;
  baselineSha?: string | null;
  threadId?: string | null;
  turnId?: string | null;
  error?: string | null;
  events: RunEvent[];
  candidate?: Candidate | null;
};

type Snapshot = { issue: Issue | null; run: Run | null };
type Operation = 'import_issue' | 'start_run' | 'start_repair' | 'stop_run' | 'publish_candidate';

const statusLabels: Record<RunStatus, string> = {
  starting: '启动中',
  running: '运行中',
  checking: '检查中',
  stopping: '停止中',
  completed: '执行完成',
  failed: '执行失败',
  interrupted: '已中断',
};

const errorLabels: Record<Operation, string> = {
  import_issue: '无法导入工单',
  start_run: '无法启动 Codex',
  start_repair: '无法启动修复',
  stop_run: '无法停止运行',
  publish_candidate: '无法发布草稿 PR',
};

const eventLabels: Partial<Record<string, string>> = {
  starting: '启动请求',
  workspace: '工作目录',
  server_started: '执行器启动',
  thread_started: '会话建立',
  turn_started: '轮次开始',
  agent_activity: 'Codex 进展',
  checking: '候选检查',
  check_started: '检查开始',
  check_completed: '检查结束',
  candidate_ready: '候选就绪',
  publish_started: '发布请求',
  publish_completed: '发布完成',
  publish_failed: '发布异常',
  tool_started: '本地命令',
  tool_completed: '命令结束',
  approval_denied: '权限决定',
  input_unsupported: '输入请求',
  stopping: '停止请求',
  interrupt_requested: '停止请求',
  turn_interrupted: '轮次中断',
  turn_completed: '轮次结束',
  completed: '会话完成',
  failed: '运行异常',
  interrupted: '会话中断',
};

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function errorText(error: unknown) {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '请检查桌面应用状态后重试。';
}

function formatDate(value: string | number) {
  const timestamp = typeof value === 'number' && value < 1e12 ? value * 1000 : value;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? String(value) : dateFormatter.format(date);
}

function IssueDetails({ issue }: { issue: Issue }) {
  const issueState = issue.state.toLowerCase();
  const issueStateLabel = issueState === 'open' ? '已开放' : issueState === 'closed' ? '已关闭' : issue.state;

  return (
    <article className="issue-details">
      <div className="issue-labels">
        <span className="item-reference">#{issue.number}</span>
        <span className={`status-pill ${issueState === 'open' ? 'status-completed' : ''}`}>
          {issueStateLabel}
        </span>
      </div>
      <h3>{issue.title}</h3>
      <dl className="issue-meta">
        <div><dt>仓库</dt><dd>{issue.repository}</dd></div>
        <div><dt>默认分支</dt><dd><code>{issue.defaultBranch}</code></dd></div>
        <div><dt>更新时间</dt><dd>{formatDate(issue.updatedAt)}</dd></div>
      </dl>
      <details className="issue-description" open>
        <summary>Issue 正文</summary>
        {issue.body?.trim()
          ? <div className="issue-body">{issue.body}</div>
          : <p className="muted">工单未填写正文。</p>}
      </details>
    </article>
  );
}

function RunDetails({ run }: { run: Run }) {
  const events = [...run.events].sort((first, second) => second.sequence - first.sequence);
  const metadata = [
    { label: '运行 ID', value: run.id },
    { label: '工作目录', value: run.workDirectory },
    { label: '基线提交', value: run.baselineSha },
    { label: '会话 ID', value: run.threadId },
    { label: '轮次 ID', value: run.turnId },
  ].filter((entry) => entry.value);

  return (
    <>
      {run.error && <p className="notice notice-error run-error" role="alert">{run.error}</p>}
      <div className="run-content">
        <div className="event-heading">
          <h3>运行记录</h3>
          <span className="muted">最新在上</span>
        </div>
        {events.length > 0 ? (
          <ol className="event-list" aria-label="运行事件">
            {events.map((event) => (
              <li className="event" key={event.sequence}>
                <div className="event-meta">
                  <span>{eventLabels[event.kind] ?? event.kind}</span>
                  <span>{formatDate(event.createdAt)}</span>
                </div>
                <pre>{event.message}</pre>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted empty-events">正在等待本次运行的事件。</p>
        )}
        <details className="run-metadata">
          <summary>本次运行参数</summary>
          <dl>
            {metadata.map((entry) => (
              <div key={entry.label}><dt>{entry.label}</dt><dd><code>{entry.value}</code></dd></div>
            ))}
          </dl>
        </details>
      </div>
    </>
  );
}

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [issueUrl, setIssueUrl] = useState(pilotIssueUrl);
  const [pending, setPending] = useState<Operation | null>(null);
  const [actionError, setActionError] = useState('');
  const [readError, setReadError] = useState('');
  const [listenError, setListenError] = useState(false);
  const mounted = useRef(false);
  const operationInProgress = useRef(false);
  const readQueue = useRef(Promise.resolve());
  const viewGeneration = useRef(0);

  const readSnapshot = useCallback(() => {
    const generation = viewGeneration.current;
    function isCurrentView() {
      return mounted.current && generation === viewGeneration.current;
    }
    const request = readQueue.current.then(async () => {
      if (!isCurrentView()) return;
      try {
        const current = await invoke<Snapshot>('get_state');
        if (!isCurrentView()) return;
        setSnapshot(current);
        setReadError('');
      } catch (error) {
        if (isCurrentView()) setReadError(errorText(error));
      }
    });
    readQueue.current = request;
    return request;
  }, []);

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let queuedSince: number | undefined;

    function scheduleRefresh() {
      if (disposed) return;
      const now = Date.now();
      queuedSince ??= now;
      clearTimeout(debounceTimer);
      const delay = Math.max(0, Math.min(120, 450 - (now - queuedSince)));
      debounceTimer = setTimeout(() => {
        queuedSince = undefined;
        void readSnapshot();
      }, delay);
    }

    void listen('myloop:changed', scheduleRefresh).then((unlisten) => {
      if (disposed) {
        unlisten();
        return;
      }
      unsubscribe = unlisten;
      void readSnapshot();
    }).catch(() => {
      if (!disposed) {
        setListenError(true);
        void readSnapshot();
      }
    });
    void readSnapshot();

    return () => {
      disposed = true;
      mounted.current = false;
      viewGeneration.current++;
      clearTimeout(debounceTimer);
      unsubscribe?.();
    };
  }, [readSnapshot]);

  async function perform(operation: Operation, args: Record<string, string>) {
    if (operationInProgress.current) return;
    operationInProgress.current = true;
    setActionError('');
    setPending(operation);
    try {
      await invoke(operation, args);
    } catch (error) {
      if (mounted.current) setActionError(`${errorLabels[operation]}。 ${errorText(error)}`);
    } finally {
      if (mounted.current) {
        await readSnapshot();
        if (mounted.current) setPending(null);
      }
      operationInProgress.current = false;
    }
  }

  const issue = snapshot?.issue;
  const run = snapshot?.run;
  const candidate = run?.candidate;
  const loading = !snapshot && !readError;
  const publishing = Boolean(candidate?.publishing) || pending === 'publish_candidate';
  const controlsDisabled = !snapshot || Boolean(readError) || pending !== null || publishing;
  const canStop = run?.status === 'starting' || run?.status === 'running' || run?.status === 'checking';
  const hasActiveRun = canStop || run?.status === 'stopping';
  const isPilotIssue = issue?.number === 1 && issue.repository.toLowerCase() === pilotRepository;
  const canPublish = !controlsDisabled && Boolean(
    issue && run?.taskId === issue.taskId && run.status === 'completed' && candidate?.verified && !candidate.pr,
  );

  function importIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = issueUrl.trim();
    if (url && !controlsDisabled && !hasActiveRun) {
      void perform('import_issue', { url });
    }
  }

  function refreshManually() {
    setActionError('');
    void readSnapshot();
  }

  function publishCandidate(sha: string) {
    if (!canPublish || !run || run.candidate?.sha !== sha) return;
    void perform('publish_candidate', { runId: run.id, candidateSha: sha });
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workbench">跳到工作台</a>
      <aside className="sidebar" aria-label="工作区">
        <div className="wordmark"><span className="brand-mark" aria-hidden="true">M</span>MyLoop</div>
        <nav className="sidebar-nav" aria-label="工作台导航">
          <a href="#issue">GitHub 工单</a>
          <a href="#session">Codex 运行</a>
          {candidate && <a href="#candidate">修复候选</a>}
        </nav>
      </aside>
      <div className="app-content">
        <header className="topbar">
          <span className="topbar-repository">{pilotRepository}</span>
          <button className="button button-secondary" type="button" onClick={refreshManually}>刷新状态</button>
        </header>
        <main id="workbench" className="workbench">
          <h1>工作台</h1>
          {readError && (
            <p className="notice notice-error" role="alert">
              无法读取运行状态。{snapshot && '页面保留上一次读取的结果。'} {readError}
            </p>
          )}
          {listenError && (
            <p className="notice" role="status">实时更新不可用。可通过「刷新状态」查看最新结果。</p>
          )}
          {actionError && <p className="notice notice-error" role="alert">{actionError}</p>}
          <div className="workbench-grid">
            <section className="card" id="issue" aria-labelledby="issue-title">
              <div className="card-heading"><h2 id="issue-title">GitHub 工单</h2></div>
              <form className="issue-form" onSubmit={importIssue}>
                <label htmlFor="issue-url">Issue 链接</label>
                <input
                  id="issue-url"
                  type="url"
                  value={issueUrl}
                  onChange={(event) => setIssueUrl(event.target.value)}
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
                <button
                  className="button button-secondary"
                  type="submit"
                  disabled={controlsDisabled || hasActiveRun || !issueUrl.trim()}
                >
                  {pending === 'import_issue' ? '导入中…' : '导入工单'}
                </button>
              </form>
              {issue ? <IssueDetails issue={issue} /> : (
                <p className="empty muted">
                  {loading ? '正在读取工单…' : readError ? '暂时无法读取工单。' : '工单导入后会显示标题、正文和目标仓库。'}
                </p>
              )}
            </section>
            <div className="run-column">
              <section className="card session-card" id="session" aria-labelledby="session-title">
                <div className="card-heading session-heading">
                  <div className="section-title">
                    <h2 id="session-title">{run?.mode === 'repair' ? 'Codex 修复运行' : run ? 'Codex 只读运行' : 'Codex 运行'}</h2>
                    <span className={`status-pill ${run ? `status-${run.status}` : ''}`} role="status">
                      {run ? statusLabels[run.status] : loading ? '读取中' : readError ? '状态未知' : '未启动'}
                    </span>
                  </div>
                  {hasActiveRun ? (
                    <button
                      className="button button-secondary"
                      type="button"
                      disabled={controlsDisabled || !canStop}
                      onClick={() => run && void perform('stop_run', { runId: run.id })}
                    >
                      {pending === 'stop_run' || run?.status === 'stopping' ? '停止中…' : '停止运行'}
                    </button>
                  ) : (
                    <div className="button-group">
                      <button
                        className="button button-secondary"
                        type="button"
                        disabled={controlsDisabled || !issue}
                        onClick={() => issue && void perform('start_run', { taskId: issue.taskId })}
                      >
                        {pending === 'start_run' ? '启动中…' : '只读运行'}
                      </button>
                      <button
                        className="button button-primary"
                        type="button"
                        disabled={controlsDisabled || !isPilotIssue}
                        onClick={() => issue && void perform('start_repair', { taskId: issue.taskId })}
                      >
                        {pending === 'start_repair' ? '启动修复…' : '修复并检查'}
                      </button>
                    </div>
                  )}
                </div>
                {isPilotIssue && (
                  <p className="run-scope">修复只在独立工作目录修改代码并运行检查。</p>
                )}
                {run ? <RunDetails run={run} /> : (
                  <p className="empty muted">
                    {loading ? '正在读取运行状态…' : readError ? '暂时无法读取运行状态。' :
                      issue ? '启动 Codex 后，这里会显示实际运行事件。' : '先导入 GitHub 工单，再启动运行。'}
                  </p>
                )}
              </section>
              {run && candidate && (
                <CandidatePanel
                  key={run.id}
                  candidate={candidate}
                  repository={issue?.repository}
                  canPublish={canPublish}
                  publishing={publishing}
                  onPublish={publishCandidate}
                />
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
