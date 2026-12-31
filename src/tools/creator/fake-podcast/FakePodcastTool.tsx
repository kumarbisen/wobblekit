import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  ProgressBar,
  SectionCard,
  SliderField,
  ToolShell,
  captureCanvasStreamToVideo,
  downloadBlob,
  downloadText,
  generateSamplePodcastScript,
  useToast,
} from '../../../core';

type AspectKey = '9:16' | '16:9';
type SpeakerId = 'A' | 'B';

interface PodcastTurn {
  id: string;
  speaker: SpeakerId;
  text: string;
  durationSec: number;
}

interface HostConfig {
  name: string;
  role: string;
  color: string;
  initials: string;
  pitch: number;
  rate: number;
  voiceName: string;
}

function estimateTurnDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.8, Math.round((words / 2.6 + 0.5) * 10) / 10);
}

function parsePodcastScript(raw: string): PodcastTurn[] {
  const lines = raw.split(/\r?\n/);
  const turns: PodcastTurn[] = [];
  let speakerAName = '';
  let lastSpeaker: SpeakerId = 'B';

  for (const lineRaw of lines) {
    const line = lineRaw.trim();
    if (!line) continue;
    // Skip SRT index or timing arrows
    if (/^\d+$/.test(line) || /-->/.test(line)) continue;

    const match = line.match(/^([A-Za-z0-9 _-]{1,24}):\s*(.+)$/);
    if (match) {
      const label = match[1].trim().toLowerCase();
      const text = match[2].trim();
      if (!speakerAName) speakerAName = label;
      const isA =
        label === speakerAName ||
        label.includes('host a') ||
        label === 'host' ||
        label === 'alex' ||
        label === 'a';
      const speaker: SpeakerId = isA ? 'A' : 'B';
      lastSpeaker = speaker;
      turns.push({
        id: `t-${turns.length}-${Date.now()}`,
        speaker,
        text,
        durationSec: estimateTurnDuration(text),
      });
    } else {
      const speaker: SpeakerId = lastSpeaker === 'A' ? 'B' : 'A';
      lastSpeaker = speaker;
      turns.push({
        id: `t-${turns.length}-${Date.now()}`,
        speaker,
        text: line,
        durationSec: estimateTurnDuration(line),
      });
    }
  }
  return turns;
}

function topicToDebateScript(topic: string): string {
  const clean = topic.trim() || 'Should every AI app run locally in browser RAM?';
  return `Host: Hot take on today's thread: "${clean}". Are we actually ready for this shift?
Guest: Honestly, yes! Running models in browser RAM means zero server bills, zero API keys, and total privacy.
Host: Fair point, but what about laptops with 8 GB RAM or older phones without WebGPU?
Guest: That's why quantized 40 MB models with WASM fallback matter. Instant offline UX beats a loading spinner every time.
Host: So you think hybrid local-first apps will replace cloud subscriptions for everyday creators?
Guest: Already happening — creators love owning their footage and never hitting a watermark paywall.`;
}

function formatSrtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Generates a real subtle studio podcast bed + speaker-pitched syllable cadence track
 * so exported MP4/WebM files always have synced audible audio inside MediaRecorder.
 */
function generateDebateAudioTrack(turns: PodcastTurn[], totalDurSec: number, hostA: HostConfig, hostB: HostConfig): AudioBuffer {
  const sr = 44100;
  const len = Math.max(sr, Math.ceil(totalDurSec * sr));
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  void ctx.close().catch(() => undefined);

  let cursor = 0;
  for (const turn of turns) {
    const startSample = Math.floor(cursor * sr);
    const endSample = Math.min(len, Math.floor((cursor + turn.durationSec) * sr));
    const words = turn.text.split(/\s+/).filter(Boolean);
    const wordDur = turn.durationSec / Math.max(1, words.length);
    const cfg = turn.speaker === 'A' ? hostA : hostB;
    const baseFreq = turn.speaker === 'A' ? 140 * cfg.pitch : 210 * cfg.pitch;

    for (let i = startSample; i < endSample; i++) {
      const localT = (i - startSample) / sr;
      const wPhase = (localT % Math.max(0.08, wordDur)) / Math.max(0.08, wordDur);
      const env = Math.sin(wPhase * Math.PI) * 0.65;
      const freq = baseFreq * (1 + 0.08 * Math.sin(localT * 6));
      const tone =
        (Math.sin(2 * Math.PI * freq * localT) * 0.5 +
          Math.sin(2 * Math.PI * freq * 2 * localT) * 0.2) *
        env *
        0.16;
      const bed = Math.sin(2 * Math.PI * 65 * localT) * 0.015;
      data[i] = Math.max(-0.9, Math.min(0.9, tone + bed));
    }
    cursor += turn.durationSec;
  }
  return buf;
}

function drawPodcastFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  aspect: AspectKey,
  topicTitle: string,
  hostA: HostConfig,
  hostB: HostConfig,
  activeTurn: PodcastTurn | null,
  turnProgress: number,
  timeSec: number
) {
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#090b14');
  bg.addColorStop(1, '#111827');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const isVertical = aspect === '9:16';
  const headerH = isVertical ? 96 : 64;
  const captionH = isVertical ? 190 : 128;

  // Topic header
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, 0, w, headerH);
  ctx.fillStyle = '#818cf8';
  ctx.font = `700 ${isVertical ? 13 : 12}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('LOCAL PODCAST STUDIO • LIVE DEBATE', w / 2, isVertical ? 34 : 24);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${isVertical ? 20 : 18}px Inter, system-ui, sans-serif`;
  ctx.fillText(topicTitle.slice(0, isVertical ? 34 : 62), w / 2, isVertical ? 68 : 48);

  const panels = [
    { id: 'A' as SpeakerId, cfg: hostA, idx: 0 },
    { id: 'B' as SpeakerId, cfg: hostB, idx: 1 },
  ];

  panels.forEach(({ id, cfg, idx }) => {
    const isSpeaking = activeTurn?.speaker === id;
    const pad = 18;
    const px = isVertical ? pad : idx === 0 ? pad : w / 2 + pad / 2;
    const py = isVertical
      ? headerH + pad + idx * ((h - headerH - captionH - pad * 3) / 2 + pad)
      : headerH + pad;
    const pw = isVertical ? w - pad * 2 : (w - pad * 3) / 2;
    const ph = isVertical ? (h - headerH - captionH - pad * 3) / 2 : h - headerH - captionH - pad * 2;

    ctx.save();
    // Panel background
    ctx.fillStyle = isSpeaking ? '#151c31' : '#0d121f';
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, 20);
    ctx.fill();

    // Active glow border
    ctx.lineWidth = isSpeaking ? 4 : 1.5;
    ctx.strokeStyle = isSpeaking ? cfg.color : 'rgba(148,163,184,0.22)';
    if (isSpeaking) {
      ctx.shadowColor = cfg.color;
      ctx.shadowBlur = 22;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Avatar circle
    const cx = px + pw / 2;
    const cy = py + ph * 0.42;
    const baseR = Math.min(pw, ph) * 0.23;
    const pulse = isSpeaking ? (Math.sin(timeSec * 14) * 0.5 + 0.5) * 10 : 0;

    // Reactive ring
    if (isSpeaking) {
      ctx.strokeStyle = cfg.color + '66';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + 10 + pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = cfg.color;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR + pulse * 0.25, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#090b14';
    ctx.font = `900 ${Math.round(baseR * 0.72)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.initials.slice(0, 2).toUpperCase(), cx, cy + 2);

    // Speaker Name & Role
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${isVertical ? 20 : 18}px Inter, system-ui, sans-serif`;
    ctx.fillText(cfg.name, cx, cy + baseR + 30);
    ctx.fillStyle = 'rgba(226,232,240,0.6)';
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.fillText(cfg.role, cx, cy + baseR + 50);

    // Waveform bars inside speaker panel
    const numBars = 14;
    const barW = 6;
    const gap = 5;
    const totalBW = numBars * barW + (numBars - 1) * gap;
    const bxStart = cx - totalBW / 2;
    const byCenter = py + ph - 28;
    for (let b = 0; b < numBars; b++) {
      const amp = isSpeaking
        ? Math.max(6, Math.abs(Math.sin(timeSec * 11 + b * 0.7)) * 28)
        : 4;
      ctx.fillStyle = isSpeaking ? cfg.color : 'rgba(148,163,184,0.28)';
      ctx.beginPath();
      ctx.roundRect(bxStart + b * (barW + gap), byCenter - amp / 2, barW, amp, 3);
      ctx.fill();
    }

    ctx.restore();
  });

  // Bottom live bouncing caption bar
  const capTop = h - captionH;
  ctx.fillStyle = 'rgba(7, 9, 17, 0.92)';
  ctx.fillRect(0, capTop, w, captionH);
  ctx.fillStyle = activeTurn ? (activeTurn.speaker === 'A' ? hostA.color : hostB.color) : '#334155';
  ctx.fillRect(0, capTop, w, 3);

  if (activeTurn) {
    const speakerCfg = activeTurn.speaker === 'A' ? hostA : hostB;
    const words = activeTurn.text.split(/\s+/).filter(Boolean);
    const activeWIdx = Math.min(words.length - 1, Math.floor(turnProgress * words.length));
    const windowSize = isVertical ? 6 : 10;
    const pageStart = Math.floor(activeWIdx / windowSize) * windowSize;
    const visible = words.slice(pageStart, pageStart + windowSize);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 13px Inter, system-ui, sans-serif`;
    ctx.fillStyle = speakerCfg.color;
    ctx.fillText(speakerCfg.name.toUpperCase(), w / 2, capTop + 26);

    const fontPx = isVertical ? 26 : 24;
    ctx.font = `900 ${fontPx}px Inter, system-ui, sans-serif`;
    const spaceW = ctx.measureText(' ').width * 1.1;
    const lineWords = visible.map((word, idx) => ({
      word,
      active: pageStart + idx === activeWIdx,
    }));

    // Wrap up to 2 lines
    const rows: (typeof lineWords)[] = [];
    let cur: typeof lineWords = [];
    let curW = 0;
    for (const item of lineWords) {
      const ww = ctx.measureText(item.word).width;
      if (cur.length > 0 && curW + spaceW + ww > w * 0.88) {
        rows.push(cur);
        cur = [item];
        curW = ww;
      } else {
        curW += (cur.length > 0 ? spaceW : 0) + ww;
        cur.push(item);
      }
    }
    if (cur.length > 0) rows.push(cur);

    const lineH = fontPx * 1.32;
    const startY = capTop + captionH * 0.56 - ((rows.length - 1) * lineH) / 2;
    rows.forEach((row, rIdx) => {
      const y = startY + rIdx * lineH;
      const rw =
        row.reduce((s, it) => s + ctx.measureText(it.word).width, 0) +
        Math.max(0, row.length - 1) * spaceW;
      let x = (w - rw) / 2;
      ctx.textAlign = 'left';
      for (const item of row) {
        const ww = ctx.measureText(item.word).width;
        ctx.fillStyle = item.active ? speakerCfg.color : '#f8fafc';
        ctx.fillText(item.word, x, item.active ? y - 5 : y);
        x += ww + spaceW;
      }
    });
  }
}

export default function FakePodcastTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const playStartPerfRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const lastSpokenTurnRef = useRef<string | null>(null);

  const [topicTitle, setTopicTitle] = useState('Why WebGPU Is Changing Creative Apps');
  const [scriptText, setScriptText] = useState('');
  const [turns, setTurns] = useState<PodcastTurn[]>([]);
  const [aspect, setAspect] = useState<AspectKey>('9:16');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  const [hostA, setHostA] = useState<HostConfig>({
    name: 'Aarav',
    role: 'Host',
    color: '#818cf8',
    initials: 'AR',
    pitch: 0.92,
    rate: 1.0,
    voiceName: '',
  });
  const [hostB, setHostB] = useState<HostConfig>({
    name: 'Maya',
    role: 'Guest',
    color: '#2dd4bf',
    initials: 'MY',
    pitch: 1.12,
    rate: 1.05,
    voiceName: '',
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const dims = aspect === '9:16' ? { w: 540, h: 960 } : { w: 960, h: 540 };
  const totalDuration = useMemo(
    () => Math.max(0, turns.reduce((s, t) => s + t.durationSec, 0)),
    [turns]
  );

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    const loadVoices = () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const list = window.speechSynthesis.getVoices();
        setVoices(list);
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }
    return () => {
      cancelAnimationFrame(rafRef.current);
      exportAbortRef.current?.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
        window.speechSynthesis.cancel();
      }
      registryRef.current?.disposeAll();
    };
  }, []);

  const getTurnAtTime = useCallback(
    (t: number): { turn: PodcastTurn | null; progress: number } => {
      if (turns.length === 0) return { turn: null, progress: 0 };
      let acc = 0;
      for (const turn of turns) {
        if (t >= acc && t < acc + turn.durationSec) {
          return { turn, progress: (t - acc) / Math.max(0.1, turn.durationSec) };
        }
        acc += turn.durationSec;
      }
      return { turn: turns[turns.length - 1], progress: 1 };
    },
    [turns]
  );

  const speakTurn = useCallback(
    (turn: PodcastTurn) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const cfg = turn.speaker === 'A' ? hostA : hostB;
      const u = new SpeechSynthesisUtterance(turn.text);
      const voice = voices.find((v) => v.name === cfg.voiceName);
      if (voice) u.voice = voice;
      u.pitch = cfg.pitch;
      u.rate = cfg.rate;
      window.speechSynthesis.speak(u);
    },
    [hostA, hostB, voices]
  );

  // Render preview frame
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const { turn, progress } = getTurnAtTime(playTime);
    drawPodcastFrame(ctx, c.width, c.height, aspect, topicTitle, hostA, hostB, turn, progress, playTime);
  }, [aspect, dims.h, dims.w, getTurnAtTime, hostA, hostB, playTime, topicTitle]);

  // Playback loop
  useEffect(() => {
    if (!isPlaying) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const t = (performance.now() - playStartPerfRef.current) / 1000;
      if (t >= totalDuration) {
        setPlayTime(0);
        setIsPlaying(false);
        lastSpokenTurnRef.current = null;
        return;
      }
      setPlayTime(t);
      const { turn } = getTurnAtTime(t);
      if (turn && turn.id !== lastSpokenTurnRef.current) {
        lastSpokenTurnRef.current = turn.id;
        speakTurn(turn);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [getTurnAtTime, isPlaying, speakTurn, totalDuration]);

  const handleLoadDemo = () => {
    const sample = generateSamplePodcastScript();
    setScriptText(sample);
    const parsed = parsePodcastScript(sample);
    setTurns(parsed);
    setTopicTitle('Why WebGPU Is Changing Creative Apps');
    setPlayTime(0.6);
    setIsPlaying(false);
    toast('Demo podcast debate loaded', { description: `${parsed.length} turns ready to play or export.`, kind: 'success' });
  };

  const handleTogglePlay = () => {
    if (turns.length === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
      lastSpokenTurnRef.current = null;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } else {
      lastSpokenTurnRef.current = null;
      playStartPerfRef.current = performance.now() - (playTime >= totalDuration - 0.1 ? 0 : playTime) * 1000;
      setIsPlaying(true);
    }
  };

  const handleExportVideo = async () => {
    if (!canvasRef.current || turns.length === 0) return;
    setIsPlaying(false);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setIsExporting(true);
    setExportProgress(0);

    const ac = new AbortController();
    exportAbortRef.current = ac;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d')!;

    const audioBuf = generateDebateAudioTrack(turns, totalDuration, hostA, hostB);
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const muxCtx = registryRef.current!.trackAudioContext(new Ctx());
    const dest = muxCtx.createMediaStreamDestination();
    const src = muxCtx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(dest);

    try {
      await muxCtx.resume();
      src.start(0);
      const res = await captureCanvasStreamToVideo(canvas, totalDuration * 1000, {
        fps: 30,
        audioStream: dest.stream,
        signal: ac.signal,
        onFrame: (elapsedMs) => {
          const t = Math.min(totalDuration, elapsedMs / 1000);
          const { turn, progress } = getTurnAtTime(t);
          drawPodcastFrame(ctx, canvas.width, canvas.height, aspect, topicTitle, hostA, hostB, turn, progress, t);
        },
        onProgress: (p) => setExportProgress(p),
      });
      downloadBlob(res.blob, `fake-podcast-${aspect.replace(':', 'x')}.${res.extension}`);
      toast('Podcast video exported!', {
        description: `${res.extension.toUpperCase()} (${(res.blob.size / (1024 * 1024)).toFixed(2)} MB) with synced cadence audio.`,
        kind: 'success',
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast('Export failed', { description: err instanceof Error ? err.message : 'Error', kind: 'error' });
      }
    } finally {
      try {
        src.stop();
      } catch {
        /* ignore */
      }
      void muxCtx.close().catch(() => undefined);
      setIsExporting(false);
    }
  };

  const exportTxt = () => {
    const out = turns
      .map((t) => `${t.speaker === 'A' ? hostA.name : hostB.name}: ${t.text}`)
      .join('\n\n');
    downloadText(out, 'podcast-script.txt');
  };

  const exportSrt = () => {
    let cursor = 0;
    const out = turns
      .map((t, i) => {
        const start = cursor;
        cursor += t.durationSec;
        return `${i + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(cursor)}\n${t.speaker === 'A' ? hostA.name : hostB.name}: ${t.text}\n`;
      })
      .join('\n');
    downloadText(out, 'podcast-script.srt');
  };

  return (
    <ToolShell
      title="Fake Podcast / 2-Person Debate Maker"
      description="Turn any topic, Reddit post, or dialogue script into an animated split-screen podcast video with reactive waveforms and bouncing word-by-word captions."
      badge="Creator #05"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Script"
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <SectionCard
            title="Script / Reddit Topic"
            subtitle="Paste Host/Guest lines, SRT scripts, or generate a 2-person debate from any topic"
            actions={
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const generated = topicToDebateScript(topicTitle);
                    setScriptText(generated);
                    setTurns(parsePodcastScript(generated));
                    setPlayTime(0.4);
                    toast('Debate script generated from topic', { kind: 'success' });
                  }}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                >
                  Topic → Debate
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={!scriptText.trim()}
                  onClick={() => {
                    const parsed = parsePodcastScript(scriptText);
                    setTurns(parsed);
                    setPlayTime(0.2);
                    toast(`Parsed ${parsed.length} speaker turns`, { kind: 'success' });
                  }}
                >
                  Parse Script
                </ActionButton>
              </div>
            }
          >
            <input
              type="text"
              value={topicTitle}
              onChange={(e) => setTopicTitle(e.target.value)}
              placeholder="Episode / debate headline…"
              className="mb-2.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-medium text-[var(--text-primary)]"
            />
            <textarea
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              rows={4}
              placeholder="Host: Paste dialogue here...\nGuest: Or enter a topic above and click Topic → Debate."
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]"
            />
          </SectionCard>

          <SectionCard title="Hosts & Voices" subtitle="Customize names, colors, avatar initials, pitch & speech rate">
            <div className="grid gap-4 sm:grid-cols-2">
              {([
                { label: 'Host A', cfg: hostA, setCfg: setHostA },
                { label: 'Host B', cfg: hostB, setCfg: setHostB },
              ] as const).map(({ label, cfg, setCfg }) => (
                <div key={label} className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">{label}</span>
                    <input
                      type="color"
                      value={cfg.color}
                      onChange={(e) => setCfg((prev) => ({ ...prev, color: e.target.value }))}
                      className="h-5 w-7 cursor-pointer bg-transparent"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={cfg.name}
                      onChange={(e) => setCfg((prev) => ({ ...prev, name: e.target.value }))}
                      className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                      placeholder="Name"
                    />
                    <input
                      type="text"
                      value={cfg.initials}
                      maxLength={2}
                      onChange={(e) => setCfg((prev) => ({ ...prev, initials: e.target.value }))}
                      className="w-12 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-center text-xs uppercase"
                      placeholder="AB"
                    />
                  </div>
                  {voices.length > 0 && (
                    <select
                      value={cfg.voiceName}
                      onChange={(e) => setCfg((prev) => ({ ...prev, voiceName: e.target.value }))}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                    >
                      <option value="">Default System Voice</option>
                      {voices.map((v) => (
                        <option key={`${label}-${v.name}`} value={v.name}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  )}
                  <SliderField
                    label="Pitch"
                    value={cfg.pitch}
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    unit="×"
                    onChange={(v) => setCfg((prev) => ({ ...prev, pitch: v }))}
                  />
                  <SliderField
                    label="Rate"
                    value={cfg.rate}
                    min={0.7}
                    max={1.5}
                    step={0.05}
                    unit="×"
                    onChange={(v) => setCfg((prev) => ({ ...prev, rate: v }))}
                  />
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title={`Debate Turns (${turns.length})`}
            subtitle={`Total runtime: ${totalDuration.toFixed(1)}s`}
            actions={
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={() =>
                  setTurns((prev) => [
                    ...prev,
                    {
                      id: `add-${Date.now()}`,
                      speaker: prev.length % 2 === 0 ? 'A' : 'B',
                      text: 'Add your next punchy point here.',
                      durationSec: 2.8,
                    },
                  ])
                }
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Add Turn
              </ActionButton>
            }
          >
            <div className="max-h-[240px] space-y-2 overflow-auto pr-1 studio-scrollbar">
              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setTurns((prev) =>
                        prev.map((p) => (p.id === turn.id ? { ...p, speaker: p.speaker === 'A' ? 'B' : 'A' } : p))
                      )
                    }
                    className="rounded px-2 py-0.5 font-semibold text-slate-950 cursor-pointer"
                    style={{ backgroundColor: turn.speaker === 'A' ? hostA.color : hostB.color }}
                  >
                    {turn.speaker === 'A' ? hostA.name : hostB.name}
                  </button>
                  <input
                    type="text"
                    value={turn.text}
                    onChange={(e) =>
                      setTurns((prev) =>
                        prev.map((p) =>
                          p.id === turn.id
                            ? { ...p, text: e.target.value, durationSec: estimateTurnDuration(e.target.value) }
                            : p
                        )
                      )
                    }
                    className="min-w-[160px] flex-1 bg-transparent px-1 py-0.5 text-[var(--text-primary)] focus:outline-none"
                  />
                  <input
                    type="number"
                    step={0.2}
                    min={1}
                    value={turn.durationSec}
                    onChange={(e) =>
                      setTurns((prev) =>
                        prev.map((p) => (p.id === turn.id ? { ...p, durationSec: Math.max(0.8, Number(e.target.value)) } : p))
                      )
                    }
                    className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-right tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setTurns((prev) => prev.filter((p) => p.id !== turn.id))}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    aria-label="Remove turn"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <SectionCard
            title="Live Split-Screen Preview"
            subtitle={`${dims.w}×${dims.h} • ${playTime.toFixed(1)}s / ${totalDuration.toFixed(1)}s`}
            actions={
              <div className="flex items-center gap-1.5">
                {(['9:16', '16:9'] as AspectKey[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAspect(a)}
                    className={`rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${
                      aspect === a
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-black/50 p-2">
              <canvas
                ref={canvasRef}
                width={dims.w}
                height={dims.h}
                className="max-h-[460px] max-w-full rounded-lg shadow-lg"
              />
            </div>

            <div className="mt-3 flex gap-2">
              <ActionButton
                variant="secondary"
                className="flex-1"
                disabled={turns.length === 0}
                onClick={handleTogglePlay}
                icon={isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              >
                {isPlaying ? 'Stop Preview' : 'Play Debate'}
              </ActionButton>
            </div>

            {isExporting && (
              <div className="mt-3 space-y-2">
                <ProgressBar value={exportProgress} label="Rendering podcast video…" />
                <ActionButton
                  variant="danger"
                  size="sm"
                  onClick={() => exportAbortRef.current?.abort()}
                  icon={<Square className="h-3.5 w-3.5" />}
                >
                  Cancel
                </ActionButton>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton
                className="flex-1"
                disabled={turns.length === 0 || isExporting}
                loading={isExporting}
                onClick={() => void handleExportVideo()}
                icon={<Download className="h-4 w-4" />}
              >
                Export Video
              </ActionButton>
              <ActionButton variant="secondary" disabled={turns.length === 0} onClick={exportTxt} icon={<FileText className="h-3.5 w-3.5" />}>
                TXT
              </ActionButton>
              <ActionButton variant="secondary" disabled={turns.length === 0} onClick={exportSrt} icon={<FileText className="h-3.5 w-3.5" />}>
                SRT
              </ActionButton>
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Live preview speaks via Web Speech API. Video export muxes a synced stereo cadence + room-bed audio track because browsers block capturing Web Speech output directly.
            </p>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
