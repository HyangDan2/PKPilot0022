import { useEffect, useRef, useState } from 'react';
import { WORKSPACES } from '../state/types';
import type { ThemeName, WorkspaceId } from '../state/types';

interface MenuItem {
  label: string;
  shortcut?: string;
  onSelect: () => void;
  disabled?: boolean;
  separator?: boolean;
  checked?: boolean;
}

function Menu({
  label,
  items,
  testId,
}: {
  label: string;
  items: MenuItem[];
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className={`menu-btn ${open ? 'open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId}
      >
        {label}
        <span className="caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {items.map((item, i) =>
            item.separator ? (
              <div key={`sep-${i}`} className="menu-sep" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  item.onSelect();
                  setOpen(false);
                }}
              >
                <span>
                  {item.checked ? '✓ ' : ''}
                  {item.label}
                </span>
                {item.shortcut && <span className="menu-key">{item.shortcut}</span>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export interface ToolbarProps {
  theme: ThemeName;
  onToggleTheme: () => void;
  onAbout: () => void;
  workspace: WorkspaceId;
  setWorkspace: (id: WorkspaceId) => void;
  running: boolean;
  progress: { done: number; total: number } | null;
  runLabel: string;
  onRun: () => void;
  onCancel: () => void;
  onResetProject: () => void;
  onImportProject: (text: string, fileName: string) => void;
  onExportProject: () => void;
  /** R2 CP6 — `.luminea.zip` archive (project + assembly.step + manifest). */
  onExportArchive: () => void;
  onImportArchive: (file: File) => void;
  /** R2 CP4 — complete Assembly STEP export. */
  onExportAssemblyStep: () => void;
  onExportPng: () => void;
  onExportCsv: () => void;
  onExportDistribution: () => void;
  onExportDetector: () => void;
  onSaveLocal: () => void;
  onRestoreLocal: () => void;
  onRestoreAutosave: () => void;
  projectName: string;
  stale: boolean;
}

/**
 * WO-R1-RC2 WP-01 §1.2 — one global toolbar.
 *
 * LUMINÉA   Project | Design · Trace · Analysis · Sweep   Run | Export | Theme
 * View controls live inside the 3D viewport; About and the engine version live
 * in the product menu.
 */
export function Toolbar({
  theme,
  onToggleTheme,
  onAbout,
  workspace,
  setWorkspace,
  running,
  progress,
  runLabel,
  onRun,
  onCancel,
  onResetProject,
  onImportProject,
  onExportProject,
  onExportArchive,
  onImportArchive,
  onExportAssemblyStep,
  onExportPng,
  onExportCsv,
  onExportDistribution,
  onExportDetector,
  onSaveLocal,
  onRestoreLocal,
  onRestoreAutosave,
  projectName,
  stale,
}: ToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const archiveRef = useRef<HTMLInputElement>(null);

  return (
    <header className="topbar">
      <div className="brand">
        <span className="mark" aria-hidden>
          <span />
          <span />
        </span>
        <div className="brand-text">
          <span className="brand-name">LUMINÉA</span>
          <span className="brand-sub">GEISLI Engine v1.0</span>
        </div>
      </div>

      <nav className="workspace-tabs" aria-label="Workspace" data-testid="workspace-tabs">
        {WORKSPACES.map((w) => (
          <button
            key={w.id}
            type="button"
            className={`ws-tab ${workspace === w.id ? 'active' : ''}`}
            aria-current={workspace === w.id ? 'page' : undefined}
            title={w.hint}
            data-testid={`tab-${w.id}`}
            onClick={() => setWorkspace(w.id)}
          >
            {w.label}
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <span className={`project-chip ${stale ? 'is-stale' : ''}`} title="현재 프로젝트">
          {projectName}
          {stale && <em>STALE</em>}
        </span>

        <Menu
          label="Project"
          testId="menu-project"
          items={[
            { label: '기본 데모 프로젝트로 초기화', onSelect: onResetProject },
            { label: '프로젝트 JSON 불러오기…', onSelect: () => fileRef.current?.click() },
            { label: '프로젝트 JSON 저장', onSelect: onExportProject },
            { label: '프로젝트 .luminea.zip 저장', onSelect: onExportArchive },
            { label: '.luminea.zip 불러오기…', onSelect: () => archiveRef.current?.click() },
            { label: '', separator: true, onSelect: () => undefined },
            { label: '로컬에 저장 (브라우저)', onSelect: onSaveLocal },
            { label: '최근 로컬 저장본 복원', onSelect: onRestoreLocal },
            { label: '자동 저장본 복원', onSelect: onRestoreAutosave },
            { label: '', separator: true, onSelect: () => undefined },
            { label: 'About LUMINÉA', onSelect: onAbout },
          ]}
        />

        <Menu
          label="Export"
          testId="menu-export"
          items={[
            { label: '3D Viewport PNG', onSelect: onExportPng },
            { label: 'KPI · 광선 분류 CSV', onSelect: onExportCsv },
            { label: 'Detector Map CSV', onSelect: onExportDetector },
            { label: 'LED Distribution CSV', onSelect: onExportDistribution },
            { label: '', separator: true, onSelect: () => undefined },
            { label: 'Assembly STEP (전체)', onSelect: onExportAssemblyStep },
          ]}
        />

        <div className="run-control">
          {running ? (
            <button type="button" className="run-btn cancel" onClick={onCancel} data-testid="cancel-button">
              <span className="run-icon" aria-hidden>
                ■
              </span>
              Cancel
              {progress && (
                <span className="run-progress">
                  {Math.round((progress.done / Math.max(1, progress.total)) * 100)}%
                </span>
              )}
            </button>
          ) : (
            <button type="button" className="run-btn" onClick={onRun} data-testid="run-button">
              <span className="run-icon" aria-hidden>
                ▶
              </span>
              Run
              <span className="run-label">{runLabel}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="theme-toggle"
          onClick={onToggleTheme}
          aria-label="테마 전환"
          title={theme === 'light' ? 'Navy & Lavender (다크)로 전환' : 'Soft Iris (라이트)로 전환'}
          data-testid="theme-toggle"
        >
          <span className={`theme-knob ${theme}`} />
          <span className="theme-label">{theme === 'light' ? 'Light' : 'Dark'}</span>
        </button>

        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden-file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const text = await file.text();
            onImportProject(text, file.name);
            e.target.value = '';
          }}
        />
        <input
          ref={archiveRef}
          type="file"
          accept=".zip,.luminea.zip,application/zip"
          className="hidden-file"
          data-testid="archive-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportArchive(file);
            e.target.value = '';
          }}
        />
      </div>
    </header>
  );
}
