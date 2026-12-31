import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Grid, Pause, Play, ShieldAlert, Smartphone } from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  canvasToBlob,
  downloadBlob,
  useToast,
} from '../../../core';

type PlatformId = 'reels' | 'shorts' | 'tiktok' | 'stories';

interface DangerRect {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

interface PlatformOverlaySpec {
  id: PlatformId;
  label: string;
  shortLabel: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  strokeDash: number[];
  rects: DangerRect[];
}

const REF_W = 1080;
const REF_H = 1920;

const PLATFORM_SPECS: PlatformOverlaySpec[] = [
  {
    id: 'reels',
    label: 'Instagram Reels',
    shortLabel: 'IG Reels',
    top: 220,
    bottom: 430,
    left: 60,
    right: 140,
    strokeDash: [12, 8],
    rects: [
      { x: 0, y: 0, w: REF_W, h: 220, label: 'Reels Header' },
      { x: 0, y: REF_H - 430, w: REF_W, h: 430, label: 'Caption / Audio Bar' },
      { x: REF_W - 140, y: 880, w: 140, h: 610, label: 'Action Rail' },
      { x: 0, y: 220, w: 60, h: REF_H - 650, label: 'Left Margin' },
    ],
  },
  {
    id: 'shorts',
    label: 'YouTube Shorts',
    shortLabel: 'YT Shorts',
    top: 200,
    bottom: 420,
    left: 48,
    right: 150,
    strokeDash: [6, 6],
    rects: [
      { x: 0, y: 0, w: REF_W, h: 200, label: 'Shorts Top Chrome' },
      { x: 0, y: REF_H - 420, w: REF_W, h: 420, label: 'Title / Channel Bar' },
      { x: REF_W - 150, y: 820, w: 150, h: 680, label: 'Like / Share Rail' },
      { x: 0, y: 200, w: 48, h: REF_H - 620, label: 'Left Edge' },
    ],
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    shortLabel: 'TikTok',
    top: 210,
    bottom: 480,
    left: 60,
    right: 156,
    strokeDash: [18, 6, 4, 6],
    rects: [
      { x: 0, y: 0, w: REF_W, h: 210, label: 'For You / Tabs' },
      { x: 0, y: REF_H - 480, w: REF_W, h: 480, label: 'Caption / Sound / Nav' },
      { x: REF_W - 156, y: 800, w: 156, h: 640, label: 'Creator Rail' },
      { x: 0, y: 210, w: 60, h: REF_H - 690, label: 'Left Margin' },
    ],
  },
  {
    id: 'stories',
    label: 'IG Stories',
    shortLabel: 'IG Stories',
    top: 250,
    bottom: 340,
    left: 65,
    right: 65,
    strokeDash: [4, 4],
    rects: [
      { x: 0, y: 0, w: REF_W, h: 250, label: 'Progress / Handle' },
      { x: 0, y: REF_H - 340, w: REF_W, h: 340, label: 'Reply / CTA Bar' },
      { x: 0, y: 250, w: 65, h: REF_H - 590, label: 'Left Edge' },
      { x: REF_W - 65, y: 250, w: 65, h: REF_H - 590, label: 'Right Edge' },
    ],
  },
];

function generateDemoCreatorShot(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = REF_W;
  c.height = REF_H;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, REF_H);
  grad.addColorStop(0, '#18181b');
  grad.addColorStop(0.55, '#27272a');
  grad.addColorStop(1, '#09090b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, REF_W, REF_H);

  // Subtle studio backdrop radial glow
  const rad = ctx.createRadialGradient(540, 740, 80, 540, 740, 680);
  rad.addColorStop(0, 'rgba(255,255,255,0.22)');
  rad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, REF_W, REF_H);

  // Studio grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  for (let x = 180; x < REF_W; x += 180) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, REF_H);
    ctx.stroke();
  }

  // Stylized monochrome creator silhouette
  ctx.fillStyle = '#0a0a0a';
  ctx.beginPath();
  ctx.arc(540, 680, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(540, 1140, 310, 360, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(850, 1920);
  ctx.lineTo(230, 1920);
  ctx.closePath();
  ctx.fill();

  // Rim highlight
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(540, 680, 152, -Math.PI * 0.85, -Math.PI * 0.15);
  ctx.stroke();

  // Sample headline (safely positioned inside universal safe zone)
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(150, 300, 290, 54);
  ctx.fillStyle = '#09090b';
  ctx.font = '800 26px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('DEMO 9:16 SHOT', 176, 328);

  ctx.fillStyle = '#fafafa';
  ctx.font = '900 74px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('3 HOOKS THAT', 150, 420);
  ctx.fillText('HOLD RETENTION', 150, 502);

  // Sample lower subtitle intentionally near edge to illustrate danger zone check!
  ctx.fillStyle = 'rgba(9,9,11,0.82)';
  ctx.fillRect(130, 1270, 740, 120);
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 2;
  ctx.strokeRect(130, 1270, 740, 120);
  ctx.fillStyle = '#fafafa';
  ctx.font = '700 40px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Keep captions inside the safe box', 500, 1332);

  // Intentionally placed near bottom bar to demonstrate collision
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '600 30px ui-monospace, monospace';
  ctx.fillText('CTA BELOW MIGHT BE CLIPPED BY UI ↓', 540, 1610);

  return c;
}

