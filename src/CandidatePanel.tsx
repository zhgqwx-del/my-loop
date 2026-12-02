import { useEffect, useRef, useState } from 'react';

type CandidateCheck = {
  name: string;
  command: string;
  exitCode: number;
  output: string;
};

export type Candidate = {
  sha: string;
  baselineSha: string;
  branch: string;
  base: string;
  files: string[];
  checks: CandidateCheck[];
  verified: boolean;
  draftTitle: string;
  draftBody: string;
  publishing: boolean;
  publishError?: string | null;
  pr?: { number: number; url: string; headSha: string; draft: boolean } | null;
};

type CandidatePanelProps = {
  candidate: Candidate;
  repository?: string;
  canPublish: boolean;
  canReconcile: boolean;
  publishing: boolean;
  onPublish: (sha: string) => void;
};

export default function CandidatePanel({
  candidate, repository, canPublish, canReconcile, publishing, onPublish,
}: CandidatePanelProps) {
  const [confirmationSha, setConfirmationSha] = useState<string | null>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const currentConfirmation = confirmationSha === candidate.sha;
  const verificationLabel = candidate.verified ? '检查通过' :
    candidate.checks.some((check) => check.exitCode !== 0) ? '检查失败' : '待验证';

  useEffect(() => {
    if (confirmationSha) confirmation.current?.focus();
  }, [confirmationSha]);

  function confirmPublish() {
    if (!canPublish || !currentConfirmation) return;
    onPublish(candidate.sha);
    setConfirmationSha(null);
  }

  return (
    <section className="card" id="candidate" aria-labelledby="candidate-title">
      <div className="card-heading section-title">
        <h2 id="candidate-title">修复候选</h2>
        <span
          className={`status-pill ${candidate.verified ? 'status-completed' :
            verificationLabel === '检查失败' ? 'status-failed' : ''}`}
          role="status"
        >
          {verificationLabel}
        </span>
      </div>
      <div className="candidate-content">
        <dl className="candidate-meta">
          <div><dt>候选提交</dt><dd><code>{candidate.sha}</code></dd></div>
          <div><dt>基线提交</dt><dd><code>{candidate.baselineSha}</code></dd></div>
          <div><dt>来源分支</dt><dd><code>{candidate.branch}</code></dd></div>
          <div><dt>目标分支</dt><dd><code>{candidate.base}</code></dd></div>
        </dl>
        {candidate.files.length > 0 && (
          <details className="candidate-files">
            <summary>变更文件 {candidate.files.length} 个</summary>
            <ul>
              {candidate.files.map((file) => <li key={file}><code>{file}</code></li>)}
            </ul>
          </details>
        )}
        <div className="candidate-section">
          <h3>检查结果</h3>
          {candidate.checks.length === 0 ? <p className="muted">尚无检查记录。</p> : (
            <div className="check-list">
              {candidate.checks.map((check, index) => (
                <details className="check" key={`${check.name}-${index}`}>
                  <summary>
                    <span>{check.name}</span>
                    <span className={`status-pill ${check.exitCode === 0 ? 'status-completed' : 'status-failed'}`}>
                      {check.exitCode === 0 ? '通过' : '失败'}
                    </span>
                  </summary>
                  <dl>
                    <div><dt>命令</dt><dd><code>{check.command}</code></dd></div>
                    <div><dt>退出码</dt><dd><code>{check.exitCode}</code></dd></div>
                  </dl>
                  {check.output ? <pre>{check.output}</pre> : <p className="muted">无输出。</p>}
                </details>
              ))}
            </div>
          )}
        </div>
        <div className="candidate-section">
          <h3>草稿 PR 预览</h3>
          <p className="draft-title">{candidate.draftTitle}</p>
          <div className="draft-body">{candidate.draftBody}</div>
        </div>
        {candidate.publishError && (
          <p className="notice notice-error publication-error" role="alert">{candidate.publishError}</p>
        )}
        {candidate.pr ? (
          <div className="publication-result">
            <div className="section-title">
              <h3>GitHub PR #{candidate.pr.number}</h3>
              {candidate.pr.draft && <span className="status-pill">草稿</span>}
            </div>
            <input
              className="pr-url"
              aria-label="GitHub PR 链接"
              value={candidate.pr.url}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <p className="pr-head"><span>PR 提交</span> <code>{candidate.pr.headSha}</code></p>
            <div className="button-group">
              <button
                className="button button-secondary"
                type="button"
                disabled={!canReconcile}
                onClick={() => onPublish(candidate.sha)}
              >
                {publishing ? '核对中…' : candidate.pr.draft ? '核对已有草稿' : '核对已有 PR'}
              </button>
            </div>
          </div>
        ) : confirmationSha ? (
          <div ref={confirmation} className="publication-confirmation" tabIndex={-1}>
            <h3>确认发布草稿 PR</h3>
            {currentConfirmation ? (
              <p>将候选 <code>{candidate.sha}</code> 发布到 GitHub{repository ? ` 仓库 ${repository}` : ''}，目标分支为 <code>{candidate.base}</code>。</p>
            ) : (
              <p>候选已更新，请重新核对当前提交和草稿。</p>
            )}
            <div className="button-group">
              <button className="button button-secondary" type="button" onClick={() => setConfirmationSha(null)}>
                取消
              </button>
              <button
                className="button button-primary"
                type="button"
                disabled={!canPublish || !currentConfirmation}
                onClick={confirmPublish}
              >
                确认发布草稿 PR
              </button>
            </div>
          </div>
        ) : (
          <div className="publication-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={!canPublish}
              onClick={() => setConfirmationSha(candidate.sha)}
            >
              {publishing ? '发布中…' : '准备发布草稿 PR'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
