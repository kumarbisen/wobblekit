import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  HardDrive,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { ModelSpec } from '../types';

export interface ToolShellProps {
  title: string;
  description: string;
  badge?: string;
  usesWebGPU?: boolean;
  worksOfflineInstant?: boolean;
  models?: ModelSpec[];
  onLoadSample?: () => void;
  sampleLabel?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export function ToolShell({
  title,
  description,
  badge,
  usesWebGPU,
  worksOfflineInstant,
  models = [],
  onLoadSample,
  sampleLabel = 'Load Sample',
  actions,
  children,
}: ToolShellProps) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-[var(--text-primary)] sm:text-3xl">
                {title}
              </h1>
              {badge && (
                <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
              {description}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">
                <ShieldCheck className="h-3.5 w-3.5" /> 100% Local RAM
              </span>
              {usesWebGPU && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
                  <Zap className="h-3.5 w-3.5 text-[var(--text-primary)]" /> WebGPU
                </span>
              )}
              {worksOfflineInstant && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
                  <WifiOff className="h-3.5 w-3.5 text-[var(--text-primary)]" /> Instant Offline
                </span>
              )}
              {models.map((m) => (
                <ModelBadge key={m.id} model={m} />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onLoadSample && (
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={onLoadSample}
                icon={<Sparkles className="h-3.5 w-3.5" />}
              >
                {sampleLabel}
              </ActionButton>
            )}
            {actions}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

export function ModelBadge({ model, cached }: { model: ModelSpec; cached?: boolean }) {
  return (
    <span
      title={`${model.hfId} • ${model.license} • ${model.fallbackNote}`}
      className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
    >
      {cached ? (
        <HardDrive className="h-3.5 w-3.5 text-[var(--text-primary)]" />
      ) : (
        <Cpu className="h-3.5 w-3.5 text-[var(--text-muted)]" />
      )}
      <span className="font-medium text-[var(--text-primary)]">{model.label}</span>
      <span className="tabular-nums text-[var(--text-muted)]">~{model.sizeMB} MB</span>
    </span>
  );
}

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: React.ReactNode;
}

export function ActionButton({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  ...rest
}: ActionButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer';
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-sm',
  }[size];
  const variants = {
    primary:
      'bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]',
    secondary:
      'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]',
    ghost:
      'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
    danger:
      'border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)]',
  }[variant];

  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`${base} ${sizes} ${variants} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export interface DropZoneProps {
  accept?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  className?: string;
}

export function DropZone({
  accept,
  multiple = false,
  onFiles,
  title = 'Drop files here or click to browse',
  subtitle = 'Processed privately in browser RAM — never uploaded',
  compact = false,
  className = '',
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onFiles(Array.from(list));
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
      className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed text-center transition-all ${
        dragging
          ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
          : 'border-[var(--border-muted)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/60'
      } ${compact ? 'px-5 py-7' : 'px-6 py-12'} ${className}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-colors group-hover:border-[var(--text-primary)] group-hover:bg-[var(--text-primary)] group-hover:text-[var(--bg-surface)]">
        <Upload className="h-5 w-5" />
      </div>
      <div className="text-sm font-semibold text-[var(--text-primary)]">{title}</div>
      <div className="mt-1 text-xs text-[var(--text-secondary)]">{subtitle}</div>
      {!compact && (
        <span className="mt-5 inline-flex items-center rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-contrast)] transition-colors group-hover:bg-[var(--accent-hover)]">
          Choose {multiple ? 'Files' : 'File'}
        </span>
      )}
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  sublabel,
  className = '',
}: {
  value: number;
  label?: string;
  sublabel?: string;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={`w-full ${className}`}>
      {(label || sublabel) && (
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-[var(--text-primary)]">{label ?? 'Processing…'}</span>
          <span className="shrink-0 font-mono tabular-nums text-[var(--text-secondary)]">
            {sublabel ?? `${clamped}%`}
          </span>
        </div>
      )}
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function BeforeAfterSlider({
  beforeSrc,
  afterSrc,
  beforeLabel = 'Before',
  afterLabel = 'After',
  className = '',
}: {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel?: string;
  afterLabel?: string;
  className?: string;
}) {
  const [pos, setPos] = useState(50);

  return (
    <div className={`relative select-none overflow-hidden rounded-xl border border-[var(--border-subtle)] studio-checkerboard ${className}`}>
      <img src={afterSrc} alt={afterLabel} className="block max-h-[520px] w-full object-contain" draggable={false} />
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      >
        <img src={beforeSrc} alt={beforeLabel} className="block h-full w-full object-contain" draggable={false} />
      </div>
      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
        style={{ left: `${pos}%` }}
      >
        <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white bg-neutral-950 text-xs font-semibold text-white shadow-lg">
          ⇄
        </div>
      </div>
      <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-neutral-950/80 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-sm">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-neutral-950/80 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-sm">
        {afterLabel}
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label="Compare before and after"
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}

export function CanvasStage({
  canvasRef,
  width,
  height,
  checkerboard = true,
  label,
  className = '',
  children,
}: {
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  width?: number;
  height?: number;
  checkerboard?: boolean;
  label?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${className}`}>
      {label && (
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)]">
          <span>{label}</span>
          {width && height ? <span className="font-mono tabular-nums text-[var(--text-muted)]">{width} × {height}</span> : null}
        </div>
      )}
      <div className={`relative flex min-h-[200px] items-center justify-center p-2 ${checkerboard ? 'studio-checkerboard' : ''}`}>
        {canvasRef ? (
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            className="max-h-[520px] max-w-full rounded object-contain shadow-xs"
          />
        ) : (
          children
        )}
      </div>
    </div>
  );
}

export interface DataTableColumn<T> {
  key: keyof T | string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render?: (row: T, index: number) => React.ReactNode;
}

export function DataTable<T extends Record<string, unknown>>({
  columns,
  rows,
  emptyText = 'No rows to display.',
  maxHeight = 'max-h-96',
}: {
  columns: DataTableColumn<T>[];
  rows: T[];
  emptyText?: string;
  maxHeight?: string;
}) {
  return (
    <div className={`overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] studio-scrollbar ${maxHeight}`}>
      <table className="min-w-full divide-y divide-[var(--border-subtle)] text-left text-xs">
        <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
          <tr>
            {columns.map((col) => (
              <th
                key={String(col.key)}
                className={`whitespace-nowrap px-3.5 py-2.5 font-semibold ${
                  col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                }`}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-primary)]">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-[var(--text-muted)]">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => (
              <tr key={idx} className="hover:bg-[var(--bg-elevated)]/60">
                {columns.map((col) => (
                  <td
                    key={String(col.key)}
                    className={`whitespace-nowrap px-3.5 py-2.5 ${
                      col.align === 'right' ? 'text-right tabular-nums' : col.align === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    {col.render ? col.render(row, idx) : String(row[col.key as keyof T] ?? '')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  className = '',
}: {
  tabs: { id: T; label: string; badge?: string | number }[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex flex-wrap gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              isActive
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                  isActive
                    ? 'bg-[var(--bg-surface)]/20 text-[var(--accent-contrast)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)]">
        <span>{label}</span>
        {icon && <span className="text-[var(--text-primary)]">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-[var(--text-primary)]">
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-[var(--text-muted)]">{hint}</div>}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <ActionButton
      variant="secondary"
      size="sm"
      onClick={handleCopy}
      icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      className={className}
    >
      {copied ? 'Copied' : label}
    </ActionButton>
  );
}

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            {title && (
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {subtitle}
              </p>
            )}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--text-secondary)]">{label}</span>
        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full cursor-pointer"
      />
    </label>
  );
}
