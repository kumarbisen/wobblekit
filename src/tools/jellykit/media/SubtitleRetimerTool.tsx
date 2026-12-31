import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Merge,
  Pause,
  Play,
  Plus,
  Split,
  Subtitles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { downloadText } from '../../../core';
import {
  ActionButton,
  CopyButton,
  DropZone,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core/ui';

interface SubtitleCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

interface CueIssue {
  cueId: string;
  index: number;
  severity: 'warn' | 'error';
  message: string;
}

type ExportFormat = 'srt' | 'vtt' | 'txt' | 'json';

const DEMO_SRT = `1
00:00:00,400 --> 00:00:03,200
Namaste dosto! Welcome back to the local creator studio.

2
00:00:03,050 --> 00:00:05,800
Aaj hum dekhenge ki bina kisi cloud upload ke video editing kaise karein.

3
00:00:06,000 --> 00:00:08,100
Every single tool runs 100% locally in your browser RAM with zero server cost!

4
00:00:08,300 --> 00:00:11,600
Pehle audio trim karo, phir GIF89a banao,
aur finally SRT captions ko sync karo.

5
00:00:11,900 --> 00:00:13,400
Hit subscribe aur milte hain next episode mein!`;

const FPS_PRESETS = [
  { label: '23.976 → 25 fps', factor: 23.976 / 25 },
  { label: '25 → 23.976 fps', factor: 25 / 23.976 },
  { label: '23.976 → 24 fps', factor: 23.976 / 24 },
  { label: '24 → 25 fps', factor: 24 / 25 },
  { label: '29.97 → 30 fps', factor: 29.97 / 30 },
  { label: '30 → 29.97 fps', factor: 30 / 29.97 },
];

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseTimeToMs(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  let h = 0;
  let m = 0;
  let s = 0;
  if (parts.length === 3) {
    h = Number(parts[0]) || 0;
    m = Number(parts[1]) || 0;
    s = Number(parts[2]) || 0;
  } else if (parts.length === 2) {
    m = Number(parts[0]) || 0;
    s = Number(parts[1]) || 0;
  } else {
    s = Number(parts[0]) || 0;
  }
  return Math.max(0, Math.round((h * 3600 + m * 60 + s) * 1000));
}

function formatMs(ms: number, sep: ',' | '.' = ','): string {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor((safe % 3_600_000) / 60_000);
  const s = Math.floor((safe % 60_000) / 1000);
  const rem = safe % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(rem).padStart(3, '0')}`;
}

function parseSubtitles(input: string): SubtitleCue[] {
  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  // Remove WEBVTT header / NOTE blocks
  const body = normalized.replace(/^WEBVTT[^\n]*\n*/i, '').trim();
  const blocks = body.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l, i) => !(i === 0 && l.startsWith('NOTE')));
    if (lines.length === 0) continue;

    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx === -1) continue;

    const timeLine = lines[arrowIdx];
    const [startRaw, endAndSettings] = timeLine.split('-->');
    if (!startRaw || !endAndSettings) continue;
    const endRaw = endAndSettings.trim().split(/\s+/)[0];
    const startMs = parseTimeToMs(startRaw);
    const endMs = Math.max(startMs + 100, parseTimeToMs(endRaw));
    const text = lines.slice(arrowIdx + 1).join('\n').trim();
    cues.push({ id: uid(), startMs, endMs, text });
  }

  return cues;
}

function serializeSubtitles(cues: SubtitleCue[], format: ExportFormat): string {
  if (format === 'srt') {
    return cues
      .map((c, i) => `${i + 1}\n${formatMs(c.startMs, ',')} --> ${formatMs(c.endMs, ',')}\n${c.text}`)
      .join('\n\n');
  }
  if (format === 'vtt') {
    return `WEBVTT\n\n${cues
      .map((c, i) => `${i + 1}\n${formatMs(c.startMs, '.')} --> ${formatMs(c.endMs, '.')}\n${c.text}`)
      .join('\n\n')}`;
  }
  if (format === 'txt') {
    return cues.map((c) => c.text.replace(/\n/g, ' ')).join('\n');
  }
  return JSON.stringify(
    cues.map((c, i) => ({
      index: i + 1,
      start: formatMs(c.startMs, '.'),
      end: formatMs(c.endMs, '.'),
      startMs: c.startMs,
      endMs: c.endMs,
      text: c.text,
    })),
    null,
    2
  );
}

function wrapTextToLines(text: string, maxChars = 42): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= maxChars) return flat;
  const words = flat.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur ? `${cur} ${w}` : w).length <= maxChars) {
      cur = cur ? `${cur} ${w}` : w;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}

function splitCueText(text: string): [string, string] {
  const clean = text.trim();
  const lines = clean.split('\n');
  if (lines.length >= 2) {
    const mid = Math.ceil(lines.length / 2);
    return [lines.slice(0, mid).join('\n'), lines.slice(mid).join('\n')];
  }
  const words = clean.split(/\s+/);
  if (words.length <= 1) return [clean, clean];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
}

export default function SubtitleRetimerTool() {
  const { toast } = useToast();
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [rawInput, setRawInput] = useState('');
  const [shiftMs, setShiftMs] = useState(500);
  const [speedFactor, setSpeedFactor] = useState(1.0);
  const [anchorFirstCue, setAnchorFirstCue] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('srt');
  const [fileNameStem, setFileNameStem] = useState('subtitles');

  // Preview ticker
  const [tickerPlaying, setTickerPlaying] = useState(false);
  const [tickerMs, setTickerMs] = useState(0);
  const tickerRafRef = useRef<number>(0);
  const lastWallRef = useRef<number>(0);

  const totalDurationMs = useMemo(
    () => (cues.length > 0 ? Math.max(...cues.map((c) => c.endMs)) : 0),
    [cues]
  );

  useEffect(() => {
    if (!tickerPlaying || totalDurationMs <= 0) {
      cancelAnimationFrame(tickerRafRef.current);
      return;
    }
    lastWallRef.current = performance.now();
    const tick = (now: number) => {
      const dt = now - lastWallRef.current;
      lastWallRef.current = now;
      setTickerMs((prev) => {
        const next = prev + dt;
        if (next >= totalDurationMs) {
          setTickerPlaying(false);
          return totalDurationMs;
        }
        return next;
      });
      tickerRafRef.current = requestAnimationFrame(tick);
    };
    tickerRafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(tickerRafRef.current);
  }, [tickerPlaying, totalDurationMs]);

  const activeCue = useMemo(
    () => cues.find((c) => tickerMs >= c.startMs && tickerMs <= c.endMs) ?? null,
    [cues, tickerMs]
  );

  // Readability & timing QA analysis
  const issues = useMemo<CueIssue[]>(() => {
    const out: CueIssue[] = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const durSec = Math.max(0.05, (c.endMs - c.startMs) / 1000);
      const chars = c.text.replace(/\n/g, '').length;
      const cps = chars / durSec;
      const lines = c.text.split('\n');
      const maxLineLen = Math.max(0, ...lines.map((l) => l.length));

      if (i > 0 && cues[i - 1].endMs > c.startMs) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'error',
          message: `Overlaps previous cue by ${cues[i - 1].endMs - c.startMs}ms`,
        });
      }
      if (cps > 25) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'error',
          message: `Very fast reading speed (${cps.toFixed(1)} CPS > 25)`,
        });
      } else if (cps > 20) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'warn',
          message: `Fast reading speed (${cps.toFixed(1)} CPS > 20)`,
        });
      }
      if (maxLineLen > 42) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'warn',
          message: `Line exceeds 42 chars (${maxLineLen} chars)`,
        });
      }
      if (lines.length > 2) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'warn',
          message: `${lines.length} lines (recommended max 2)`,
        });
      }
      if (durSec < 0.8) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'warn',
          message: `Short duration (${durSec.toFixed(2)}s < 0.8s)`,
        });
      }
      if (durSec > 7) {
        out.push({
          cueId: c.id,
          index: i + 1,
          severity: 'warn',
          message: `Long duration (${durSec.toFixed(2)}s > 7.0s)`,
        });
      }
    }
    return out;
  }, [cues]);

  const overlapCount = useMemo(
    () => issues.filter((it) => it.message.startsWith('Overlaps')).length,
    [issues]
  );

  const avgCps = useMemo(() => {
    if (cues.length === 0) return 0;
    const sum = cues.reduce((acc, c) => {
      const dur = Math.max(0.05, (c.endMs - c.startMs) / 1000);
      return acc + c.text.replace(/\n/g, '').length / dur;
    }, 0);
    return sum / cues.length;
  }, [cues]);

  const loadRawText = useCallback(
    (text: string, label: string) => {
      const parsed = parseSubtitles(text);
      if (parsed.length === 0) {
        toast('No valid SRT/VTT cues found', {
          description: 'Ensure timestamps follow HH:MM:SS,mmm --> HH:MM:SS,mmm format.',
          kind: 'error',
        });
        return;
      }
      setCues(parsed);
      setRawInput(text);
      setTickerMs(parsed[0].startMs);
      setTickerPlaying(false);
      toast(`Loaded ${parsed.length} cues`, { description: label, kind: 'success' });
    },
    [toast]
  );

  const handleLoadDemo = () => {
    setFileNameStem('hinglish-podcast-demo');
    loadRawText(DEMO_SRT, 'Demo Hinglish/English subtitles with QA examples');
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const text = await file.text();
    setFileNameStem(file.name.replace(/\.(srt|vtt|txt)$/i, '') || 'subtitles');
    loadRawText(text, file.name);
  };

  const applyShift = (deltaMs: number) => {
    setCues((prev) =>
      prev.map((c) => {
        const nextStart = Math.max(0, c.startMs + deltaMs);
        const dur = Math.max(100, c.endMs - c.startMs);
        return { ...c, startMs: nextStart, endMs: nextStart + dur };
      })
    );
    toast(`Shifted all cues by ${deltaMs >= 0 ? '+' : ''}${deltaMs}ms`, { kind: 'success' });
  };

  const applySpeedRetime = (factor: number) => {
    if (!Number.isFinite(factor) || factor <= 0) return;
    setCues((prev) => {
      if (prev.length === 0) return prev;
      const anchor = anchorFirstCue ? prev[0].startMs : 0;
      return prev.map((c) => {
        const nextStart = Math.max(0, Math.round(anchor + (c.startMs - anchor) * factor));
        const nextEnd = Math.max(nextStart + 100, Math.round(anchor + (c.endMs - anchor) * factor));
        return { ...c, startMs: nextStart, endMs: nextEnd };
      });
    });
    toast(`Retimed timestamps ×${factor.toFixed(4)}`, { kind: 'success' });
  };

  const autoFixOverlaps = () => {
    let fixed = 0;
    setCues((prev) => {
      const sorted = [...prev].sort((a, b) => a.startMs - b.startMs);
      for (let i = 0; i < sorted.length - 1; i++) {
        if (sorted[i].endMs > sorted[i + 1].startMs) {
          sorted[i] = {
            ...sorted[i],
            endMs: Math.max(sorted[i].startMs + 120, sorted[i + 1].startMs - 20),
          };
          fixed++;
        }
      }
      return sorted;
    });
    toast(fixed > 0 ? `Fixed ${fixed} overlapping cue${fixed > 1 ? 's' : ''}` : 'No overlaps detected', {
      kind: 'success',
    });
  };

  const autoWrapAllLines = () => {
    setCues((prev) => prev.map((c) => ({ ...c, text: wrapTextToLines(c.text, 42) })));
    toast('Wrapped all cues to ≤42 chars/line', { kind: 'success' });
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].endMs : 0;
    const nextStart = lastEnd + 200;
    setCues((prev) => [...prev, { id: uid(), startMs: nextStart, endMs: nextStart + 2200, text: 'New subtitle line' }]);
  };

  const deleteCue = (id: string) => {
    setCues((prev) => prev.filter((c) => c.id !== id));
  };

  const mergeWithNext = (index: number) => {
    if (index >= cues.length - 1) return;
    setCues((prev) => {
      const next = [...prev];
      const a = next[index];
      const b = next[index + 1];
      next.splice(index, 2, {
        id: a.id,
        startMs: a.startMs,
        endMs: Math.max(a.endMs, b.endMs),
        text: `${a.text.trim()}\n${b.text.trim()}`,
      });
      return next;
    });
  };

  const splitAtMidpoint = (index: number) => {
    setCues((prev) => {
      const cue = prev[index];
      const midMs = Math.round((cue.startMs + cue.endMs) / 2);
      const [firstText, secondText] = splitCueText(cue.text);
      const next = [...prev];
      next.splice(
        index,
        1,
        { id: cue.id, startMs: cue.startMs, endMs: Math.max(cue.startMs + 100, midMs - 20), text: firstText },
        { id: uid(), startMs: midMs, endMs: Math.max(midMs + 100, cue.endMs), text: secondText }
      );
      return next;
    });
  };

  const exportedOutput = useMemo(() => serializeSubtitles(cues, exportFormat), [cues, exportFormat]);

  const handleDownload = () => {
    if (cues.length === 0) return;
    const mimeMap: Record<ExportFormat, string> = {
      srt: 'text/plain;charset=utf-8',
      vtt: 'text/vtt;charset=utf-8',
      txt: 'text/plain;charset=utf-8',
      json: 'application/json;charset=utf-8',
    };
    downloadText(exportedOutput, `${fileNameStem}.${exportFormat}`, mimeMap[exportFormat]);
    toast(`Exported ${exportFormat.toUpperCase()}`, { description: `${cues.length} cues`, kind: 'success' });
  };

  const issueMap = useMemo(() => {
    const map = new Map<string, CueIssue[]>();
    for (const it of issues) {
      const arr = map.get(it.cueId) ?? [];
      arr.push(it);
      map.set(it.cueId, arr);
    }
    return map;
  }, [issues]);

  return (
    <ToolShell
      title="SRT / VTT Subtitle Editor & Retimer"
      description="Edit subtitle cues inline, shift timestamps in bulk, convert FPS/speed, detect CPS/line-length/overlap issues with one-click fixes, preview synced captions live, and export SRT, VTT, TXT, or JSON."
      badge="#70 Media"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Subtitles"
      actions={
        cues.length > 0 ? (
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={() => {
              setTickerPlaying(false);
              setCues([]);
              setRawInput('');
            }}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Clear
          </ActionButton>
        ) : undefined
      }
    >
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <DropZone
            accept=".srt,.vtt,.txt,text/plain,text/vtt"
            compact
            onFiles={handleFiles}
            title="Drop .SRT or .VTT subtitle file"
            subtitle="Or paste raw captions below and click Parse"
          />
        </div>
        <div className="lg:col-span-7">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-primary)]">Paste SRT / VTT Text</span>
              <ActionButton
                size="sm"
                variant="secondary"
                onClick={() => loadRawText(rawInput, 'Pasted captions')}
                disabled={!rawInput.trim()}
              >
                Parse Text
              </ActionButton>
            </div>
            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              rows={4}
              placeholder={'1\n00:00:01,000 --> 00:00:03,500\nHello world!'}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none studio-scrollbar"
            />
          </div>
        </div>
      </div>

      {cues.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Total Cues" value={cues.length} hint={`Duration ${formatMs(totalDurationMs, '.')}`} icon={<Subtitles className="h-4 w-4" />} />
            <StatCard label="Avg Reading Speed" value={`${avgCps.toFixed(1)} CPS`} hint="Target ≤ 20 chars/sec" icon={<Play className="h-4 w-4" />} />
            <StatCard label="Overlaps" value={overlapCount} hint={overlapCount > 0 ? 'Use Auto-Fix Overlaps' : 'Clean timeline'} icon={<AlertTriangle className="h-4 w-4" />} />
            <StatCard label="QA Findings" value={issues.length} hint="CPS, length & timing checks" icon={<Wand2 className="h-4 w-4" />} />
          </div>

          {/* Live Preview Ticker */}
          <SectionCard
            title="Live Subtitle Preview Ticker"
            subtitle="Simulated playback synced to your retimed timestamps"
            actions={
              <ActionButton
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (!tickerPlaying && tickerMs >= totalDurationMs) setTickerMs(0);
                  setTickerPlaying((p) => !p);
                }}
                icon={tickerPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              >
                {tickerPlaying ? 'Pause' : 'Play Ticker'}
              </ActionButton>
            }
          >
            <div className="flex min-h-[120px] flex-col items-center justify-end rounded-xl border border-[var(--border-subtle)] bg-[#09090b] p-5 text-center">
              <div className="mb-3 min-h-[3.2rem] max-w-2xl whitespace-pre-line rounded-md bg-black/80 px-4 py-2 text-sm font-medium leading-snug text-white sm:text-base">
                {activeCue ? activeCue.text : <span className="text-neutral-600">— No active cue at {formatMs(tickerMs, '.')} —</span>}
              </div>
              <div className="flex w-full items-center gap-3">
                <span className="font-mono text-[11px] tabular-nums text-neutral-400">
                  {formatMs(tickerMs, '.')}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(100, totalDurationMs)}
                  step={50}
                  value={Math.min(tickerMs, totalDurationMs)}
                  onChange={(e) => setTickerMs(Number(e.target.value))}
                  className="flex-1 cursor-pointer"
                />
                <span className="font-mono text-[11px] tabular-nums text-neutral-400">
                  {formatMs(totalDurationMs, '.')}
                </span>
              </div>
            </div>
          </SectionCard>

          {/* Bulk Retime & QA */}
          <div className="grid gap-6 lg:grid-cols-12">
            <SectionCard
              className="lg:col-span-6"
              title="Bulk Time Shift & FPS Retimer"
              subtitle="Shift by exact offset or linearly scale for frame-rate conversions"
            >
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Time Shift Offset (ms)</span>
                    <input
                      type="number"
                      step={50}
                      value={shiftMs}
                      onChange={(e) => setShiftMs(Number(e.target.value) || 0)}
                      className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-right font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[-1000, -500, -100, 100, 500, 1000].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => applyShift(d)}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        {d > 0 ? `+${d >= 1000 ? `${d / 1000}s` : `${d}ms`}` : `${d <= -1000 ? `${d / 1000}s` : `${d}ms`}`}
                      </button>
                    ))}
                    <ActionButton size="sm" variant="primary" onClick={() => applyShift(shiftMs)}>
                      Apply {shiftMs >= 0 ? `+${shiftMs}` : shiftMs}ms
                    </ActionButton>
                  </div>
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
                  <div className="text-xs font-medium text-[var(--text-secondary)]">Linear FPS Presets</div>
                  <div className="flex flex-wrap gap-1.5">
                    {FPS_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => applySpeedRetime(p.factor)}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <SliderField
                    label="Custom Speed Multiplier"
                    value={speedFactor}
                    min={0.5}
                    max={2.0}
                    step={0.005}
                    unit="x"
                    onChange={setSpeedFactor}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={anchorFirstCue}
                        onChange={(e) => setAnchorFirstCue(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      Anchor scaling at Cue #1
                    </label>
                    <ActionButton size="sm" variant="secondary" onClick={() => applySpeedRetime(speedFactor)}>
                      Scale ×{speedFactor.toFixed(3)}
                    </ActionButton>
                  </div>
                </div>
              </div>
            </SectionCard>

            <SectionCard
              className="lg:col-span-6"
              title="Readability QA & Quick Fixes"
              subtitle="Checks CPS (>20/25), line width (>42 ch), line count (>2), duration & overlaps"
              actions={
                <div className="flex flex-wrap gap-2">
                  <ActionButton size="sm" variant="secondary" onClick={autoFixOverlaps} disabled={overlapCount === 0} icon={<Wand2 className="h-3.5 w-3.5" />}>
                    Fix Overlaps
                  </ActionButton>
                  <ActionButton size="sm" variant="secondary" onClick={autoWrapAllLines}>
                    Wrap ≤42ch
                  </ActionButton>
                </div>
              }
            >
              {issues.length === 0 ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-6 text-center text-xs text-[var(--text-secondary)]">
                  All cues pass CPS, line-length, duration, and overlap checks.
                </div>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-auto pr-1 studio-scrollbar">
                  {issues.map((it, idx) => (
                    <div
                      key={`${it.cueId}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2 text-xs"
                    >
                      <span className="font-mono font-semibold text-[var(--text-primary)]">#{it.index}</span>
                      <span className="flex-1 text-[var(--text-secondary)]">{it.message}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          it.severity === 'error'
                            ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {it.severity}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          {/* Inline Cue Editor */}
          <SectionCard
            title="Inline Cue Editor"
            subtitle="Edit start/end times or text directly — merge adjacent cues or split at midpoint"
            actions={
              <ActionButton size="sm" variant="secondary" onClick={addCue} icon={<Plus className="h-3.5 w-3.5" />}>
                Add Cue
              </ActionButton>
            }
          >
            <div className="max-h-[480px] space-y-3 overflow-auto pr-1 studio-scrollbar">
              {cues.map((cue, idx) => {
                const durSec = Math.max(0.05, (cue.endMs - cue.startMs) / 1000);
                const cps = cue.text.replace(/\n/g, '').length / durSec;
                const cueIssues = issueMap.get(cue.id) ?? [];
                const isActive = activeCue?.id === cue.id;
                return (
                  <div
                    key={cue.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isActive
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTickerMs(cue.startMs)}
                          className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-[var(--accent)] px-1.5 font-mono text-[11px] font-semibold text-[var(--accent-contrast)] cursor-pointer"
                          title="Jump preview ticker to this cue"
                        >
                          {idx + 1}
                        </button>
                        <input
                          type="text"
                          value={formatMs(cue.startMs, ',')}
                          onChange={(e) => updateCue(cue.id, { startMs: parseTimeToMs(e.target.value) })}
                          className="w-[108px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]"
                          aria-label={`Cue ${idx + 1} start time`}
                        />
                        <span className="font-mono text-xs text-[var(--text-muted)]">→</span>
                        <input
                          type="text"
                          value={formatMs(cue.endMs, ',')}
                          onChange={(e) => updateCue(cue.id, { endMs: Math.max(cue.startMs + 100, parseTimeToMs(e.target.value)) })}
                          className="w-[108px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]"
                          aria-label={`Cue ${idx + 1} end time`}
                        />
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {durSec.toFixed(2)}s · {cps.toFixed(1)} CPS
                        </span>
                        {cueIssues.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-primary)]">
                            <AlertTriangle className="h-3 w-3" /> {cueIssues.length}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <ActionButton size="sm" variant="ghost" onClick={() => splitAtMidpoint(idx)} icon={<Split className="h-3.5 w-3.5" />}>
                          Split
                        </ActionButton>
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          onClick={() => mergeWithNext(idx)}
                          disabled={idx === cues.length - 1}
                          icon={<Merge className="h-3.5 w-3.5" />}
                        >
                          Merge
                        </ActionButton>
                        <ActionButton size="sm" variant="ghost" onClick={() => deleteCue(cue.id)} aria-label="Delete cue" icon={<Trash2 className="h-3.5 w-3.5" />} />
                      </div>
                    </div>
                    <textarea
                      rows={Math.max(1, Math.min(4, cue.text.split('\n').length))}
                      value={cue.text}
                      onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </SectionCard>

          {/* Export */}
          <SectionCard
            title="Export Clean Subtitles"
            actions={
              <Tabs<ExportFormat>
                tabs={[
                  { id: 'srt', label: 'SRT' },
                  { id: 'vtt', label: 'VTT' },
                  { id: 'txt', label: 'TXT' },
                  { id: 'json', label: 'JSON' },
                ]}
                active={exportFormat}
                onChange={setExportFormat}
              />
            }
          >
            <textarea
              readOnly
              value={exportedOutput}
              rows={8}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar"
            />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <ActionButton variant="primary" onClick={handleDownload} icon={<Download className="h-4 w-4" />}>
                Download .{exportFormat.toUpperCase()}
              </ActionButton>
              <CopyButton text={exportedOutput} label={`Copy ${exportFormat.toUpperCase()}`} />
            </div>
          </SectionCard>
        </>
      )}
    </ToolShell>
  );
}
