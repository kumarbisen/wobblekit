import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Download,
  Film,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  ToolShell,
  captureCanvasStreamToVideo,
  downloadBlob,
  downloadText,
  exportCsv,
  generateSampleNotesText,
  loadPipeline,
  readPdfPages,
  speakTextPreview,
  useToast,
} from '../../../core';
import {
  buildScriptText,
  buildStudyReelScript,
  type FlashcardItem,
  type ReelSlide,
} from './studyParser';

type ReelThemeId = 'midnight' | 'paper' | 'emerald' | 'violet';

interface ReelTheme {
  id: ReelThemeId;
  label: string;
  bg1: string;
  bg2: string;
  fg: string;
  muted: string;
  accent: string;
  pillBg: string;
  pillFg: string;
}

const REEL_THEMES: ReelTheme[] = [
  {
    id: 'midnight',
    label: 'Midnight Study',
    bg1: '#0f172a',
    bg2: '#090d16',
    fg: '#f8fafc',
    muted: '#94a3b8',
    accent: '#38bdf8',
    pillBg: 'rgba(56,189,248,0.2)',
    pillFg: '#7dd3fc',
  },
  {
    id: 'paper',
    label: 'Warm Paper',
    bg1: '#faf6ee',
    bg2: '#ede5d5',
    fg: '#1e293b',
    muted: '#64748b',
    accent: '#d97706',
    pillBg: 'rgba(217,119,6,0.16)',
    pillFg: '#92400e',
  },
  {
    id: 'emerald',
    label: 'Emerald Focus',
    bg1: '#052e27',
    bg2: '#041210',
    fg: '#ecfdf5',
    muted: '#6ee7b7',
    accent: '#34d399',
    pillBg: 'rgba(52,211,153,0.2)',
    pillFg: '#a7f3d0',
  },
  {
    id: 'violet',
    label: 'Violet Lab',
    bg1: '#1e1b4b',
    bg2: '#0a0918',
    fg: '#eef2ff',
    muted: '#a5b4fc',
    accent: '#c084fc',
    pillBg: 'rgba(192,132,252,0.22)',
    pillFg: '#e9d5ff',
  },
];

function createLofiPad(ctx: AudioContext, dest: AudioNode, gainVal = 0.08): () => void {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 620;
  const master = ctx.createGain();
  master.gain.value = gainVal;
  filter.connect(master);
  master.connect(dest);

  const freqs = [174.61, 220.0, 261.63, 329.63]; // Warm Fmaj7 pad
  const oscs = freqs.map((f, i) => {
    const osc = ctx.createOscillator();
    osc.type = i % 2 === 0 ? 'sine' : 'triangle';
    osc.frequency.value = f;
    osc.detune.value = (i - 1.5) * 4;
    osc.connect(filter);
    osc.start();
    return osc;
  });

  return () => {
    for (const o of oscs) {
      try {
        o.stop();
      } catch {
        /* noop */
      }
    }
  };
}

function wrapSlideText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

