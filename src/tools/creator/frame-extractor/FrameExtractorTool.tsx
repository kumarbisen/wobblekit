import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckSquare,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Film,
  Link2,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ActionButton,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
  DisposableRegistry,
  buildPdfFromImages,
  canvasToBlob,
  computeDHash,
  createZip,
  downloadBlob,
  downloadText,
  formatBytes,
  hammingDistance,
} from '../../../core';
import {
  buildYouTubeKeyFrameCandidates,
  fetchYouTubeOEmbed,
  getYouTubeEmbedUrl,
  getYouTubeWatchUrl,
  isHttpUrl,
  isYouTubePlaceholderFrame,
  loadCorsImage,
  parseYouTubeVideoId,
  type YouTubeKeyFrameCandidate,
  type YouTubeOEmbedMeta,
} from './youtube';

interface RawFrame {
  id: number;
  timestamp: number;
  label?: string;
  sourceUrl?: string;
  dhash: string;
  width: number;
  height: number;
  blob: Blob;
  url: string;
  thumbDataUrl: string;
}

interface KeptFrame extends RawFrame {
  distFromPrev: number | null;
}

const EXAMPLE_YT_URL = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

function formatTimestamp(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function drawDemoSlideCanvas(slideIdx: number, variant = 0): HTMLCanvasElement {
  const w = 960;
  const h = 540;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const slides: {
    bg: [string, string];
    accent: string;
    eyebrow: string;
    title: string;
    bullets: string[];
    chart?: number[];
  }[] = [
    {
      bg: ['#09090b', '#18181b'],
      accent: '#fafafa',
      eyebrow: 'SLIDE 01 • LOCAL AI ARCHITECTURE',
      title: 'Zero-Backend Browser Intelligence',
      bullets: [
        'Run quantized ONNX models directly in WebGPU RAM',
        'Zero server GPU bills, zero upload latency',
        'OPFS + IndexedDB caching for instant repeat launches',
      ],
    },
    {
      bg: ['#18181b', '#27272a'],
      accent: '#e4e4e7',
      eyebrow: 'SLIDE 02 • PERCEPTUAL HASHING',
      title: 'Deduplicating Video with 64-Bit dHash',
      bullets: [
        'Resize each sampled frame down to 9×8 grayscale',
        'Compare adjacent pixels horizontally for 64 gradient bits',
        'Hamming distance filters near-identical slide holds',
      ],
      chart: [22, 48, 80, 35, 92, 60, 75],
    },
    {
      bg: ['#0a0a0a', '#262626'],
      accent: '#fafafa',
      eyebrow: 'SLIDE 03 • HARDWARE BACKENDS',
      title: 'WebGPU → WebGL → WASM Fallback',
      bullets: [
        'Auto-probe GPU adapter limits before model load',
        'Graceful FP16 → Q8 degradation on 8 GB laptops',
        'Deterministic offline algorithms always available',
      ],
      chart: [95, 70, 52, 30, 88, 64],
    },
    {
      bg: ['#171717', '#262626'],
      accent: '#f5f5f5',
      eyebrow: 'SLIDE 04 • PRIVACY GUARANTEES',
      title: 'What Never Leaves Your Device',
      bullets: [
        'Raw lecture videos, webcam streams, and screen captures',
        'Client PDFs, invoices, Aadhaar/PAN identity documents',
        'Voice recordings, transcripts, and embeddings',
      ],
    },
    {
      bg: ['#09090b', '#1f1f23'],
      accent: '#fafafa',
      eyebrow: 'SLIDE 05 • EXPORT PIPELINES',
      title: 'One-Click PNG, ZIP & Multi-Page PDF',
      bullets: [
        'Package unique slides with JSZip DEFLATE compression',
        'Compile clean A4/Letter study decks with pdf-lib',
        'Download structured timestamp metadata as CSV / JSON',
      ],
      chart: [40, 55, 68, 79, 90, 96],
    },
    {
      bg: ['#111113', '#27272a'],
      accent: '#fafafa',
      eyebrow: 'SLIDE 06 • KEY TAKEAWAYS',
      title: 'Summary & Next Steps',
      bullets: [
        'Lower sensitivity threshold to catch subtle code edits',
        'Raise threshold to capture only major topic transitions',
        'Press Export PDF to turn any 2-hour talk into crisp notes',
      ],
    },
  ];

  const s = slides[slideIdx % slides.length];
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, s.bg[0]);
  grad.addColorStop(1, s.bg[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Minimal geometric accent ring
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w * 0.85, h * 0.2, 150, 0, Math.PI * 2);
  ctx.stroke();

  // Top bar
  ctx.fillStyle = s.accent;
  ctx.fillRect(56, 56, 64, 4);
  ctx.font = '600 14px Inter, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillText(s.eyebrow, 56, 92);

  // Title
  ctx.fillStyle = '#fafafa';
  ctx.font = '700 40px Inter, system-ui, sans-serif';
  ctx.fillText(s.title, 56, 152);

  // Bullets
  ctx.font = '22px Inter, system-ui, sans-serif';
  const maxWidth = s.chart ? 520 : 820;
  s.bullets.forEach((b, i) => {
    const y = 230 + i * 74;
    ctx.fillStyle = s.accent;
    ctx.beginPath();
    ctx.arc(68, y - 8, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e5e5e5';
    const words = b.split(' ');
    let line = '';
    let ly = y;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth) {
        ctx.fillText(line, 92, ly);
        line = word;
        ly += 30;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, 92, ly);
  });

  if (s.chart) {
    const cx = 640;
    const cy = 220;
    const cw = 260;
    const ch = 220;
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(cx, cy, cw, ch);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.strokeRect(cx, cy, cw, ch);
    const barW = Math.floor((cw - 40) / s.chart.length) - 6;
    s.chart.forEach((val, idx) => {
      const bh = (val / 100) * (ch - 50);
      ctx.fillStyle = idx === s.chart!.length - 1 ? '#fafafa' : 'rgba(255,255,255,0.38)';
      ctx.fillRect(cx + 22 + idx * (barW + 6), cy + ch - 22 - bh, barW, bh);
    });
  }

  // Slight duplicate variation (subtle pointer shift) so dHash filters near-duplicates
  if (variant > 0) {
    const px = 220 + variant * 65;
    const py = 240 + (variant % 2) * 35;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillText('wobblekit • Demo Lecture Deck', 56, h - 32);
  ctx.textAlign = 'right';
  ctx.fillText(`${slideIdx + 1} / ${slides.length}`, w - 56, h - 32);
  ctx.textAlign = 'left';

  return c;
}

export default function FrameExtractorTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureIntervalRef = useRef<number | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);

  const [sourceName, setSourceName] = useState<string>('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoIsRemote, setVideoIsRemote] = useState<boolean>(false);
  const [videoDuration, setVideoDuration] = useState<number>(0);

  // Link input & YouTube state
  const [linkInput, setLinkInput] = useState<string>('');
  const [youtubeId, setYoutubeId] = useState<string | null>(null);
  const [youtubeMeta, setYoutubeMeta] = useState<YouTubeOEmbedMeta | null>(null);
  const [fallbackCandidates, setFallbackCandidates] = useState<YouTubeKeyFrameCandidate[]>([]);
  const [showEmbedPlayer, setShowEmbedPlayer] = useState<boolean>(true);

  const [rawFrames, setRawFrames] = useState<RawFrame[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [inspectFrameId, setInspectFrameId] = useState<number | null>(null);

  // Settings
  const [sampleIntervalSec, setSampleIntervalSec] = useState<number>(1.0);
  const [dedupeThreshold, setDedupeThreshold] = useState<number>(8);
  const [maxFrames, setMaxFrames] = useState<number>(60);
  const [pdfPageSize, setPdfPageSize] = useState<'A4' | 'Letter' | 'fit'>('fit');

  // Status
  const [isExtracting, setIsExtracting] = useState(false);
  const [isCapturingTab, setIsCapturingTab] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      extractAbortRef.current?.abort();
      if (captureIntervalRef.current) window.clearInterval(captureIntervalRef.current);
      captureStreamRef.current?.getTracks().forEach((t) => t.stop());
      registryRef.current?.disposeAll();
    };
  }, []);

  const clearRawFrames = useCallback(() => {
    setRawFrames((prev) => {
      prev.forEach((f) => registryRef.current?.revokeObjectURL(f.url));
      return [];
    });
    setSelectedIds(new Set());
    setInspectFrameId(null);
    setFallbackCandidates([]);
  }, []);

  const clearVideoSource = useCallback(() => {
    if (videoUrl && !videoIsRemote) {
      registryRef.current?.revokeObjectURL(videoUrl);
    }
    setVideoUrl(null);
    setVideoIsRemote(false);
    setVideoDuration(0);
  }, [videoIsRemote, videoUrl]);

  // Re-filter unique frames instantaneously whenever dedupeThreshold changes
  const keptFrames = useMemo<KeptFrame[]>(() => {
    if (rawFrames.length === 0) return [];
    const out: KeptFrame[] = [];
    for (const frame of rawFrames) {
      if (out.length === 0) {
        out.push({ ...frame, distFromPrev: null });
        continue;
      }
      const dist = hammingDistance(frame.dhash, out[out.length - 1].dhash);
      if (dist >= dedupeThreshold) {
        out.push({ ...frame, distFromPrev: dist });
      }
    }
    return out;
  }, [rawFrames, dedupeThreshold]);

  useEffect(() => {
    setSelectedIds((prev) => {
      const keptSet = new Set(keptFrames.map((f) => f.id));
      const next = new Set<number>();
      for (const id of prev) {
        if (keptSet.has(id)) next.add(id);
      }
      if (next.size === 0 && keptFrames.length > 0 && prev.size === 0) {
        keptFrames.forEach((f) => next.add(f.id));
      }
      return next;
    });
  }, [keptFrames]);

  const handleLoadDemo = useCallback(async () => {
    extractAbortRef.current?.abort();
    clearRawFrames();
    clearVideoSource();
    setYoutubeId(null);
    setYoutubeMeta(null);
    setIsExtracting(true);
    setProgress(0);
    setProgressLabel('Generating demo lecture slides & near-duplicates…');
    setSourceName('demo-lecture-deck.canvas');
    setVideoDuration(28);

    try {
      const collected: RawFrame[] = [];
      let idCounter = 1;
      let t = 0;
      const totalSlides = 6;
      const variantsPerSlide = 3;
      const totalSteps = totalSlides * variantsPerSlide;

      for (let s = 0; s < totalSlides; s++) {
        for (let v = 0; v < variantsPerSlide; v++) {
          const canvas = drawDemoSlideCanvas(s, v);
          const ctx = canvas.getContext('2d')!;
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const dhash = computeDHash(imgData);
          const blob = await canvasToBlob(canvas, 'image/png', 0.95);
          const url = registryRef.current!.createObjectURL(blob);

          const thumb = document.createElement('canvas');
          thumb.width = 240;
          thumb.height = 135;
          thumb.getContext('2d')!.drawImage(canvas, 0, 0, 240, 135);
          const thumbDataUrl = thumb.toDataURL('image/jpeg', 0.72);

          collected.push({
            id: idCounter++,
            timestamp: t,
            dhash,
            width: canvas.width,
            height: canvas.height,
            blob,
            url,
            thumbDataUrl,
          });
          t += v === 2 ? 2.0 : 1.5;
          setProgress(Math.round(((s * variantsPerSlide + v + 1) / totalSteps) * 100));
        }
      }

      setRawFrames(collected);
      const uniqueIds = new Set<number>();
      let lastHash = '';
      for (const f of collected) {
        if (!lastHash || hammingDistance(f.dhash, lastHash) >= dedupeThreshold) {
          uniqueIds.add(f.id);
          lastHash = f.dhash;
        }
      }
      setSelectedIds(uniqueIds);
      toast('Demo lecture loaded', {
        description: `Sampled ${collected.length} frames with near-duplicates — dHash kept ${uniqueIds.size} unique slides.`,
        kind: 'success',
      });
    } catch (err) {
      toast('Demo generation failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
        kind: 'error',
      });
    } finally {
      setIsExtracting(false);
      setProgress(100);
      setProgressLabel('');
    }
  }, [clearRawFrames, clearVideoSource, dedupeThreshold, toast]);

  const handleVideoFiles = useCallback(
    (files: File[]) => {
      const file = files[0];
      if (!file) return;
      if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name)) {
        toast('Unsupported file', { description: 'Please drop an MP4, WebM, or MOV video file.', kind: 'warning' });
        return;
      }
      extractAbortRef.current?.abort();
      clearRawFrames();
      clearVideoSource();
      setYoutubeId(null);
      setYoutubeMeta(null);
      const url = registryRef.current!.createObjectURL(file);
      setVideoUrl(url);
      setVideoIsRemote(false);
      setSourceName(file.name);
      setVideoDuration(0);
      toast('Video loaded', { description: 'Click "Extract Unique Frames" to scan for slides.', kind: 'info' });
    },
    [clearRawFrames, clearVideoSource, toast]
  );

  const handleGenerateFromYouTube = useCallback(
    async (vidId: string) => {
      extractAbortRef.current?.abort();
      const ac = new AbortController();
      extractAbortRef.current = ac;

      clearRawFrames();
      clearVideoSource();
      setYoutubeId(vidId);
      setYoutubeMeta(null);
      setShowEmbedPlayer(true);
      setSourceName(`YouTube (${vidId})`);
      setIsExtracting(true);
      setProgress(5);
      setProgressLabel('Fetching YouTube metadata & key frames…');

      const candidates = buildYouTubeKeyFrameCandidates(vidId);
      const collected: RawFrame[] = [];
      let corsBlockedAny = false;
      let idCounter = 1;

      // Kick off oEmbed metadata fetch in parallel (optional, never throws)
      const metaPromise = fetchYouTubeOEmbed(vidId, ac.signal);

      try {
        for (let i = 0; i < candidates.length; i++) {
          if (ac.signal.aborted) break;
          const cand = candidates[i];
          setProgressLabel(`Checking ${cand.label} (${i + 1}/${candidates.length})…`);
          setProgress(Math.round(((i + 1) / candidates.length) * 95));

          const img = await loadCorsImage(cand.url, ac.signal);
          if (!img) {
            corsBlockedAny = true;
            continue;
          }

          const nw = img.naturalWidth;
          const nh = img.naturalHeight;
          // Skip YouTube's gray 120x90 placeholder thumbnail
          if (nw === 0 || nh === 0 || isYouTubePlaceholderFrame(nw, nh)) {
            continue;
          }

          const c = document.createElement('canvas');
          c.width = nw;
          c.height = nh;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) continue;

          try {
            ctx.drawImage(img, 0, 0, nw, nh);
            const imgData = ctx.getImageData(0, 0, nw, nh);
            const dhash = computeDHash(imgData);
            const blob = await canvasToBlob(c, 'image/png', 0.94);
            const url = registryRef.current!.createObjectURL(blob);

            const thumb = document.createElement('canvas');
            thumb.width = 240;
            thumb.height = Math.max(1, Math.round((nh / nw) * 240));
            thumb.getContext('2d')!.drawImage(c, 0, 0, thumb.width, thumb.height);
            const thumbDataUrl = thumb.toDataURL('image/jpeg', 0.78);

            collected.push({
              id: idCounter++,
              timestamp: cand.approxTimestampSec,
              label: cand.label,
              sourceUrl: cand.url,
              dhash,
              width: nw,
              height: nh,
              blob,
              url,
              thumbDataUrl,
            });
          } catch {
            // Tainted canvas / CORS pixel readback blocked
            corsBlockedAny = true;
          }
        }

        const meta = await metaPromise;
        if (!ac.signal.aborted && meta) {
          setYoutubeMeta(meta);
          setSourceName(meta.title);
        }

        if (ac.signal.aborted) return;

        if (collected.length > 0) {
          setRawFrames(collected);
          const uniqueIds = new Set<number>();
          let lastHash = '';
          for (const f of collected) {
            if (!lastHash || hammingDistance(f.dhash, lastHash) >= dedupeThreshold) {
              uniqueIds.add(f.id);
              lastHash = f.dhash;
            }
          }
          setSelectedIds(uniqueIds);
          setFallbackCandidates([]);
          toast('YouTube key frames ready', {
            description: `Loaded ${collected.length} official frames — dHash kept ${uniqueIds.size} unique. Use Tab Capture below for unlimited HD timestamps.`,
            kind: 'success',
          });
        } else {
          // Graceful direct <img> preview fallback when CORS/offline prevents canvas readback
          const directPreview = candidates.filter((c) => c.tier !== 'mq');
          setFallbackCandidates(directPreview);
          toast(
            corsBlockedAny ? 'Canvas readback blocked (CORS / offline)' : 'No key frames found',
            {
              description:
                'Showing direct preview cards below. Use the embedded player + Tab Capture to extract full-res frames locally.',
              kind: 'warning',
            }
          );
        }
      } finally {
        if (!ac.signal.aborted) {
          setIsExtracting(false);
          setProgress(100);
          setProgressLabel('');
        }
      }
    },
    [clearRawFrames, clearVideoSource, dedupeThreshold, toast]
  );

  const handleSubmitLink = useCallback(
    (overrideUrl?: string) => {
      const value = (overrideUrl ?? linkInput).trim();
      if (!value) {
        toast('Enter a video link', {
          description: 'Paste a YouTube link (watch, shorts, youtu.be, embed, live) or a direct MP4/WebM URL.',
          kind: 'warning',
        });
        return;
      }
      if (overrideUrl !== undefined) {
        setLinkInput(overrideUrl);
      }

      const vidId = parseYouTubeVideoId(value);
      if (vidId) {
        void handleGenerateFromYouTube(vidId);
        return;
      }

      if (isHttpUrl(value)) {
        extractAbortRef.current?.abort();
        clearRawFrames();
        clearVideoSource();
        setYoutubeId(null);
        setYoutubeMeta(null);
        setVideoUrl(value);
        setVideoIsRemote(true);
        try {
          const parsed = new URL(value);
          const filePart = parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname;
          setSourceName(filePart);
        } catch {
          setSourceName(value);
        }
        toast('Direct video URL loaded', {
          description: 'Click "Extract Unique Frames" below. The host must allow CORS for pixel extraction.',
          kind: 'info',
        });
        return;
      }

      toast('Unrecognized link', {
        description: 'Please paste a valid YouTube URL, 11-character video ID, or https:// direct video URL.',
        kind: 'warning',
      });
    },
    [clearRawFrames, clearVideoSource, handleGenerateFromYouTube, linkInput, toast]
  );

  const extractFromVideo = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;

    extractAbortRef.current?.abort();
    const ac = new AbortController();
    extractAbortRef.current = ac;

    clearRawFrames();
    setIsExtracting(true);
    setProgress(0);
    setProgressLabel('Scanning video frames…');

    try {
      if (video.readyState < 1) {
        await new Promise<void>((resolve, reject) => {
          const onMeta = () => {
            video.removeEventListener('error', onErr);
            resolve();
          };
          const onErr = () => {
            video.removeEventListener('loadedmetadata', onMeta);
            reject(
              new Error(
                videoIsRemote
                  ? 'Could not load remote video. The server may block CORS or the link is unreachable.'
                  : 'Could not decode video metadata.'
              )
            );
          };
          video.addEventListener('loadedmetadata', onMeta, { once: true });
          video.addEventListener('error', onErr, { once: true });
        });
      }

      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('Video duration is invalid or stream-only.');
      }
      setVideoDuration(duration);

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 360;
      const scale = Math.min(1, 1280 / Math.max(vw, vh));
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));

      const workCanvas = document.createElement('canvas');
      workCanvas.width = cw;
      workCanvas.height = ch;
      const workCtx = workCanvas.getContext('2d', { willReadFrequently: true })!;

      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = 240;
      thumbCanvas.height = Math.max(1, Math.round((ch / cw) * 240));
      const thumbCtx = thumbCanvas.getContext('2d')!;

      const timestamps: number[] = [];
      for (let t = 0; t < duration && timestamps.length < maxFrames; t += Math.max(0.2, sampleIntervalSec)) {
        timestamps.push(t);
      }

      const collected: RawFrame[] = [];
      for (let i = 0; i < timestamps.length; i++) {
        if (ac.signal.aborted) break;
        const ts = timestamps[i];
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => resolve(), 1500);
          video.addEventListener(
            'seeked',
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
          video.currentTime = Math.min(duration - 0.01, ts);
        });

        let imgData: ImageData;
        try {
          workCtx.drawImage(video, 0, 0, cw, ch);
          imgData = workCtx.getImageData(0, 0, cw, ch);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'SecurityError') {
            throw new Error('Remote video host blocked CORS canvas readback. Download the file locally or use Capture Tab.');
          }
          throw err;
        }

        const dhash = computeDHash(imgData);
        const blob = await canvasToBlob(workCanvas, 'image/png', 0.92);
        const url = registryRef.current!.createObjectURL(blob);

        thumbCtx.drawImage(workCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
        const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

        collected.push({
          id: i + 1,
          timestamp: ts,
          dhash,
          width: cw,
          height: ch,
          blob,
          url,
          thumbDataUrl,
        });

        setProgress(Math.round(((i + 1) / timestamps.length) * 100));
        setProgressLabel(`Scanned ${i + 1} / ${timestamps.length} frames (${formatTimestamp(ts)})`);
      }

      if (!ac.signal.aborted) {
        setRawFrames(collected);
        const uniqueIds = new Set<number>();
        let lastHash = '';
        for (const f of collected) {
          if (!lastHash || hammingDistance(f.dhash, lastHash) >= dedupeThreshold) {
            uniqueIds.add(f.id);
            lastHash = f.dhash;
          }
        }
        setSelectedIds(uniqueIds);
        toast('Extraction complete', {
          description: `${collected.length} sampled → ${uniqueIds.size} unique frames kept.`,
          kind: 'success',
        });
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        toast('Extraction failed', {
          description: err instanceof Error ? err.message : 'Unable to extract video frames.',
          kind: 'error',
        });
      }
    } finally {
      setIsExtracting(false);
      setProgressLabel('');
    }
  }, [clearRawFrames, dedupeThreshold, maxFrames, sampleIntervalSec, toast, videoIsRemote, videoUrl]);

  const stopTabCapture = useCallback(() => {
    if (captureIntervalRef.current) {
      window.clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
    if (captureStreamRef.current) {
      captureStreamRef.current.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
    }
    setIsCapturingTab(false);
  }, []);

  const startTabCapture = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast('Screen capture unsupported', {
        description: 'This browser does not expose getDisplayMedia. Drop a video file or load demo.',
        kind: 'warning',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });
      clearRawFrames();
      captureStreamRef.current = stream;
      setSourceName(youtubeMeta ? `Tab Capture • ${youtubeMeta.title}` : 'Live Tab / Screen Capture');
      setIsCapturingTab(true);

      const capVideo = document.createElement('video');
      capVideo.srcObject = stream;
      capVideo.muted = true;
      await capVideo.play();

      const startedAt = performance.now();
      let idCounter = 1;

      const sampleFrame = async () => {
        if (!captureStreamRef.current || capVideo.videoWidth === 0) return;
        const scale = Math.min(1, 1280 / Math.max(capVideo.videoWidth, capVideo.videoHeight));
        const cw = Math.max(1, Math.round(capVideo.videoWidth * scale));
        const ch = Math.max(1, Math.round(capVideo.videoHeight * scale));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(capVideo, 0, 0, cw, ch);
        const imgData = ctx.getImageData(0, 0, cw, ch);
        const dhash = computeDHash(imgData);
        const blob = await canvasToBlob(c, 'image/png', 0.9);
        const url = registryRef.current!.createObjectURL(blob);

        const thumb = document.createElement('canvas');
        thumb.width = 240;
        thumb.height = Math.max(1, Math.round((ch / cw) * 240));
        thumb.getContext('2d')!.drawImage(c, 0, 0, thumb.width, thumb.height);

        const ts = (performance.now() - startedAt) / 1000;
        setRawFrames((prev) => {
          if (prev.length >= maxFrames) {
            stopTabCapture();
            return prev;
          }
          const nextFrame: RawFrame = {
            id: idCounter++,
            timestamp: ts,
            dhash,
            width: cw,
            height: ch,
            blob,
            url,
            thumbDataUrl: thumb.toDataURL('image/jpeg', 0.72),
          };
          setSelectedIds((sel) => new Set([...sel, nextFrame.id]));
          return [...prev, nextFrame];
        });
      };

      void sampleFrame();
      captureIntervalRef.current = window.setInterval(
        () => void sampleFrame(),
        Math.max(400, sampleIntervalSec * 1000)
      );

      stream.getVideoTracks()[0]?.addEventListener('ended', stopTabCapture, { once: true });
      toast('Live capture started', {
        description: 'Play the embedded or open tab — unique frames are captured automatically.',
        kind: 'success',
      });
    } catch {
      stopTabCapture();
    }
  }, [clearRawFrames, maxFrames, sampleIntervalSec, stopTabCapture, toast, youtubeMeta]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedFrames = useMemo(
    () => keptFrames.filter((f) => selectedIds.has(f.id)),
    [keptFrames, selectedIds]
  );

  const exportZip = async () => {
    if (selectedFrames.length === 0) return;
    setIsExporting(true);
    try {
      const files = selectedFrames.map((f, idx) => ({
        name: `frame-${String(idx + 1).padStart(3, '0')}-${f.label ? f.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') : formatTimestamp(f.timestamp).replace(':', 'm') + 's'}.png`,
        content: f.blob,
      }));
      const zip = await createZip(files);
      downloadBlob(zip, `unique-frames-${selectedFrames.length}.zip`);
      toast('ZIP downloaded', { description: `${selectedFrames.length} PNG frames (${formatBytes(zip.size)}).`, kind: 'success' });
    } finally {
      setIsExporting(false);
    }
  };

  const exportPdf = async () => {
    if (selectedFrames.length === 0) return;
    setIsExporting(true);
    try {
      const pdfBlob = await buildPdfFromImages(
        selectedFrames.map((f) => f.blob),
        { pageSize: pdfPageSize, margin: pdfPageSize === 'fit' ? 0 : 20, title: sourceName || 'Unique Frames' }
      );
      downloadBlob(pdfBlob, `unique-frames-${selectedFrames.length}.pdf`);
      toast('PDF exported', { description: `${selectedFrames.length} pages (${formatBytes(pdfBlob.size)}).`, kind: 'success' });
    } finally {
      setIsExporting(false);
    }
  };

  const exportMetadataCsv = () => {
    const header = 'index,label,timestamp_sec,timestamp_fmt,dhash_hex,hamming_from_prev,width,height';
    const rows = selectedFrames.map((f, i) => {
      const safeLabel = (f.label ?? '').replace(/"/g, '""');
      return `${i + 1},"${safeLabel}",${f.timestamp.toFixed(2)},${formatTimestamp(f.timestamp)},${f.dhash},${f.distFromPrev ?? 0},${f.width},${f.height}`;
    });
    downloadText([header, ...rows].join('\n'), 'frames-metadata.csv', 'text/csv;charset=utf-8');
  };

  const inspected = useMemo(
    () => keptFrames.find((f) => f.id === inspectFrameId) ?? rawFrames.find((f) => f.id === inspectFrameId) ?? null,
    [inspectFrameId, keptFrames, rawFrames]
  );

  const dupesRemoved = Math.max(0, rawFrames.length - keptFrames.length);

  return (
    <ToolShell
      title="Unique Frame Extractor"
      description="Generate unique key frames and slides from a YouTube link, direct MP4/WebM URL, local video file, or live browser tab using 64-bit dHash deduplication."
      badge="Creator #01"
      worksOfflineInstant
      onLoadSample={() => void handleLoadDemo()}
      sampleLabel="Load Demo Lecture"
      actions={
        <div className="flex items-center gap-2">
          {isCapturingTab ? (
            <ActionButton variant="danger" size="sm" onClick={stopTabCapture} icon={<Square className="h-3.5 w-3.5" />}>
              Stop Capture
            </ActionButton>
          ) : (
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => void startTabCapture()}
              icon={<Camera className="h-3.5 w-3.5" />}
            >
              Capture Tab
            </ActionButton>
          )}
        </div>
      }
    >
      {/* Prominent Video Link / YouTube Input Panel */}
      <SectionCard
        title="Generate from Video Link"
        subtitle="Paste a YouTube URL (watch, shorts, youtu.be, embed, live), 11-char video ID, or a CORS-enabled direct MP4/WebM URL"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmitLink();
          }}
          className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
        >
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={linkInput}
              onChange={(e) => setLinkInput(e.target.value)}
              placeholder="Paste a YouTube link or direct MP4/WebM URL…"
              aria-label="YouTube or direct video link"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 pl-9 pr-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            {linkInput && (
              <button
                type="button"
                onClick={() => setLinkInput('')}
                aria-label="Clear link"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <ActionButton
            type="submit"
            loading={isExtracting && Boolean(youtubeId)}
            icon={<Play className="h-4 w-4" />}
          >
            Generate Frames
          </ActionButton>
        </form>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-2">
            <span>Try an example:</span>
            <button
              type="button"
              onClick={() => handleSubmitLink(EXAMPLE_YT_URL)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              Big Buck Bunny (YouTube)
            </button>
          </div>
          <span className="text-[11px]">
            100% browser-local — zero backend proxy or server download.
          </span>
        </div>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          {/* Embedded YouTube Player + Full-Res Capture Callout */}
          {youtubeId && (
            <SectionCard
              title={youtubeMeta ? youtubeMeta.title : `YouTube Video (${youtubeId})`}
              subtitle={youtubeMeta ? `Channel: ${youtubeMeta.authorName}` : 'Instant Key Frames & Embedded Player'}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={getYouTubeWatchUrl(youtubeId)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Open
                  </a>
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowEmbedPlayer((v) => !v)}
                  >
                    {showEmbedPlayer ? 'Hide Player' : 'Show Player'}
                  </ActionButton>
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      extractAbortRef.current?.abort();
                      setYoutubeId(null);
                      setYoutubeMeta(null);
                      clearRawFrames();
                      setSourceName('');
                    }}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Clear
                  </ActionButton>
                </div>
              }
            >
              <div className="space-y-3">
                {showEmbedPlayer && (
                  <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black aspect-video">
                    <iframe
                      src={getYouTubeEmbedUrl(youtubeId)}
                      title={youtubeMeta?.title ?? `YouTube player ${youtubeId}`}
                      className="h-full w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                    />
                  </div>
                )}
                <div className="flex flex-col gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Browsers block direct raw MP4 reads from YouTube due to CORS, so Instant Key Frames grabs official covers &amp; auto-keyframes immediately and Tab Capture grabs unlimited HD slides at any timestamp.
                  </p>
                  {isCapturingTab ? (
                    <ActionButton
                      variant="danger"
                      size="sm"
                      className="shrink-0"
                      onClick={stopTabCapture}
                      icon={<Square className="h-3.5 w-3.5" />}
                    >
                      Stop Tab Capture
                    </ActionButton>
                  ) : (
                    <ActionButton
                      size="sm"
                      className="shrink-0"
                      onClick={() => void startTabCapture()}
                      icon={<Camera className="h-3.5 w-3.5" />}
                    >
                      Start Tab Capture for Full Video Frames
                    </ActionButton>
                  )}
                </div>
              </div>
            </SectionCard>
          )}

          {/* Local File or Direct Video URL Source */}
          <SectionCard
            title={videoUrl ? (videoIsRemote ? 'Direct Video URL' : 'Local Video Source') : 'Or Upload a Local Video'}
            subtitle={
              videoUrl
                ? `Active: ${sourceName}`
                : 'Drop an MP4/WebM/MOV file from your computer, or load the demo lecture deck'
            }
          >
            {videoUrl ? (
              <div className="space-y-3">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  crossOrigin={videoIsRemote ? 'anonymous' : undefined}
                  controls
                  muted
                  playsInline
                  onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration || 0)}
                  className="max-h-[320px] w-full rounded-lg border border-[var(--border-subtle)] bg-black object-contain"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <ActionButton
                    onClick={() => void extractFromVideo()}
                    loading={isExtracting}
                    icon={<Play className="h-4 w-4" />}
                  >
                    Extract Unique Frames
                  </ActionButton>
                  {isExtracting && (
                    <ActionButton
                      variant="danger"
                      size="sm"
                      onClick={() => extractAbortRef.current?.abort()}
                      icon={<Square className="h-3.5 w-3.5" />}
                    >
                      Cancel
                    </ActionButton>
                  )}
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      clearRawFrames();
                      clearVideoSource();
                      setSourceName('');
                    }}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Clear Video
                  </ActionButton>
                </div>
              </div>
            ) : (
              <DropZone
                accept="video/*,.mp4,.webm,.mov,.m4v"
                onFiles={handleVideoFiles}
                title="Drop a video file here (MP4, WebM, MOV)"
                subtitle="Frames are decoded locally in browser RAM via offscreen Canvas + dHash"
                compact={Boolean(youtubeId) || rawFrames.length > 0}
              />
            )}

            {isExtracting && (
              <div className="mt-3">
                <ProgressBar value={progress} label={progressLabel || 'Scanning frames…'} />
              </div>
            )}
          </SectionCard>
        </div>

        <SectionCard title="Deduplication Controls" subtitle="Tune sensitivity live — zero re-scanning needed">
          <div className="space-y-4">
            <SliderField
              label="dHash Distance Threshold"
              value={dedupeThreshold}
              min={1}
              max={24}
              step={1}
              unit=" bits"
              onChange={setDedupeThreshold}
            />
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Lower values (2–5) catch subtle code or cursor edits. Higher values (10–18) keep only major slide transitions.
            </p>
            <SliderField
              label="Sample Interval"
              value={sampleIntervalSec}
              min={0.5}
              max={5}
              step={0.5}
              unit="s"
              onChange={setSampleIntervalSec}
            />
            <SliderField
              label="Max Sampled Frames"
              value={maxFrames}
              min={10}
              max={120}
              step={5}
              onChange={setMaxFrames}
            />
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">PDF Page Size</span>
              <select
                value={pdfPageSize}
                onChange={(e) => setPdfPageSize(e.target.value as 'A4' | 'Letter' | 'fit')}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
              >
                <option value="fit">Fit to Slide Dimensions</option>
                <option value="A4">A4 (Centered)</option>
                <option value="Letter">US Letter (Centered)</option>
              </select>
            </label>
          </div>
        </SectionCard>
      </div>

      {/* Graceful Direct Image Fallback Cards when CORS/offline blocks canvas pixel readback */}
      {fallbackCandidates.length > 0 && rawFrames.length === 0 && (
        <SectionCard
          title="Direct Key Frame Previews (CORS Fallback)"
          subtitle="Canvas export is restricted because the image host blocked CORS or you are offline. Open any image directly or use Tab Capture above for full PNG/ZIP/PDF export."
        >
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {fallbackCandidates.map((cand) => (
              <div
                key={cand.key}
                className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
              >
                <div className="aspect-video w-full overflow-hidden bg-black">
                  <img
                    src={cand.url}
                    alt={cand.label}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className="truncate font-medium text-[var(--text-primary)]">{cand.label}</span>
                  <a
                    href={cand.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--text-primary)] underline-offset-2 hover:underline"
                  >
                    Open <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {rawFrames.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Sampled Frames" value={rawFrames.length} icon={<Film className="h-4 w-4" />} />
            <StatCard
              label="Unique Slides Kept"
              value={keptFrames.length}
              hint={`Threshold: ≥ ${dedupeThreshold} bits`}
              icon={<CheckSquare className="h-4 w-4" />}
            />
            <StatCard
              label="Duplicates Removed"
              value={dupesRemoved}
              hint={`${rawFrames.length > 0 ? Math.round((dupesRemoved / rawFrames.length) * 100) : 0}% pruned`}
            />
            <StatCard
              label="Selected for Export"
              value={selectedFrames.length}
              hint={videoDuration > 0 ? `Span: ${formatTimestamp(videoDuration)}` : undefined}
            />
          </div>

          <SectionCard
            title={`Unique Slide Filmstrip (${keptFrames.length})`}
            subtitle="Click any frame to inspect its dHash signature, or toggle checkboxes before exporting"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set(keptFrames.map((f) => f.id)))}
                >
                  Select All
                </ActionButton>
                <ActionButton variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                  None
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={selectedFrames.length === 0}
                  onClick={exportMetadataCsv}
                  icon={<FileText className="h-3.5 w-3.5" />}
                >
                  CSV
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  loading={isExporting}
                  disabled={selectedFrames.length === 0}
                  onClick={() => void exportZip()}
                  icon={<FileArchive className="h-3.5 w-3.5" />}
                >
                  ZIP ({selectedFrames.length})
                </ActionButton>
                <ActionButton
                  size="sm"
                  loading={isExporting}
                  disabled={selectedFrames.length === 0}
                  onClick={() => void exportPdf()}
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  Export PDF
                </ActionButton>
              </div>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {keptFrames.map((frame, idx) => {
                const isSelected = selectedIds.has(frame.id);
                return (
                  <div
                    key={frame.id}
                    className={`group overflow-hidden rounded-xl border transition-all ${
                      isSelected
                        ? 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-65 hover:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setInspectFrameId(frame.id)}
                      className="relative block aspect-video w-full overflow-hidden bg-black cursor-pointer"
                    >
                      <img
                        src={frame.thumbDataUrl}
                        alt={frame.label ?? `Slide ${idx + 1}`}
                        className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
                      />
                      <span className="absolute left-2 top-2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
                        #{idx + 1} • {frame.label ?? formatTimestamp(frame.timestamp)}
                      </span>
                      {frame.distFromPrev !== null && (
                        <span className="absolute bottom-2 right-2 rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-black">
                          Δ{frame.distFromPrev}
                        </span>
                      )}
                    </button>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <label className="flex cursor-pointer items-center gap-1.5 select-none">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(frame.id)}
                          className="accent-neutral-900 dark:accent-neutral-100"
                        />
                        <span className="text-[var(--text-secondary)]">Include</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          downloadBlob(
                            frame.blob,
                            `frame-${String(idx + 1).padStart(3, '0')}-${frame.label ? frame.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') : formatTimestamp(frame.timestamp).replace(':', 'm') + 's'}.png`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Download className="h-3 w-3" /> PNG
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </>
      )}

      {inspected && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setInspectFrameId(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {inspected.label ?? `Frame @ ${formatTimestamp(inspected.timestamp)}`}
                </div>
                <div className="font-mono text-xs text-[var(--text-muted)]">
                  {inspected.width}×{inspected.height} • dHash: {inspected.dhash}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {inspected.sourceUrl && (
                  <a
                    href={inspected.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Source
                  </a>
                )}
                <ActionButton
                  size="sm"
                  onClick={() =>
                    downloadBlob(
                      inspected.blob,
                      `frame-${inspected.label ? inspected.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') : formatTimestamp(inspected.timestamp).replace(':', 'm') + 's'}.png`
                    )
                  }
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  Download PNG
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setInspectFrameId(null)}
                  icon={<X className="h-4 w-4" />}
                >
                  Close
                </ActionButton>
              </div>
            </div>
            <img
              src={inspected.url}
              alt={inspected.label ?? `Inspected frame ${inspected.id}`}
              className="max-h-[70vh] w-full rounded-lg bg-black object-contain"
            />
          </div>
        </div>
      )}
    </ToolShell>
  );
}
