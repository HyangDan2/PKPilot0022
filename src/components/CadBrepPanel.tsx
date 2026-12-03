import { useEffect, useRef, useState } from 'react';
import { CadPartSession } from '../engine/cad/cadWorkerClient';
import type { PartSyncResult } from '../engine/cad/cadWorkerClient';
import type { ProjectFile } from '../engine/project';

/**
 * CP1 — CAD B-Rep panel.
 *
 * The OpenCascade kernel (~23 MB WASM) loads only when this panel is used, in a
 * Worker: the first app paint and the R1 workbench never wait for it. The panel
 * shows the kernel-side Part cache: revisions, rebuilt vs reused Parts, and the
 * fact that native modeling writes no STEP.
 */
export function CadBrepPanel({ project }: { project: ProjectFile }) {
  const sessionRef = useRef<CadPartSession | null>(null);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [result, setResult] = useState<PartSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meshNote, setMeshNote] = useState<string | null>(null);

  useEffect(
    () => () => {
      sessionRef.current?.dispose();
      sessionRef.current = null;
    },
    [],
  );

  const sync = async (): Promise<void> => {
    try {
      setPhase('loading');
      setError(null);
      if (!sessionRef.current) sessionRef.current = new CadPartSession();
      const synced = await sessionRef.current.sync(project);
      setResult(synced);
      setPhase('ready');
    } catch (err) {
      setError((err as Error).message);
      setPhase('error');
    }
  };

  const inspect = async (partId: string): Promise<void> => {
    try {
      if (!sessionRef.current) return;
      const mesh = await sessionRef.current.mesh(partId);
      setMeshNote(
        `${partId} · revision ${mesh.revision} · ${mesh.indices.length / 3} triangles · ${mesh.positions.length / 3} vertices`,
      );
    } catch (err) {
      setMeshNote((err as Error).message);
    }
  };

  return (
    <div className="cad-panel" data-testid="cad-brep-panel">
      <div className="export-row">
        <button type="button" className="btn tiny" onClick={() => void sync()} data-testid="cad-sync">
          CAD B-Rep 동기화
        </button>
        <span className="mini-note">
          {phase === 'idle'
            ? 'B-Rep은 Worker에서 지연 로드됩니다 (첫 화면 무영향).'
            : phase === 'loading'
              ? '커널 로드 / B-Rep 동기화 중…'
              : phase === 'error'
                ? `오류: ${error}`
                : `커널 ${result?.kernelLoadMs ?? 0} ms · 동기화 ${result?.syncMs ?? 0} ms`}
        </span>
      </div>
      {result && (
        <>
          <div className="mini-note">
            이번 동기화: rebuild {result.built.length} · reuse {result.reused.length} · 누적 build{' '}
            {result.builds} · <strong>STEP write {result.stepWrites}</strong>
          </div>
          <div className="cad-parts">
            {result.info.map((info) => (
              <button
                key={info.partId}
                type="button"
                className="link-row"
                onClick={() => void inspect(info.partId)}
            >
                <span>{info.partId}</span>
                <em>
                  rev {info.revision} · {info.solids} solid / {info.faces} faces ·{' '}
                  {info.bbox.size.map((v) => v.toFixed(2)).join(' × ')} mm
                </em>
              </button>
            ))}
          </div>
        </>
      )}
      {meshNote && <div className="mini-note">{meshNote}</div>}
    </div>
  );
}
