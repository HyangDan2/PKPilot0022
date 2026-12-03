import type { SweepConfig, SweepResult } from '../engine/sweep';
import type { ProjectFile } from '../engine/project';
import { SweepPanel } from '../components/SweepPanel';

interface SweepWorkspaceProps {
  project: ProjectFile;
  config: SweepConfig;
  setConfig: (patch: Partial<SweepConfig>) => void;
  result: SweepResult | null;
  running: boolean;
  progress: { done: number; total: number } | null;
  onRun: () => void;
  onCancel: () => void;
  onApplyProject: (project: ProjectFile) => void;
  update: (fn: (draft: ProjectFile) => void) => void;
  onMessage: (text: string) => void;
  theme: 'light' | 'dark';
  stale: boolean;
}

/**
 * WO-R1-RC2 WP-05 — Sweep is its own workspace. The existing sweep engine is
 * reused; only valid physics results may become Best Case or enter the ranking.
 */
export function SweepWorkspace(props: SweepWorkspaceProps) {
  return (
    <div className="sweep-ws">
      <div className="ws-head">
        <div>
          <h2>Sweep</h2>
          <p>설계 변수별 비교 분석 · Best Case와 Ranking은 유효한 물리 결과만 대상으로 합니다.</p>
        </div>
        {props.result && (
          <div className="ws-meta">
            {props.result.cases.length} cases
            {props.result.excluded.length > 0 && (
              <span className="badge warn">{props.result.excluded.length} excluded</span>
            )}
          </div>
        )}
      </div>
      {props.stale && (
        <div className="stale-banner" role="status">
          Sweep 결과가 현재 설계와 일치하지 않습니다(STALE). Run으로 다시 실행하세요.
        </div>
      )}
      <SweepPanel
        project={props.project}
        config={props.config}
        setConfig={props.setConfig}
        result={props.result}
        running={props.running}
        progress={props.progress}
        onRun={props.onRun}
        onCancel={props.onCancel}
        onApplyProject={props.onApplyProject}
        update={props.update}
        onMessage={props.onMessage}
        theme={props.theme}
      />
    </div>
  );
}