function createDiagonalHatchPattern(
  ctx: CanvasRenderingContext2D,
  alpha: number
): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 24;
  tile.height = 24;
  const tctx = tile.getContext('2d')!;
  tctx.fillStyle = `rgba(0,0,0,${alpha})`;
  tctx.fillRect(0, 0, 24, 24);
  tctx.strokeStyle = `rgba(255,255,255,${Math.min(0.42, alpha * 0.7)})`;
  tctx.lineWidth = 2;
  tctx.beginPath();
  tctx.moveTo(-4, 20);
  tctx.lineTo(20, -4);
  tctx.moveTo(4, 28);
  tctx.lineTo(28, 4);
  tctx.stroke();
  return ctx.createPattern(tile, 'repeat');
}

function computeClearAreaStats(active: PlatformOverlaySpec[]) {
  if (active.length === 0) {
    return {
      safeX: 0,
      safeY: 0,
      safeW: REF_W,
      safeH: REF_H,
      clearRectPct: 100,
      unionClearPct: 100,
    };
  }

  // Strictest rectangular safe box intersection
  const safeLeft = Math.max(...active.map((p) => p.left));
  const safeTop = Math.max(...active.map((p) => p.top));
  const safeRight = Math.max(...active.map((p) => p.right));
  const safeBottom = Math.max(...active.map((p) => p.bottom));
  const safeW = Math.max(0, REF_W - safeLeft - safeRight);
  const safeH = Math.max(0, REF_H - safeTop - safeBottom);
  const clearRectPct = Math.round(((safeW * safeH) / (REF_W * REF_H)) * 1000) / 10;

  // Exact union-of-danger-zones occupancy grid (135 × 240, 8×8 px cells)
  const step = 8;
  const gw = REF_W / step;
  const gh = REF_H / step;
  let blocked = 0;

  for (let gy = 0; gy < gh; gy++) {
    const py = gy * step + step / 2;
    for (let gx = 0; gx < gw; gx++) {
      const px = gx * step + step / 2;
      let isDanger = false;
      for (const plat of active) {
        for (const r of plat.rects) {
          if (px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h) {
            isDanger = true;
            break;
          }
        }
        if (isDanger) break;
      }
      if (isDanger) blocked++;
    }
  }

  const total = gw * gh;
  const unionClearPct = Math.round(((total - blocked) / total) * 1000) / 10;

  return {
    safeX: safeLeft,
    safeY: safeTop,
    safeW,
    safeH,
    clearRectPct,
    unionClearPct,
  };
}

