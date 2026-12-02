import { useEffect, useId, useState, type ReactNode } from 'react';

interface SectionProps {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: ReactNode;
  right?: ReactNode;
}

export function Section({ title, subtitle, defaultOpen = true, children, right }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`section ${open ? 'is-open' : ''}`}>
      <header className="section-head">
        <button
          type="button"
          className="section-toggle"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <span className={`chev ${open ? 'open' : ''}`} aria-hidden>
            ▸
          </span>
          <span className="section-title">{title}</span>
          {subtitle && <span className="section-sub">{subtitle}</span>}
        </button>
        {right}
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  unit?: string;
  children: ReactNode;
  wide?: boolean;
}

export function Field({ label, hint, unit, children, wide }: FieldProps) {
  return (
    <div className={`field ${wide ? 'field-wide' : ''}`} title={hint}>
      <span className="field-label">{label}</span>
      <span className="field-control">
        {children}
        {unit && <span className="field-unit">{unit}</span>}
      </span>
    </div>
  );
}

interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  disabled?: boolean;
  ariaLabel?: string;
  testId?: string;
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  digits = 2,
  disabled,
  ariaLabel,
  testId,
}: NumberInputProps) {
  const format = (v: number): string => {
    if (!Number.isFinite(v)) return '';
    const rounded = Number(v.toFixed(digits));
    return String(rounded);
  };
  const [text, setText] = useState(format(value));
  useEffect(() => {
    setText(format(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (raw: string): void => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setText(format(value));
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    onChange(next);
    setText(format(next));
  };

  return (
    <input
      className="num-input"
      type="text"
      inputMode="decimal"
      value={text}
      step={step}
      disabled={disabled}
      aria-label={ariaLabel ?? 'value'}
      data-testid={testId}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(parsed)) {
          let next = parsed;
          if (min !== undefined) next = Math.max(min, next);
          if (max !== undefined) next = Math.min(max, next);
          onChange(next);
        }
      }}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit((e.target as HTMLInputElement).value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

interface RangeFieldProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  unit?: string;
  label: string;
  hint?: string;
  testId?: string;
}

export function RangeField({
  value,
  onChange,
  min,
  max,
  step = 1,
  digits = 1,
  unit,
  label,
  hint,
  testId,
}: RangeFieldProps) {
  return (
    <div className="range-field" title={hint}>
      <div className="range-head">
        <span className="field-label">{label}</span>
        <span className="range-value">
          {Number(value.toFixed(digits))}
          {unit && <span className="field-unit">{unit}</span>}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
  testId?: string;
}

export function Toggle({ checked, onChange, label, hint, testId }: ToggleProps) {
  return (
    <label className="toggle-row" title={hint}>
      <span className="field-label">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        data-testid={testId}
        className={`switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="knob" />
      </button>
    </label>
  );
}

interface SelectFieldProps<T extends string> {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  hint?: string;
  testId?: string;
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  testId,
}: SelectFieldProps<T>) {
  return (
    <Field label={label} hint={hint}>
      <select
        className="select"
        value={value}
        aria-label={label}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: string; testId?: string }>;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="segmented" role="tablist" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          data-testid={o.testId}
          className={`seg ${value === o.value ? 'active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function IconButton({
  label,
  onClick,
  children,
  active,
  testId,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn ${active ? 'active' : ''}`}
      onClick={onClick}
      title={label}
      aria-label={label}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

export function useStableId(prefix: string): string {
  const id = useId();
  return `${prefix}-${id.replace(/:/g, '')}`;
}
