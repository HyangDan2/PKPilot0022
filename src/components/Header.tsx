import { useEffect, useRef, useState } from 'react';
import type { ThemeName, ViewSettings } from '../state/types';

interface MenuItem {
  label: string;
  shortcut?: string;
  onSelect: () => void;
  disabled?: boolean;
  separator?: boolean;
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
                <span>{item.label}</span>
                {item.shortcut && <span className="menu-key">{item.shortcut}</span>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

interface HeaderProps {
  theme: ThemeName;
  onToggleTheme: () => void;
  onAbout: () => void;
  view: ViewSettings;
  setView: (patch: Partial<ViewSettings>) => void;
  running: boolean;
  onRun: () => void;
  onCancel: () => void;
  onResetProject: () => void;
  onImportProject: (text: string, fileName: string) => void;
  onExportProject: () => void;
  onExportPng: () => void;
  onExportCsv: () => void;
  onExportDistribution: () => void;
  onExportDetector: () => void;
  onSaveLocal: () => void;
  onRestoreLocal: () => void;
  onRestoreAutosave: () => void;
  projectName: string;
}

export function Header({
  theme,
  onToggleTheme,
  onAbout,
  view,
  setView,
  running,
  onRun,
  onCancel,
  onResetProject,
  onImportProject,
  onExportProject,
  onExportPng,
  onExportCsv,
  onExportDistribution,
  onExportDetector,
  onSaveLocal,
  onRestoreLocal,
  onRestoreAutosave,
  projectName,
}: HeaderProps) {
  const fileRef = useRef<HTMLInputElement>(null);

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

      <nav className="menus" aria-label="주요 메뉴">
        <Menu
          label="프로젝트"
          testId="menu-project"
          items={[
            { label: '기본 데모 프로젝트로 초기화', onSelect: onResetProject },
            { label: '프로젝트 JSON 불러오기…', onSelect: () => fileRef.current?.click() },
            { label: '프로젝트 JSON 저장', onSelect: onExportProject },
            { label: '', onSelect: () => undefined, separator: true },
            { label: '로컬에 저장 (브라우저)', onSelect: onSaveLocal },
            { label: '최근 로컬 저장본 복원', onSelect: onRestoreLocal },
            { label: '자동 저장본 복원', onSelect: onRestoreAutosave },
          ]}
        />
        <Menu
          label="보기"
          testId="menu-view"
          items={[
            {
              label: `${view.projection === 'perspective' ? '● ' : ''}Perspective`,
              onSelect: () => setView({ projection: 'perspective' }),
            },
            {
              label: `${view.projection === 'orthographic' ? '● ' : ''}Orthographic`,
              onSelect: () => setView({ projection: 'orthographic' }),
            },
            { label: '', onSelect: () => undefined, separator: true },
            { label: 'Isometric', shortcut: '0', onSelect: () => setView({ preset: 'iso' }) },
            { label: 'Top (XY)', shortcut: '1', onSelect: () => setView({ preset: 'top' }) },
            { label: 'Side (XZ)', shortcut: '2', onSelect: () => setView({ preset: 'side' }) },
            { label: 'Front (YZ)', shortcut: '3', onSelect: () => setView({ preset: 'front' }) },
            { label: '', onSelect: () => undefined, separator: true },
            { label: `${view.showGrid ? '✓ ' : ''}Grid`, onSelect: () => setView({ showGrid: !view.showGrid }) },
            { label: `${view.showAxes ? '✓ ' : ''}Axes`, onSelect: () => setView({ showAxes: !view.showAxes }) },
            { label: `${view.showLabels ? '✓ ' : ''}Labels`, onSelect: () => setView({ showLabels: !view.showLabels }) },
            { label: `${view.showRays ? '✓ ' : ''}Rays`, onSelect: () => setView({ showRays: !view.showRays }) },
          ]}
        />
        <Menu
          label="실행"
          testId="menu-run"
          items={[
            { label: '배광 분포 시뮬레이션 실행', shortcut: 'R', onSelect: onRun },
            { label: '시뮬레이션 취소', onSelect: onCancel, disabled: !running },
          ]}
        />
        <Menu
          label="내보내기"
          testId="menu-export"
          items={[
            { label: '3D Viewport PNG', onSelect: onExportPng },
            { label: 'KPI · 광선 분류 CSV', onSelect: onExportCsv },
            { label: 'Detector Map CSV', onSelect: onExportDetector },
            { label: 'LED Distribution CSV', onSelect: onExportDistribution },
          ]}
        />
      </nav>

      <div className="topbar-right">
        <span className="project-chip" title="현재 프로젝트">
          {projectName}
        </span>
        <span className="static-chip" title="정적 배포 · 외부 API 호출 없음">
          <span className="dot" />
          Static · 오프라인
        </span>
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
        <button type="button" className="about-btn" onClick={onAbout} data-testid="about-button">
          About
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
      </div>
    </header>
  );
}