export default function StudyReelsTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const lofiStopRef = useRef<(() => void) | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playingRef = useRef<boolean>(false);

  const [notes, setNotes] = useState<string>(() => generateSampleNotesText());
  const [topic, setTopic] = useState<string>('Project Apollo');
  const [slides, setSlides] = useState<ReelSlide[]>([]);
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [themeId, setThemeId] = useState<ReelThemeId>('midnight');
  const [targetSec, setTargetSec] = useState<number>(45);
  const [lofiEnabled, setLofiEnabled] = useState<boolean>(true);
  const [speechRate, setSpeechRate] = useState<number>(1.02);

  const [summarizerStatus, setSummarizerStatus] = useState<string>('Local TextRank + TF-IDF (Instant)');
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>('');

  const theme = REEL_THEMES.find((t) => t.id === themeId) ?? REEL_THEMES[0];
  const totalDur = Math.max(1, slides.reduce((sum, s) => sum + s.durationSec, 0));

  const generateReelFromNotes = useCallback(
    (sourceText: string, summaryOverride?: string) => {
      const built = buildStudyReelScript(sourceText, { targetSeconds: targetSec, summaryOverride });
      setTopic(built.topic);
      setSlides(built.slides);
      setFlashcards(built.flashcards);
      setCurrentTimeSec(0);
    },
    [targetSec]
  );

  useEffect(() => {
    generateReelFromNotes(generateSampleNotesText());
    return () => {
      cancelAnimationFrame(rafRef.current);
      playingRef.current = false;
      lofiStopRef.current?.();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      registryRef.current?.disposeAll();
    };
  }, [generateReelFromNotes]);

  const drawReelFrame = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas || slides.length === 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width; // 540
      const h = canvas.height; // 960

      // Locate active slide
      let cursor = 0;
      let activeIdx = 0;
      let localSec = 0;
      for (let i = 0; i < slides.length; i++) {
        if (timeSec < cursor + slides[i].durationSec || i === slides.length - 1) {
          activeIdx = i;
          localSec = Math.max(0, timeSec - cursor);
          break;
        }
        cursor += slides[i].durationSec;
      }
      const slide = slides[activeIdx];
      const slideFrac = Math.max(0, Math.min(1, localSec / Math.max(0.5, slide.durationSec)));
      const enterAlpha = Math.min(1, localSec / 0.28);
      const slideOffset = (1 - enterAlpha) * 28;

      // 1. Background gradient
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, theme.bg1);
      bg.addColorStop(1, theme.bg2);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Decorative ambient circles
      ctx.save();
      ctx.fillStyle = `${theme.accent}18`;
      ctx.beginPath();
      ctx.arc(w * 0.85, h * 0.16, 170 + Math.sin(timeSec * 1.1) * 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(w * 0.15, h * 0.86, 150 + Math.cos(timeSec * 0.9) * 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Segmented Instagram/Reels Top Progress Bar
      const gap = 6;
      const barMargin = 24;
      const barW = (w - barMargin * 2 - gap * (slides.length - 1)) / slides.length;
      slides.forEach((_s, i) => {
        const bx = barMargin + i * (barW + gap);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.beginPath();
        ctx.roundRect(bx, 28, barW, 5, 3);
        ctx.fill();
        const fillFrac = i < activeIdx ? 1 : i === activeIdx ? slideFrac : 0;
        if (fillFrac > 0) {
          ctx.fillStyle = theme.accent;
          ctx.beginPath();
          ctx.roundRect(bx, 28, barW * fillFrac, 5, 3);
          ctx.fill();
        }
      });

      // 3. Slide Content with Enter Transition
      ctx.save();
      ctx.globalAlpha = enterAlpha;
      ctx.translate(0, slideOffset);

      // Badge pill
      ctx.font = '700 14px ui-monospace, monospace';
      const badgeW = ctx.measureText(slide.badge).width + 32;
      ctx.fillStyle = theme.pillBg;
      ctx.beginPath();
      ctx.roundRect(38, 118, badgeW, 34, 17);
      ctx.fill();
      ctx.fillStyle = theme.pillFg;
      ctx.textAlign = 'left';
      ctx.fillText(slide.badge, 54, 140);

      // Slide Title
      ctx.font = '900 40px Inter, system-ui, sans-serif';
      ctx.fillStyle = theme.fg;
      const titleLines = wrapSlideText(ctx, slide.title, w - 76).slice(0, 3);
      let y = 216;
      titleLines.forEach((ln) => {
        ctx.fillText(ln, 38, y);
        y += 48;
      });

      // Accent rule
      ctx.fillStyle = theme.accent;
      ctx.beginPath();
      ctx.roundRect(38, y - 22, 86, 6, 3);
      ctx.fill();

      // Slide Body
      ctx.font = '600 28px Inter, system-ui, sans-serif';
      ctx.fillStyle = theme.fg;
      const bodyLines = wrapSlideText(ctx, slide.body, w - 76).slice(0, 8);
      y += 38;
      bodyLines.forEach((ln) => {
        // Highlight lines containing key terms with subtle accent strip
        const hasKey = slide.highlightTerms.some((t) => t && ln.toLowerCase().includes(t.toLowerCase()));
        if (hasKey) {
          ctx.fillStyle = `${theme.accent}22`;
          ctx.beginPath();
          ctx.roundRect(32, y - 26, w - 64, 36, 8);
          ctx.fill();
        }
        ctx.fillStyle = theme.fg;
        ctx.fillText(ln, 38, y);
        y += 42;
      });

      // Highlight keyword pills
      if (slide.highlightTerms.length > 0) {
        let px = 38;
        const py = h - 186;
        ctx.font = '700 13px Inter, system-ui, sans-serif';
        slide.highlightTerms.slice(0, 3).forEach((term) => {
          const tw = ctx.measureText(term).width + 24;
          if (px + tw > w - 38) return;
          ctx.fillStyle = theme.pillBg;
          ctx.beginPath();
          ctx.roundRect(px, py, tw, 30, 15);
          ctx.fill();
          ctx.fillStyle = theme.pillFg;
          ctx.fillText(term, px + 12, py + 20);
          px += tw + 8;
        });
      }

      ctx.restore();

      // 4. Bottom Audio Pulse & Metadata
      const bars = 26;
      for (let i = 0; i < bars; i++) {
        const bh = 6 + Math.abs(Math.sin(timeSec * 6.5 + i * 0.52)) * 22;
        const bx = 38 + i * 18;
        ctx.fillStyle = i % 3 === 0 ? theme.accent : `${theme.accent}66`;
        ctx.beginPath();
        ctx.roundRect(bx, h - 88 - bh / 2, 8, bh, 4);
        ctx.fill();
      }
      ctx.fillStyle = theme.muted;
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${activeIdx + 1}/${slides.length}  •  ${topic.slice(0, 26)}`, 38, h - 38);
      ctx.textAlign = 'right';
      ctx.fillText(`${timeSec.toFixed(1)}s / ${totalDur.toFixed(1)}s`, w - 38, h - 38);
    },
    [slides, theme, topic, totalDur]
  );

  useEffect(() => {
    let last = performance.now();
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      if (playingRef.current) {
        setCurrentTimeSec((prev) => {
          const next = prev + dt;
          if (next >= totalDur) {
            playingRef.current = false;
            setIsPlaying(false);
            lofiStopRef.current?.();
            return 0;
          }
          return next;
        });
      }
      drawReelFrame(currentTimeSec);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [currentTimeSec, drawReelFrame, totalDur]);

  const stopPreview = () => {
    playingRef.current = false;
    setIsPlaying(false);
    lofiStopRef.current?.();
    lofiStopRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => undefined);
    }
    audioCtxRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const startNarrationPreview = () => {
    if (isPlaying) {
      stopPreview();
      return;
    }
    if (slides.length === 0) return;
    playingRef.current = true;
    setIsPlaying(true);

    if (lofiEnabled) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = registryRef.current!.trackAudioContext(new Ctx());
      audioCtxRef.current = ctx;
      lofiStopRef.current = createLofiPad(ctx, ctx.destination, 0.06);
    }

    const fullText = slides.map((s) => `${s.title}. ${s.body}`).join('. ');
    speakTextPreview(fullText, { rate: speechRate });
  };

  const handleFileDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setBusy(true);
    setProgress(20);
    setProgressLabel(`Parsing ${file.name}…`);
    try {
      let extracted = '';
      if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
        const res = await readPdfPages(file, { renderCanvas: false, maxPages: 25 });
        extracted = res.pages.map((p) => p.text).filter(Boolean).join('\n\n');
        toast(`Extracted text from ${res.pages.length} PDF pages`, { kind: 'success' });
      } else {
        extracted = await file.text();
        toast(`Loaded ${file.name}`, { kind: 'success' });
      }
      if (!extracted.trim()) {
        toast('No readable text found in file', { kind: 'warning' });
        return;
      }
      setNotes(extracted);
      generateReelFromNotes(extracted);
      setSummarizerStatus('Local TextRank + TF-IDF (Instant)');
    } catch (err) {
      toast('Could not parse uploaded notes', {
        description: err instanceof Error ? err.message : 'Unsupported file',
        kind: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleNeuralSummarize = async () => {
    if (!notes.trim()) return;
    setBusy(true);
    setProgress(8);
    setProgressLabel('Loading DistilBART summarizer (~120 MB)…');
    try {
      const { pipeline, backend } = await loadPipeline(
        'summarization',
        RECOMMENDED_MODELS.summarizer.hfId,
        {
          modelSpec: RECOMMENDED_MODELS.summarizer,
          onProgress: (info) => {
            setProgress(info.progress);
            setProgressLabel(info.label ?? 'Downloading summarizer…');
          },
        }
      );
      const out = (await pipeline(notes.slice(0, 2600), { max_new_tokens: 90 })) as { summary_text?: string }[];
      const summary = out?.[0]?.summary_text?.trim();
      generateReelFromNotes(notes, summary);
      setSummarizerStatus(`DistilBART Neural (${backend.toUpperCase()})`);
      toast('Generated hook summary with DistilBART', { kind: 'success' });
    } catch (err) {
      setSummarizerStatus('Local TextRank + TF-IDF (Fallback)');
      toast('Neural summarizer unavailable — using local TextRank', {
        description: err instanceof Error ? err.message : 'Offline mode',
        kind: 'warning',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || slides.length === 0) return;
    stopPreview();
    setBusy(true);
    setProgress(0);
    setProgressLabel('Recording 9:16 study reel video…');

    let exportCtx: AudioContext | null = null;
    let stopPad: (() => void) | null = null;
    try {
      let audioStream: MediaStream | null = null;
      if (lofiEnabled) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        exportCtx = registryRef.current!.trackAudioContext(new Ctx());
        const dest = exportCtx.createMediaStreamDestination();
        stopPad = createLofiPad(exportCtx, dest, 0.08);
        audioStream = dest.stream;
      }

      const durMs = Math.min(30000, Math.max(6000, totalDur * 1000));
      const ac = registryRef.current!.createAbortController();
      const res = await captureCanvasStreamToVideo(canvas, durMs, {
        fps: 25,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => drawReelFrame((elapsedMs / 1000) * (totalDur / (durMs / 1000))),
        onProgress: (p) => setProgress(p),
      });
      downloadBlob(res.blob, `study-reel-${topic.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${res.extension}`);
      toast(`Exported 9:16 study reel (${res.extension.toUpperCase()})`, { kind: 'success' });
    } catch (err) {
      toast('Video export failed', {
        description: err instanceof Error ? err.message : 'Recording error',
        kind: 'error',
      });
    } finally {
      stopPad?.();
      if (exportCtx && exportCtx.state !== 'closed') {
        void exportCtx.close().catch(() => undefined);
      }
      setBusy(false);
    }
  };

  const moveSlide = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= slides.length) return;
    setSlides((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const updateSlide = (id: string, patch: Partial<ReelSlide>) => {
    setSlides((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const addSlide = () => {
    setSlides((prev) => [
      ...prev,
      {
        id: `slide-${Date.now()}`,
        kind: 'point',
        badge: 'BONUS POINT',
        title: 'Extra Insight',
        body: 'Write a crisp memorable takeaway here.',
        durationSec: 6,
        highlightTerms: [],
      },
    ]);
  };

  return (
    <ToolShell
      title='One-Click "Study Notes → Audio Reels" Converter'
      description="Paste notes or upload .txt/.md/.pdf, rank high-yield concepts with local TextRank/TF-IDF (or optional DistilBART), auto-structure into a 60s Hook → Key Points → Quiz → Recap reel, and export vertical video + flashcards CSV/JSON + script TXT."
      badge="Creator #11"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.summarizer]}
      onLoadSample={() => {
        const sample = generateSampleNotesText();
        setNotes(sample);
        generateReelFromNotes(sample);
        toast('Loaded demo study notes', { kind: 'success' });
      }}
      sampleLabel="Load Demo Notes"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => exportCsv(flashcards.map((f) => ({ Front: f.front, Back: f.back, Tag: f.tag })), 'study-flashcards.csv')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Cards CSV
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(JSON.stringify({ topic, flashcards, slides }, null, 2), 'study-reel.json', 'application/json')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            JSON
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(buildScriptText(topic, slides), 'study-reel-script.txt')}
            icon={<BookOpen className="h-3.5 w-3.5" />}
          >
            Script TXT
          </ActionButton>
          <ActionButton size="sm" onClick={handleExportVideo} loading={busy} icon={<Film className="h-3.5 w-3.5" />}>
            Export 9:16 Video
          </ActionButton>
        </div>
      }
    >
      {busy && (
        <SectionCard>
          <ProgressBar value={progress} label={progressLabel} />
        </SectionCard>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7">
          <SectionCard
            title="1. Study Notes Source (.txt / .md / .pdf)"
            subtitle={`Summarizer: ${summarizerStatus}`}
            actions={
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    generateReelFromNotes(notes);
                    setSummarizerStatus('Local TextRank + TF-IDF (Instant)');
                    toast('Rebuilt reel slides with TextRank', { kind: 'success' });
                  }}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                >
                  Rebuild Reel
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={handleNeuralSummarize} loading={busy}>
                  DistilBART Hook (~120 MB)
                </ActionButton>
              </div>
            }
          >
            <DropZone
              compact
              accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
              onFiles={handleFileDrop}
              title="Drop Study Notes (.pdf, .md, .txt)"
              subtitle="PDF text is extracted locally in browser RAM with zero uploads"
              className="mb-3"
            />
            <textarea
              rows={6}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Paste your lecture notes, bullet points, or chapter summary..."
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]"
            />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <SliderField label="Target Reel Duration" value={targetSec} min={25} max={90} unit="s" onChange={setTargetSec} />
              <SliderField label="Narration Rate" value={speechRate} min={0.75} max={1.45} step={0.05} unit="x" onChange={setSpeechRate} />
            </div>
          </SectionCard>

          <SectionCard
            title={`2. Editable Reel Slides (${slides.length} slides • ${totalDur.toFixed(1)}s)`}
            actions={
              <ActionButton variant="secondary" size="sm" onClick={addSlide} icon={<Plus className="h-3.5 w-3.5" />}>
                Add Slide
              </ActionButton>
            }
          >
            <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1 studio-scrollbar">
              {slides.map((s, idx) => (
                <div key={s.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-indigo-400">
                        {s.badge}
                      </span>
                      <label className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                        Duration:
                        <input
                          type="number"
                          min={2}
                          max={20}
                          step={0.5}
                          value={s.durationSec}
                          onChange={(e) => updateSlide(s.id, { durationSec: Math.max(2, Number(e.target.value)) })}
                          className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-primary)]"
                        />
                        s
                      </label>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => speakTextPreview(`${s.title}. ${s.body}`, { rate: speechRate })}
                        className="rounded p-1 text-indigo-400 hover:bg-[var(--bg-surface)] cursor-pointer"
                        title="Speak slide"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => moveSlide(idx, -1)} className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" aria-label="Move up">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => moveSlide(idx, 1)} className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" aria-label="Move down">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSlides((prev) => prev.filter((x) => x.id !== s.id))}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                        aria-label="Delete slide"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={s.title}
                    onChange={(e) => updateSlide(s.id, { title: e.target.value })}
                    className="mb-1.5 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)]"
                  />
                  <textarea
                    rows={2}
                    value={s.body}
                    onChange={(e) => updateSlide(s.id, { body: e.target.value })}
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                  />
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <SectionCard
            title="Live 9:16 Study Reel Preview"
            actions={
              <ActionButton
                size="sm"
                variant={isPlaying ? 'danger' : 'primary'}
                onClick={startNarrationPreview}
                icon={isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              >
                {isPlaying ? 'Stop' : 'Narrate Reel'}
              </ActionButton>
            }
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {REEL_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setThemeId(t.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                      themeId === t.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <input type="checkbox" checked={lofiEnabled} onChange={(e) => setLofiEnabled(e.target.checked)} />
                Lo-Fi Pad
              </label>
            </div>
            <div className="flex flex-col items-center rounded-xl bg-black/40 p-3">
              <canvas
                ref={canvasRef}
                width={540}
                height={960}
                className="max-h-[540px] w-auto rounded-2xl border border-[var(--border-subtle)] shadow-2xl"
              />
              <input
                type="range"
                min={0}
                max={totalDur}
                step={0.1}
                value={Math.min(currentTimeSec, totalDur)}
                onChange={(e) => setCurrentTimeSec(Number(e.target.value))}
                className="mt-3 w-full cursor-pointer"
              />
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
