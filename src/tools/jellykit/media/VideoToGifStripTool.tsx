import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Download,
  Film,
  Grid,
  Play,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  canvasToBlob,
  createZip,
  DisposableRegistry,
  downloadBlob,
  formatBytes,
} from '../../../core';
import {
  ActionButton,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core/ui';
import { encodeAnimatedGif, type GifFrameInput, type PaletteMode } from './gifEncoder';

type SourceKind = 'none' | 'video' | 'demo';
type StripLayout = 'horizontal' | 'grid';
type PreviewTab = 'gif' | 'strip';

interface ExtractedFrame {
  imageData: ImageData;
  timeSec: number;
  dataUrl: string;
}

function drawDemoFrame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, frameIdx: number, total: number): void {
  const progress = t; // 0..1
  // Crisp monochrome studio backdrop
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  const grid = Math.max(20, Math.round(w / 12));
  for (let x = grid; x < w; x += grid) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = grid; y < h; y += grid) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Sweeping scanner band
  const scanX = ((progress * 1.2) % 1.2 - 0.1) * w;
  const grad = ctx.createLinearGradient(scanX - 36, 0, scanX + 36, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(scanX - 36, 0, 72, h);

  // Orbiting monochrome kinetic rings
  const cx = w * 0.5;
  const cy = h * 0.48;
  const rOuter = Math.min(w, h) * 0.3;
  const angle = progress * Math.PI * 2;

  ctx.strokeStyle = '#3f3f46';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, angle, angle + Math.PI * 0.72);
  ctx.stroke();

  const orbX = cx + Math.cos(angle) * rOuter;
  const orbY = cy + Math.sin(angle) * rOuter;
  ctx.fillStyle = '#fafafa';
  ctx.beginPath();
  ctx.arc(orbX, orbY, Math.max(5, rOuter * 0.12), 0, Math.PI * 2);
  ctx.fill();

  const innerR = rOuter * (0.46 + 0.12 * Math.sin(angle * 2));
  ctx.fillStyle = '#fafafa';
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#09090b';
  ctx.font = `700 ${Math.max(12, Math.round(h * 0.085))}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GIF89a', cx, cy);

  // Bottom bar metadata
  ctx.textAlign = 'left';
  ctx.fillStyle = '#a1a1aa';
  ctx.font = `600 ${Math.max(10, Math.round(h * 0.048))}px ui-monospace, monospace`;
  ctx.fillText(`JELLYKIT LZW DEMO`, Math.round(w * 0.05), h - Math.round(h * 0.07));
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fafafa';
  ctx.fillText(`${String(frameIdx + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`, w - Math.round(w * 0.05), h - Math.round(h * 0.07));
}

async function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  if (Math.abs(video.currentTime - timeSec) < 0.005) return;
  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed to seek video frame'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = Math.max(0, Math.min(video.duration || timeSec, timeSec));
  });
}

export default function VideoToGifStripTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [sourceKind, setSourceKind] = useState<SourceKind>('none');
  const [sourceName, setSourceName] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState(2.4);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 640, h: 360 });

  // Encoding settings
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(2.4);
  const [fps, setFps] = useState(10);
  const [outputWidth, setOutputWidth] = useState(360);
  const [maxColors, setMaxColors] = useState(256);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('median-cut');
  const [dithering, setDithering] = useState(true);
  const [loop, setLoop] = useState(true);
  const [localPalettes, setLocalPalettes] = useState(false);

  // Strip settings
  const [stripLayout, setStripLayout] = useState<StripLayout>('horizontal');
  const [stripCols, setStripCols] = useState(4);
  const [stripLabels, setStripLabels] = useState(true);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('gif');

  // Output state
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [gifBlob, setGifBlob] = useState<Blob | null>(null);
  const [gifUrl, setGifUrl] = useState<string | null>(null);
  const [encodedMeta, setEncodedMeta] = useState<{ w: number; h: number; frames: number; paletteSize: number; bytes: number } | null>(null);
  const [extractedFrames, setExtractedFrames] = useState<ExtractedFrame[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stripCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const reg = registryRef.current;
    return () => {
      abortRef.current?.abort();
      reg?.disposeAll();
    };
  }, []);

  const outputHeight = Math.max(80, Math.round((outputWidth * videoDims.h) / Math.max(1, videoDims.w)));
  const trimDuration = Math.max(0.2, endSec - startSec);
  const estFrameCount = Math.min(120, Math.max(2, Math.round(trimDuration * fps)));

  const handleVideoFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;

    const url = registryRef.current!.createObjectURL(file);
    try {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.muted = true;
      probe.playsInline = true;
      probe.src = url;
      await new Promise<void>((resolve, reject) => {
        probe.onloadedmetadata = () => resolve();
        probe.onerror = () => reject(new Error('Unsupported video codec or corrupted file.'));
      });

      const dur = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 4;
      setVideoUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return url;
      });
      setSourceKind('video');
      setSourceName(file.name);
      setVideoDuration(Math.round(dur * 100) / 100);
      setVideoDims({ w: probe.videoWidth || 640, h: probe.videoHeight || 360 });
      setStartSec(0);
      setEndSec(Math.round(Math.min(dur, 4) * 100) / 100);
      setGifBlob(null);
      setGifUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return null;
      });
      setExtractedFrames([]);
      setEncodedMeta(null);
      toast(`Loaded ${file.name}`, {
        description: `${probe.videoWidth}×${probe.videoHeight} · ${dur.toFixed(1)}s`,
        kind: 'success',
      });
    } catch (err) {
      registryRef.current?.revokeObjectURL(url);
      toast('Could not load video', {
        description: err instanceof Error ? err.message : 'Try MP4 (H.264) or WebM.',
        kind: 'error',
      });
    }
  };

  const renderStripCanvas = useCallback(
    (frames: ExtractedFrame[], w: number, h: number) => {
      const canvas = stripCanvasRef.current;
      if (!canvas || frames.length === 0) return;

      const pad = 8;
      const labelH = stripLabels ? 20 : 0;
      const cols = stripLayout === 'horizontal' ? frames.length : Math.max(1, Math.min(stripCols, frames.length));
      const rows = Math.ceil(frames.length / cols);

      canvas.width = cols * w + (cols + 1) * pad;
      canvas.height = rows * (h + labelH) + (rows + 1) * pad;

      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      frames.forEach((f, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = pad + col * (w + pad);
        const y = pad + row * (h + labelH + pad);

        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        tmp.getContext('2d')!.putImageData(f.imageData, 0, 0);
        ctx.drawImage(tmp, x, y);

        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, w, h);

        if (stripLabels) {
          ctx.fillStyle = '#a1a1aa';
          ctx.font = '11px ui-monospace, monospace';
          ctx.fillText(`#${idx + 1} · ${f.timeSec.toFixed(2)}s`, x + 4, y + h + 14);
        }
      });
    },
    [stripCols, stripLabels, stripLayout]
  );

  useEffect(() => {
    if (extractedFrames.length > 0 && encodedMeta) {
      renderStripCanvas(extractedFrames, encodedMeta.w, encodedMeta.h);
    }
  }, [extractedFrames, encodedMeta, renderStripCanvas, previewTab]);

  const runEncode = useCallback(
    async (kindOverride?: SourceKind) => {
      const kind = kindOverride ?? sourceKind;
      if (kind === 'none') return;

      abortRef.current?.abort();
      const ac = registryRef.current!.createAbortController();
      abortRef.current = ac;

      setBusy(true);
      setProgress(2);
      setStatusMsg('Extracting frames…');

      try {
        const targetW = outputWidth;
        const targetH = kind === 'demo' ? Math.round((targetW * 9) / 16) : outputHeight;
        const totalDur = kind === 'demo' ? Math.max(1.2, Math.min(4, endSec - startSec || 2.4)) : trimDuration;
        const frameCount = Math.min(120, Math.max(2, Math.round(totalDur * fps)));
        const delayMs = 1000 / fps;

        const workCanvas = document.createElement('canvas');
        workCanvas.width = targetW;
        workCanvas.height = targetH;
        const wCtx = workCanvas.getContext('2d', { willReadFrequently: true })!;

        const gifInputs: GifFrameInput[] = [];
        const extracted: ExtractedFrame[] = [];

        if (kind === 'demo') {
          for (let i = 0; i < frameCount; i++) {
            if (ac.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            const t = i / frameCount;
            drawDemoFrame(wCtx, targetW, targetH, t, i, frameCount);
            const imgData = wCtx.getImageData(0, 0, targetW, targetH);
            gifInputs.push({ imageData: imgData, delayMs });
            extracted.push({
              imageData: imgData,
              timeSec: i * (delayMs / 1000),
              dataUrl: workCanvas.toDataURL('image/png'),
            });
            if (i % 4 === 0) {
              setProgress(Math.round(((i + 1) / frameCount) * 20));
              await new Promise((r) => setTimeout(r, 0));
            }
          }
        } else {
          const video = videoRef.current;
          if (!video || !videoUrl) throw new Error('Video element not ready.');
          if (video.readyState < 2) {
            await new Promise<void>((resolve) => {
              video.onloadeddata = () => resolve();
            });
          }

          for (let i = 0; i < frameCount; i++) {
            if (ac.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            const timeSec = startSec + (i / Math.max(1, frameCount - 1)) * Math.max(0.01, endSec - startSec);
            await seekVideo(video, timeSec);
            wCtx.drawImage(video, 0, 0, targetW, targetH);
            const imgData = wCtx.getImageData(0, 0, targetW, targetH);
            gifInputs.push({ imageData: imgData, delayMs });
            extracted.push({
              imageData: imgData,
              timeSec,
              dataUrl: workCanvas.toDataURL('image/png'),
            });
            setProgress(Math.round(((i + 1) / frameCount) * 25));
          }
        }

        const result = await encodeAnimatedGif(gifInputs, {
          width: targetW,
          height: targetH,
          maxColors,
          paletteMode,
          dithering,
          loop,
          localPalettes,
          signal: ac.signal,
          onProgress: (p, msg) => {
            setProgress(25 + Math.round(p * 0.75));
            setStatusMsg(msg);
          },
        });

        const nextUrl = registryRef.current!.createObjectURL(result.blob);
        setGifBlob(result.blob);
        setGifUrl((prev) => {
          if (prev) registryRef.current?.revokeObjectURL(prev);
          return nextUrl;
        });
        setExtractedFrames(extracted);
        setEncodedMeta({
          w: result.width,
          h: result.height,
          frames: result.frameCount,
          paletteSize: result.paletteSize,
          bytes: result.byteSize,
        });
        renderStripCanvas(extracted, result.width, result.height);
        toast('Animated GIF89a ready', {
          description: `${result.frameCount} frames · ${formatBytes(result.byteSize)}`,
          kind: 'success',
        });
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') {
          toast('Encoding cancelled', { kind: 'info' });
        } else {
          toast('GIF encoding failed', {
            description: err instanceof Error ? err.message : 'Unknown error',
            kind: 'error',
          });
        }
      } finally {
        setBusy(false);
      }
    },
    [
      sourceKind,
      outputWidth,
      outputHeight,
      endSec,
      startSec,
      trimDuration,
      fps,
      videoUrl,
      maxColors,
      paletteMode,
      dithering,
      loop,
      localPalettes,
      renderStripCanvas,
      toast,
    ]
  );

  const handleLoadDemo = () => {
    setSourceKind('demo');
    setSourceName('jellykit-kinetic-demo');
    setVideoUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return null;
    });
    setVideoDuration(2.4);
    setVideoDims({ w: 640, h: 360 });
    setStartSec(0);
    setEndSec(2.0);
    setFps(10);
    setOutputWidth(360);
    void runEncode('demo');
  };

  const handleDownloadGif = () => {
    if (!gifBlob) return;
    const stem = (sourceName || 'animation').replace(/\.[^.]+$/, '');
    downloadBlob(gifBlob, `${stem}.gif`);
    toast('Downloaded animated GIF89a', { description: formatBytes(gifBlob.size), kind: 'success' });
  };

  const handleDownloadStrip = async () => {
    const canvas = stripCanvasRef.current;
    if (!canvas || extractedFrames.length === 0) return;
    if (encodedMeta) renderStripCanvas(extractedFrames, encodedMeta.w, encodedMeta.h);
    const blob = await canvasToBlob(canvas, 'image/png');
    const stem = (sourceName || 'animation').replace(/\.[^.]+$/, '');
    downloadBlob(blob, `${stem}-strip-${stripLayout}.png`);
    toast('Downloaded Frame Strip PNG', { description: formatBytes(blob.size), kind: 'success' });
  };

  const handleDownloadZip = async () => {
    if (extractedFrames.length === 0) return;
    const files = extractedFrames.map((f, idx) => {
      const base64 = f.dataUrl.split(',')[1] ?? '';
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return {
        name: `frame-${String(idx + 1).padStart(3, '0')}.png`,
        content: bytes,
      };
    });
    const zipBlob = await createZip(files);
    const stem = (sourceName || 'animation').replace(/\.[^.]+$/, '');
    downloadBlob(zipBlob, `${stem}-frames.zip`);
    toast('Downloaded PNG frames ZIP', {
      description: `${files.length} frames · ${formatBytes(zipBlob.size)}`,
      kind: 'success',
    });
  };

  const rawEstimateBytes = encodedMeta ? encodedMeta.w * encodedMeta.h * 4 * encodedMeta.frames : outputWidth * outputHeight * 4 * estFrameCount;

  return (
    <ToolShell
      title="Video to Animated GIF & Frame Strip"
      description="Convert MP4/WebM videos (or animated canvas sequences) into genuine GIF89a animations with median-cut palette quantization, optional dithering, and LZW compression — plus PNG frame strips & ZIPs."
      badge="#68 Media"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Generate Demo GIF"
      actions={
        sourceKind !== 'none' ? (
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={() => {
              abortRef.current?.abort();
              setSourceKind('none');
              setGifBlob(null);
              setGifUrl((prev) => {
                if (prev) registryRef.current?.revokeObjectURL(prev);
                return null;
              });
              setExtractedFrames([]);
              setEncodedMeta(null);
            }}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Reset
          </ActionButton>
        ) : undefined
      }
    >
      {/* Hidden video element used for deterministic frame extraction */}
      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          muted
          playsInline
          preload="auto"
          className="hidden"
        />
      )}

      <DropZone
        accept="video/*"
        compact={sourceKind !== 'none'}
        onFiles={handleVideoFile}
        title={sourceKind !== 'none' ? 'Replace with another MP4 / WebM video' : 'Drop an MP4 or WebM video to convert to GIF89a'}
        subtitle="Pure-TypeScript LZW encoder & median-cut quantizer running 100% in browser RAM"
      />

      {sourceKind !== 'none' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="GIF Byte Size"
              value={encodedMeta ? formatBytes(encodedMeta.bytes) : 'Pending'}
              hint={encodedMeta ? `${((encodedMeta.bytes / Math.max(1, rawEstimateBytes)) * 100).toFixed(1)}% of raw RGBA` : 'Click Encode GIF'}
              icon={<Film className="h-4 w-4" />}
            />
            <StatCard
              label="Dimensions"
              value={encodedMeta ? `${encodedMeta.w}×${encodedMeta.h}` : `${outputWidth}×${outputHeight}`}
              hint={`Target width ${outputWidth}px`}
              icon={<Grid className="h-4 w-4" />}
            />
            <StatCard
              label="Frames"
              value={encodedMeta ? encodedMeta.frames : estFrameCount}
              hint={`${fps} FPS · ${trimDuration.toFixed(1)}s`}
              icon={<Play className="h-4 w-4" />}
            />
            <StatCard
              label="Palette"
              value={`${encodedMeta?.paletteSize ?? maxColors} colors`}
              hint={`${paletteMode}${dithering ? ' · dithered' : ''}`}
              icon={<Sparkles className="h-4 w-4" />}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Controls */}
            <SectionCard
              className="lg:col-span-5"
              title="GIF89a Encoder Settings"
              subtitle={`Source: ${sourceName}`}
            >
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <SliderField
                    label="Start Time"
                    value={startSec}
                    min={0}
                    max={Math.max(0, Math.round((endSec - 0.2) * 100) / 100)}
                    step={0.1}
                    unit="s"
                    onChange={setStartSec}
                  />
                  <SliderField
                    label="End Time"
                    value={endSec}
                    min={Math.min(videoDuration, Math.round((startSec + 0.2) * 100) / 100)}
                    max={Math.max(0.4, videoDuration)}
                    step={0.1}
                    unit="s"
                    onChange={setEndSec}
                  />
                </div>

                <SliderField label="Frame Rate" value={fps} min={4} max={15} step={1} unit=" FPS" onChange={setFps} />
                <SliderField label="Output Width" value={outputWidth} min={240} max={640} step={20} unit=" px" onChange={setOutputWidth} />

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Max Colors</span>
                    <select
                      value={maxColors}
                      onChange={(e) => setMaxColors(Number(e.target.value))}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                    >
                      <option value={16}>16 colors (Tiny)</option>
                      <option value={32}>32 colors</option>
                      <option value={64}>64 colors</option>
                      <option value={128}>128 colors</option>
                      <option value={256}>256 colors (Best)</option>
                    </select>
                  </label>

                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Palette Quantizer</span>
                    <select
                      value={paletteMode}
                      onChange={(e) => setPaletteMode(e.target.value as PaletteMode)}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                    >
                      <option value="median-cut">Median-Cut (Adaptive)</option>
                      <option value="uniform">Uniform Cube (Fast)</option>
                    </select>
                  </label>
                </div>

                <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3.5 text-xs">
                  <label className="flex cursor-pointer items-center gap-2.5 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={dithering}
                      onChange={(e) => setDithering(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    Floyd-Steinberg dithering (smoother gradients)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={loop}
                      onChange={(e) => setLoop(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    Loop infinitely (Netscape 2.0 extension)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={localPalettes}
                      onChange={(e) => setLocalPalettes(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    Per-frame local palette (sharper scene cuts)
                  </label>
                </div>

                {busy ? (
                  <div className="space-y-2.5">
                    <ProgressBar value={progress} label={statusMsg} />
                    <ActionButton
                      variant="danger"
                      size="sm"
                      className="w-full"
                      onClick={() => abortRef.current?.abort()}
                      icon={<Square className="h-3.5 w-3.5" />}
                    >
                      Cancel Encoding
                    </ActionButton>
                  </div>
                ) : (
                  <ActionButton
                    variant="primary"
                    className="w-full"
                    onClick={() => void runEncode()}
                    icon={<Film className="h-4 w-4" />}
                  >
                    {gifBlob ? 'Re-Encode Animated GIF' : 'Encode Animated GIF'}
                  </ActionButton>
                )}
              </div>
            </SectionCard>

            {/* Live Preview & Strip */}
            <SectionCard
              className="lg:col-span-7"
              title="Output Preview"
              actions={
                <Tabs<PreviewTab>
                  tabs={[
                    { id: 'gif', label: 'Animated GIF', badge: encodedMeta ? formatBytes(encodedMeta.bytes) : undefined },
                    { id: 'strip', label: 'Frame Strip PNG', badge: extractedFrames.length || undefined },
                  ]}
                  active={previewTab}
                  onChange={setPreviewTab}
                />
              }
            >
              {previewTab === 'gif' ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[#09090b] p-4">
                  {gifUrl ? (
                    <>
                      <img
                        src={gifUrl}
                        alt="Encoded animated GIF89a preview"
                        className="max-h-[380px] max-w-full rounded border border-neutral-800 object-contain"
                      />
                      {encodedMeta && (
                        <div className="mt-3 font-mono text-[11px] text-neutral-400">
                          Actual encoded blob: {encodedMeta.bytes.toLocaleString()} bytes ({formatBytes(encodedMeta.bytes)}) · {encodedMeta.w}×{encodedMeta.h} · {encodedMeta.frames} frames
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-center text-xs text-neutral-400">
                      Click <strong className="text-white">Encode Animated GIF</strong> to render a live GIF89a preview.
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[var(--text-secondary)]">Layout:</span>
                      <button
                        type="button"
                        onClick={() => setStripLayout('horizontal')}
                        className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                          stripLayout === 'horizontal'
                            ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Horizontal
                      </button>
                      <button
                        type="button"
                        onClick={() => setStripLayout('grid')}
                        className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                          stripLayout === 'grid'
                            ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Grid
                      </button>
                    </div>
                    {stripLayout === 'grid' && (
                      <div className="flex items-center gap-2">
                        <span className="text-[var(--text-secondary)]">Cols:</span>
                        <input
                          type="number"
                          min={2}
                          max={8}
                          value={stripCols}
                          onChange={(e) => setStripCols(Math.max(2, Math.min(8, Number(e.target.value) || 4)))}
                          className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                        />
                      </div>
                    )}
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        checked={stripLabels}
                        onChange={(e) => setStripLabels(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      Timestamps
                    </label>
                  </div>
                  <div className="overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[#09090b] p-3 studio-scrollbar max-h-[380px]">
                    <canvas
                      ref={stripCanvasRef}
                      className={extractedFrames.length > 0 ? 'block rounded' : 'hidden'}
                    />
                    {extractedFrames.length === 0 && (
                      <div className="py-12 text-center text-xs text-neutral-400">
                        Encode frames first to generate the horizontal or grid PNG strip.
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <ActionButton
                  variant="primary"
                  onClick={handleDownloadGif}
                  disabled={!gifBlob}
                  icon={<Download className="h-4 w-4" />}
                >
                  Download .GIF {encodedMeta ? `(${formatBytes(encodedMeta.bytes)})` : ''}
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  onClick={handleDownloadStrip}
                  disabled={extractedFrames.length === 0}
                  icon={<Grid className="h-4 w-4" />}
                >
                  Export Strip PNG
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  onClick={handleDownloadZip}
                  disabled={extractedFrames.length === 0}
                  icon={<Archive className="h-4 w-4" />}
                >
                  Export Frames ZIP ({extractedFrames.length})
                </ActionButton>
              </div>
            </SectionCard>
          </div>
        </>
      )}
    </ToolShell>
  );
}