export default function SafeZoneChecker() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [enabledPlatforms, setEnabledPlatforms] = useState<Record<PlatformId, boolean>>({
    reels: true,
    shorts: false,
    tiktok: false,
    stories: false,
  });

  const [overlayOpacity, setOverlayOpacity] = useState(55);
  const [showLabels, setShowLabels] = useState(true);
  const [showThirds, setShowThirds] = useState(true);
  const [showCrosshair, setShowCrosshair] = useState(false);
  const [showCrop45, setShowCrop45] = useState(false);

  const [mediaKind, setMediaKind] = useState<'canvas' | 'image' | 'video'>('canvas');
  const [mediaName, setMediaName] = useState('demo-creator-9x16.png');
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoTime, setVideoTime] = useState(0);

  // Initialize with demo shot so tool is immediately live
  useEffect(() => {
    setSourceCanvas(generateDemoCreatorShot());
    const reg = registryRef.current!;
    return () => reg.disposeAll();
  }, []);

  const activePlatforms = useMemo(
    () => PLATFORM_SPECS.filter((p) => enabledPlatforms[p.id]),
    [enabledPlatforms]
  );

  const stats = useMemo(() => computeClearAreaStats(activePlatforms), [activePlatforms]);

  const togglePlatform = useCallback((id: PlatformId) => {
    setEnabledPlatforms((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleLoadDemo = useCallback(() => {
    if (videoUrl) {
      registryRef.current!.revokeObjectURL(videoUrl);
      setVideoUrl('');
    }
    setVideoPlaying(false);
    setSourceImage(null);
    setSourceCanvas(generateDemoCreatorShot());
    setMediaKind('canvas');
    setMediaName('demo-creator-9x16.png');
    setEnabledPlatforms({ reels: true, shorts: true, tiktok: true, stories: false });
    toast('Demo 9:16 creator shot loaded', {
      description: 'Showing Reels + Shorts + TikTok combined safe zone',
      kind: 'success',
    });
  }, [toast, videoUrl]);

  const handleFiles = useCallback(
    (files: File[]) => {
      const file = files[0];
      if (!file) return;
      if (videoUrl) {
        registryRef.current!.revokeObjectURL(videoUrl);
        setVideoUrl('');
      }
      setVideoPlaying(false);

      if (file.type.startsWith('video/')) {
        const url = registryRef.current!.createObjectURL(file);
        setSourceImage(null);
        setSourceCanvas(null);
        setVideoUrl(url);
        setMediaKind('video');
        setMediaName(file.name);
        toast('Video loaded', { description: 'Scrub to any frame to inspect & export PNG', kind: 'success' });
      } else if (file.type.startsWith('image/')) {
        const url = registryRef.current!.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          setSourceImage(img);
          setSourceCanvas(null);
          setMediaKind('image');
          setMediaName(file.name);
          toast('Image loaded', { description: `${img.naturalWidth} × ${img.naturalHeight}px`, kind: 'success' });
        };
        img.onerror = () => {
          registryRef.current!.revokeObjectURL(url);
          toast('Could not decode image', { kind: 'error' });
        };
        img.src = url;
      } else {
        toast('Please drop an image or video file', { kind: 'warning' });
      }
    },
    [toast, videoUrl]
  );

  const renderAnnotated = useCallback(
    (target: HTMLCanvasElement) => {
      target.width = REF_W;
      target.height = REF_H;
      const ctx = target.getContext('2d')!;

      // Base background
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, REF_W, REF_H);

      // Draw media (cover or contain cleanly at 9:16)
      const drawMediaCover = (el: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, mw: number, mh: number) => {
        if (!mw || !mh) return;
        const scale = Math.max(REF_W / mw, REF_H / mh);
        const sw = REF_W / scale;
        const sh = REF_H / scale;
        const sx = (mw - sw) / 2;
        const sy = (mh - sh) / 2;
        ctx.drawImage(el, sx, sy, sw, sh, 0, 0, REF_W, REF_H);
      };

      if (mediaKind === 'canvas' && sourceCanvas) {
        drawMediaCover(sourceCanvas, sourceCanvas.width, sourceCanvas.height);
      } else if (mediaKind === 'image' && sourceImage) {
        drawMediaCover(sourceImage, sourceImage.naturalWidth, sourceImage.naturalHeight);
      } else if (mediaKind === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
        drawMediaCover(videoRef.current, videoRef.current.videoWidth, videoRef.current.videoHeight);
      }

      // Danger zones overlay
      const alpha = Math.max(0.05, Math.min(0.88, overlayOpacity / 100));
      const hatch = createDiagonalHatchPattern(ctx, alpha);

      for (const plat of activePlatforms) {
        ctx.save();
        ctx.fillStyle = hatch ?? `rgba(0,0,0,${alpha})`;
        for (const r of plat.rects) {
          ctx.fillRect(r.x, r.y, r.w, r.h);
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.72)';
        ctx.lineWidth = 3;
        ctx.setLineDash(plat.strokeDash);
        for (const r of plat.rects) {
          ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);
        }
        ctx.setLineDash([]);

        if (showLabels) {
          for (const r of plat.rects) {
            if (r.w < 180 && r.h < 220) continue;
            ctx.font = '700 22px ui-monospace, monospace';
            const text = `${plat.shortLabel.toUpperCase()} · ${r.label.toUpperCase()}`;
            if (r.w >= 260) {
              const tw = ctx.measureText(text).width + 26;
              const lx = r.x + r.w / 2 - tw / 2;
              const ly = r.y + Math.min(r.h / 2 - 20, r.y === 0 ? r.h - 60 : 28);
              ctx.fillStyle = 'rgba(9,9,11,0.88)';
              ctx.fillRect(lx, ly, tw, 38);
              ctx.strokeStyle = 'rgba(255,255,255,0.5)';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(lx, ly, tw, 38);
              ctx.fillStyle = '#fafafa';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(text, r.x + r.w / 2, ly + 19);
            }
          }
        }
        ctx.restore();
      }

      // 4:5 Feed Crop Box (1080×1350 centered)
      if (showCrop45) {
        const cropH = 1350;
        const cy = (REF_H - cropH) / 2;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 8]);
        ctx.strokeRect(2, cy, REF_W - 4, cropH);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(9,9,11,0.82)';
        ctx.fillRect(20, cy + 12, 230, 34);
        ctx.fillStyle = '#fafafa';
        ctx.font = '600 20px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('4:5 FEED CROP (1350px)', 32, cy + 29);
        ctx.restore();
      }

      // Rule of thirds
      if (showThirds) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 2;
        for (const f of [1 / 3, 2 / 3]) {
          ctx.beginPath();
          ctx.moveTo(REF_W * f, 0);
          ctx.lineTo(REF_W * f, REF_H);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, REF_H * f);
          ctx.lineTo(REF_W, REF_H * f);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Center crosshair
      if (showCrosshair) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(REF_W / 2 - 48, REF_H / 2);
        ctx.lineTo(REF_W / 2 + 48, REF_H / 2);
        ctx.moveTo(REF_W / 2, REF_H / 2 - 48);
        ctx.lineTo(REF_W / 2, REF_H / 2 + 48);
        ctx.stroke();
        ctx.restore();
      }

      // Combined core safe box
      if (activePlatforms.length > 0 && stats.safeW > 0 && stats.safeH > 0) {
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        ctx.strokeRect(stats.safeX, stats.safeY, stats.safeW, stats.safeH);

        if (showLabels) {
          const badgeText = `SAFE BOX ${stats.safeW}×${stats.safeH}px (${stats.clearRectPct}%)`;
          ctx.font = '800 24px ui-monospace, monospace';
          const tw = ctx.measureText(badgeText).width + 32;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(stats.safeX + 12, stats.safeY + 12, tw, 44);
          ctx.fillStyle = '#09090b';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeText, stats.safeX + 28, stats.safeY + 34);
        }
        ctx.restore();
      }
    },
    [
      activePlatforms,
      mediaKind,
      overlayOpacity,
      showCrop45,
      showCrosshair,
      showLabels,
      showThirds,
      sourceCanvas,
      sourceImage,
      stats,
    ]
  );

  // Re-render loop for image/canvas changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderAnnotated(canvas);
  }, [renderAnnotated, videoTime]);

  // Continuous RAF while video is playing
  useEffect(() => {
    if (mediaKind !== 'video' || !videoPlaying) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      const c = canvasRef.current;
      if (v && c) {
        renderAnnotated(c);
        setVideoTime(v.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mediaKind, renderAnnotated, videoPlaying]);

  const handleTogglePlay = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      await v.play().catch(() => undefined);
      setVideoPlaying(true);
    } else {
      v.pause();
      setVideoPlaying(false);
    }
  }, []);

  const handleExportPng = useCallback(async () => {
    const off = document.createElement('canvas');
    renderAnnotated(off);
    const blob = await canvasToBlob(off, 'image/png', 1);
    const slug = activePlatforms.map((p) => p.id).join('-') || 'clean';
    const filename = `safe-zone-${slug}-1080x1920.png`;
    downloadBlob(blob, filename);
    toast(`Exported ${filename}`, { description: '1080 × 1920 annotated PNG', kind: 'success' });
  }, [activePlatforms, renderAnnotated, toast]);

  return (
    <ToolShell
      title="Reels, Shorts & TikTok Safe-Zone Checker"
      description="Inspect vertical 9:16 images or videos against exact platform UI danger zones for Instagram Reels, YouTube Shorts, TikTok, and IG Stories. Export annotated check PNGs offline."
      badge="#64 · Social"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <ActionButton onClick={handleExportPng} icon={<Download className="h-4 w-4" />}>
          Export Check PNG
        </ActionButton>
      }
    >
      {/* Hidden video element for local video playback & frame capture */}
      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          muted
          loop
          className="hidden"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            setVideoDuration(v.duration || 0);
            setVideoTime(0);
            if (canvasRef.current) renderAnnotated(canvasRef.current);
          }}
          onSeeked={() => {
            if (canvasRef.current) renderAnnotated(canvasRef.current);
          }}
        />
      )}

      {/* Readout metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Core Safe Box"
          value={`${stats.safeW}×${stats.safeH}`}
          hint="Strictest rectangle (px)"
          icon={<Smartphone className="h-4 w-4" />}
        />
        <StatCard
          label="Safe Origin (X, Y)"
          value={`${stats.safeX}, ${stats.safeY}`}
          hint={`Bottom-right: ${stats.safeX + stats.safeW}, ${stats.safeY + stats.safeH}`}
        />
        <StatCard
          label="Clear Area (Box)"
          value={`${stats.clearRectPct}%`}
          hint="Uninterrupted core rectangle"
        />
        <StatCard
          label="Clear Area (Union)"
          value={`${stats.unionClearPct}%`}
          hint="Total pixels outside UI chrome"
          icon={<ShieldAlert className="h-4 w-4" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls */}
        <div className="flex flex-col gap-5 lg:col-span-5">
          <SectionCard title="Drop Vertical Image or Video" subtitle={`Loaded: ${mediaName}`}>
            <DropZone
              compact
              accept="image/*,video/*"
              onFiles={handleFiles}
              title="Drop 9:16 image or video"
              subtitle="MP4, WebM, MOV, PNG, JPG, WebP — stays in local RAM"
            />
            {mediaKind === 'video' && videoUrl && (
              <div className="mt-4 flex items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={handleTogglePlay}
                  icon={videoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                >
                  {videoPlaying ? 'Pause' : 'Play'}
                </ActionButton>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, videoDuration)}
                  step={0.05}
                  value={videoTime}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setVideoTime(next);
                    if (videoRef.current) videoRef.current.currentTime = next;
                  }}
                  className="flex-1 cursor-pointer"
                />
                <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                  {videoTime.toFixed(1)}s
                </span>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Platform UI Danger Zones"
            subtitle="Toggle multiple platforms together to compute the universal safe area."
          >
            <div className="grid grid-cols-2 gap-2">
              {PLATFORM_SPECS.map((plat) => {
                const active = enabledPlatforms[plat.id];
                return (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => togglePlatform(plat.id)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{plat.label}</div>
                    <div
                      className={`mt-0.5 font-mono text-[10px] ${
                        active ? 'text-[var(--accent-contrast)]/75' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      T:{plat.top} B:{plat.bottom} R:{plat.right}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => setEnabledPlatforms({ reels: true, shorts: true, tiktok: true, stories: true })}
              >
                Enable All
              </ActionButton>
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={() => setEnabledPlatforms({ reels: false, shorts: false, tiktok: false, stories: false })}
              >
                Clear All
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard title="Overlay & Guides" actions={<Grid className="h-4 w-4 text-[var(--text-muted)]" />}>
            <div className="space-y-4">
              <SliderField
                label="Danger Zone Opacity"
                value={overlayOpacity}
                min={10}
                max={85}
                unit="%"
                onChange={setOverlayOpacity}
              />

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {[
                  { label: 'Show Labels', checked: showLabels, set: setShowLabels },
                  { label: 'Rule of Thirds', checked: showThirds, set: setShowThirds },
                  { label: 'Center Crosshair', checked: showCrosshair, set: setShowCrosshair },
                  { label: '4:5 Feed Crop', checked: showCrop45, set: setShowCrop45 },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[var(--text-primary)]"
                  >
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={(e) => opt.set(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Margin Reference (1080×1920)">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Platform</th>
                    <th className="py-2 px-2 text-right font-medium">Top</th>
                    <th className="py-2 px-2 text-right font-medium">Bottom</th>
                    <th className="py-2 px-2 text-right font-medium">Left</th>
                    <th className="py-2 pl-2 text-right font-medium">Right</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums text-[var(--text-primary)]">
                  {PLATFORM_SPECS.map((p) => (
                    <tr key={p.id} className={enabledPlatforms[p.id] ? '' : 'opacity-45'}>
                      <td className="py-2 pr-3 font-sans font-medium">{p.shortLabel}</td>
                      <td className="py-2 px-2 text-right">{p.top}px</td>
                      <td className="py-2 px-2 text-right">{p.bottom}px</td>
                      <td className="py-2 px-2 text-right">{p.left}px</td>
                      <td className="py-2 pl-2 text-right">{p.right}px</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>

        {/* Canvas Preview */}
        <div className="lg:col-span-7">
          <SectionCard
            title="9:16 Safe-Zone Preview"
            subtitle={`Reference canvas: 1080 × 1920 px · ${activePlatforms.length} active overlay${activePlatforms.length === 1 ? '' : 's'}`}
            actions={
              <ActionButton size="sm" onClick={handleExportPng} icon={<Download className="h-3.5 w-3.5" />}>
                Download PNG
              </ActionButton>
            }
          >
            <div className="flex justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
              <div className="relative mx-auto overflow-hidden rounded-[2rem] border-[6px] border-[var(--text-primary)] bg-black shadow-lg">
                <canvas
                  ref={canvasRef}
                  className="block max-h-[720px] w-auto object-contain"
                />
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
