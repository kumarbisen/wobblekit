import type { ToolDefinition } from '../../core/types';
import { RECOMMENDED_MODELS } from '../../core/inference';

export const proPart2Tools: ToolDefinition[] = [
  {
    id: 'screen-to-component',
    number: 26,
    title: 'Screen-to-Component Design Extractor',
    shortDesc:
      'Extract semantic color palettes, WCAG 2.1 AA/AAA contrast matrices, projection-profile layout bands, optional OCR copy & exportable Tailwind/CSS/HTML skeletons.',
    category: 'pro',
    tags: ['design', 'tailwind', 'wcag', 'ocr', 'ui'],
    icon: 'LayoutDashboard',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./screen-to-component/ScreenToComponentTool'),
  },
  {
    id: 'audio-visual-engine',
    number: 27,
    title: 'Audio-Reactive Visual Engine',
    shortDesc:
      'Real-time 60fps FFT & kick-onset canvas visualizer with 5 modes, live mic input, waveform beat seeking, MP4/WebM video capture, and beat markers JSON.',
    category: 'pro',
    tags: ['audio', 'visualizer', 'video', 'beats', 'canvas'],
    icon: 'Music',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./audio-visual-engine/AudioVisualEngineTool'),
  },
  {
    id: 'ml-dataset-inspector',
    number: 28,
    title: 'Offline ML Dataset Inspector',
    shortDesc:
      'Inspect image batches or CSV/JSON datasets with pure-TS 2D PCA, click-and-drag lasso selection, dHash/cosine duplicate pairs, outlier scores & clean ZIP/CSV exports.',
    category: 'pro',
    tags: ['ml', 'pca', 'dataset', 'outliers', 'dedup'],
    icon: 'Layers',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./ml-dataset-inspector/MlDatasetInspectorTool'),
  },
  {
    id: 'geo-data-renderer',
    number: 29,
    title: 'Client-Side Geo-Data Renderer',
    shortDesc:
      'Render 25,000+ geo coordinates at 60fps in Float32Array Web Mercator space with Points, Grid Clusters, Density Heatmap, anomaly detection & GeoJSON/CSV exports.',
    category: 'pro',
    tags: ['geo', 'map', 'clustering', 'heatmap', 'csv'],
    icon: 'Globe',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./geo-data-renderer/GeoDataRendererTool'),
  },
  {
    id: 'prompt-firewall-sdk',
    number: 30,
    title: 'Local AI Prompt Firewall & SDK',
    shortDesc:
      'Multi-signal prompt injection, jailbreak, exfiltration, Indian PII/Luhn secret leak & Unicode obfuscation firewall with batch testing and copyable JS/TS SDK.',
    category: 'pro',
    tags: ['security', 'firewall', 'pii', 'sdk', 'llm'],
    icon: 'ShieldCheck',
    models: [RECOMMENDED_MODELS.sentiment],
    usesWebGPU: true,
    worksOfflineInstant: true,
    load: () => import('./prompt-firewall-sdk/PromptFirewallSdkTool'),
  },
  {
    id: 'podcast-cleanup',
    number: 31,
    title: 'Multi-Track Podcast Cleanup & Chapters',
    shortDesc:
      'Mix tracks, spectral denoise, VAD silence trimming, broadcast EQ/compressor, A/B preview, auto/Whisper chapters, and WAV/SRT/VTT/YouTube exports.',
    category: 'pro',
    tags: ['podcast', 'audio', 'denoise', 'chapters', 'wav'],
    icon: 'Mic',
    models: [RECOMMENDED_MODELS.whisperTiny],
    usesWebGPU: true,
    worksOfflineInstant: true,
    load: () => import('./podcast-cleanup/PodcastCleanupTool'),
  },
];
