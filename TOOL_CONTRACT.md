# Local AI Studio — Tool Builder Contract

All 38 tools run 100% client-side in browser RAM with zero backend calls and **zero unguarded network requirements**. Every tool MUST work immediately out of the box using deterministic sample data + offline algorithms, and optionally upgrade quality using `@huggingface/transformers` via `src/core/inference.ts`.

## How to Register Your Tools

Each builder owns ONLY its assigned barrel file and its own tool component files:
- `src/tools/creator/index-part1.ts` → exports `creatorPart1Tools: ToolDefinition[]`
- `src/tools/creator/index-part2.ts` → exports `creatorPart2Tools: ToolDefinition[]`
- `src/tools/india/index.ts` → exports `indiaOfficeTools: ToolDefinition[]`
- `src/tools/pro/index-part1.ts` → exports `proPart1Tools: ToolDefinition[]`
- `src/tools/pro/index-part2.ts` → exports `proPart2Tools: ToolDefinition[]`
- `src/tools/utilities/index.ts` → exports `utilityTools: ToolDefinition[]`

Do NOT edit `src/App.tsx`, `src/registry/tools.ts`, `src/components/*`, or `src/core/*`.

### `ToolDefinition` shape (`src/core/types.ts`)
```ts
export interface ToolDefinition {
  id: string;                  // URL slug, e.g. 'bg-remover'
  number: number;              // 1..38
  title: string;
  shortDesc: string;
  category: 'creator' | 'india-office' | 'pro' | 'utilities';
  tags: string[];
  icon: string;                // See supported icon names below
  models: ModelSpec[];         // Empty [] for pure offline tools
  usesWebGPU: boolean;
  worksOfflineInstant: boolean;
  load: () => Promise<{ default: React.ComponentType }>; // dynamic import!
}
```
Supported `icon` strings (case-insensitive, punctuation ignored):
`AudioLines`, `Banknote`, `BookOpen`, `Briefcase`, `Camera`, `Captions`, `Code2`, `Compass`, `Cpu`, `Crop`, `Database`, `Eraser`, `EyeOff`, `FileAudio`, `FileCode`, `FileImage`, `FileJson`, `FileSpreadsheet`, `FileText`, `Film`, `Fingerprint`, `FolderArchive`, `Gauge`, `Globe`, `HardDrive`, `Hash`, `Image`, `Layers`, `Languages`, `LayoutDashboard`, `Lock`, `MapPin`, `MessageSquare`, `Mic`, `Minimize2`, `Music`, `Palette`, `QrCode`, `Receipt`, `ScanLine`, `Scissors`, `Search`, `Shield`, `ShieldCheck`, `Sliders`, `Sparkles`, `Subtitles`, `Table`, `Terminal`, `Type`, `Video`, `Volume2`, `Wand2`, `Wrench`, `Zap`.

## Shared Imports from `src/core`

### 1. Device & Lifecycle (`src/core/device.ts`)
- `detectDeviceCapabilities(force?): Promise<DeviceCapabilities>`
- `getHeapEstimate(): { usedMB, limitMB, deviceMemoryGB }`
- `getStorageQuotaEstimate(): Promise<{ usageMB, quotaMB } | null>`
- `formatBytes(bytes): string`
- `DisposableRegistry`: `.createObjectURL()`, `.revokeObjectURL()`, `.trackAudioContext()`, `.trackWorker()`, `.createAbortController()`, `.register(fn)`, `.disposeAll()`.

### 2. Model Cache (`src/core/model-cache.ts`)
- `putCachedModel(id, blob, { label, hfId?, task?, metadata?, preferOpfs? })`
- `getCachedModel(id): Promise<{ blob, meta } | null>`
- `listCachedModels(): Promise<CachedModelEntry[]>`
- `getTotalCachedBytes(): Promise<number>`
- `deleteCachedModel(id)` / `clearAllCachedModels()` / `inspectTransformersCache()`

### 3. AI Inference (`src/core/inference.ts`)
- `RECOMMENDED_MODELS` (`whisperTiny`, `whisperTinyMulti`, `rmbg`, `modnet`, `depthSmall`, `embeddings`, `translateEnHi`, `translateMulti`, `summarizer`, `flanT5`, `sentiment`)
- `loadTransformers()` — lazy dynamic import of `@huggingface/transformers` (do NOT static-import it in tools!)
- `loadPipeline(task, modelId, { dtype?, preferredDevice?, onProgress?, modelSpec? })` — auto WebGPU → WASM fallback, RAM cache
- `listActivePipelines()` / `disposePipeline(key)` / `disposeAllPipelines()`
- `cosineSimilarity(a, b)`
- `computeLocalTextEmbedding(text, dims?)` — zero-network 384-d hashed TF embedding fallback

### 3b. Direct ONNX Runtime Web & Local `.onnx` Models (`src/core/onnx.ts`)
- `ONNX_INPAINT_MODELS`: array of `OnnxInpaintModelSpec` (`migan-pipeline-v2` ~28 MB, `lama-fp32` ~208 MB)
- `getOnnxInpaintModelSpec(id)`
- `isModelCached(cacheId): Promise<CachedModelEntry | null>`
- `downloadModelToCache(spec, onProgress?, signal?): Promise<CachedModelEntry>` — streaming fetch + OPFS/IndexedDB save
- `importLocalModelFile(file, specOrCustom?): Promise<CachedModelEntry>` — persist local `.onnx` File into OPFS/IndexedDB
- `exportCachedModelToDisk(cacheId, filename?): Promise<boolean>` — export cached `.onnx` blob back to disk
- `loadOnnxSessionFromCache(cacheId, { preferredBackend?, onProgress? }): Promise<{ session, backend, key }>` — lazy dynamic `import('onnxruntime-web')`, WebGPU → WASM fallback, RAM cache
- `listActiveOnnxSessions()` / `disposeOnnxSession(key)` / `disposeAllOnnxSessions()`
- `runInpaintOnnx(session, kind: 'migan' | 'lama', imageData, mask, { onProgress? }): Promise<ImageData>` — exact MI-GAN v2 (`uint8`, `255=keep/0=erase`) and LaMa (`512×512 float32`, `0=keep/1=erase`) conventions, unmasked pixels stay bit-identical

### 4. Media, PDF, Excel, QR, Zip (`src/core/media.ts`)
- `downloadBlob(blob, filename)` / `downloadText(text, filename, mime?)`
- `encodeWav(audioBuffer | Float32Array, sampleRate?): Blob`
- `pickSupportedVideoMime()` — prefers MP4/H.264, clean WebM fallback
- `captureCanvasStreamToVideo(canvas, durationMs, { fps?, videoBitsPerSecond?, audioStream?, onFrame?, onProgress?, signal? })`
- `createZip(files: { name, content }[]): Promise<Blob>`
- `exportCsv(rows, filename?)` / `exportXlsx(sheets: { name, rows }[], filename?)`
- `parseTabularFile(file): Promise<{ headers, rows, sheetNames, activeSheet }>`
- `canvasToBlob(canvas, mime?, quality?)` / `fileToImage(file)` / `fileToImageData(file, maxDim?)`
- `compressImageToTargetKB(canvas, targetKB, mime?)`
- `buildPdfFromImages(images, { pageSize?, margin?, title? }): Promise<Blob>`
- `readPdfPages(file, { password?, renderScale?, maxPages?, renderCanvas? }): Promise<{ numPages, pages }>` (worker already configured via Vite `?url` — CDN-free!)
- `decodeQrFromImageData(imageData): QrDecodeResult | null`
- Re-exports: `JSZip`, `PDFDocument`, `pdfjsLib`, `XLSX`

### 5. Audio DSP (`src/core/audio.ts`)
- `decodeAudioFile(file): Promise<AudioBuffer>`
- `mixToMono(audioBuffer): Float32Array`
- `detectBeatsAndOnsets(audioBuffer): { bpm, beatTimes, onsets, energyEnvelope, hopSeconds }`
- `runEnergyVad(audioBuffer, opts?): VadSegment[]`
- `trimSilenceFromAudioBuffer(audioBuffer, segments): AudioBuffer`
- `spectralDenoise(audioBuffer, strength?): AudioBuffer`
- `renderTimePitchShift(audioBuffer, rate?, reverbAmount?): Promise<AudioBuffer>`
- `drawWaveform(canvas, audioBuffer, opts?)`
- `speakTextPreview(text, opts?)`
- `transcribeWithWhisperOrFallback(audioBuffer, { multilingual?, onProgress?, useModel? })`

### 6. Image CV & Indian NLP Helpers (`src/core/image.ts`)
- `resizeImageData(src, w, h)`
- `computeDHash(imageData)` / `hammingDistance(hexA, hexB)`
- `sobelEdges(imageData)` / `detectDocumentQuad(imageData)` / `perspectiveWarp(src, quad, w?, h?)`
- `adaptiveThreshold(imageData, radius?, bias?)`
- `applyBlurRegion(imageData, rect, radius?)` / `pixelateRegion(imageData, rect, blockSize?)`
- `hexFromRgb(r, g, b)` / `relativeLuminance(rgb)` / `contrastRatio(rgbA, rgbB)` / `quantizeColors(imageData, k?, maxSamples?)`
- `inpaintMask(imageData, mask, iterations?)`
- `toIndianWords(amount, includeCurrency?)` — exact Crores / Lakhs / Paise formatter
- `extractIndianEntities(text)` — Aadhaar, PAN, GSTIN, IFSC, UPI, phones, emails, INR amounts, dates
- `redactRegex(text, patterns?, replacement?)`

### 7. Zero-Network Sample Generators (`src/core/samples.ts`)
- `generateSampleImage(w?, h?, label?)`
- `generatePortraitCanvas(w?, h?)`
- `generateReceiptCanvas()`
- `generateGstInvoiceCanvas()`
- `generateIdCardCanvas()`
- `generateUiMockupCanvas()`
- `generateTextureCanvas(size?)`
- `generateSampleAudioBuffer(durationSec?, sampleRate?)`
- `generateSampleBankTransactions()`
- `generateSampleWhatsAppChat()`
- `generateSampleGeoCsv()`
- `generateSampleCodebaseFiles()`
- `generateSampleNotesText()`
- `generateSamplePodcastScript()`

### 8. Studio UI Components (`src/core/ui`)
`ToolShell`, `SectionCard`, `ActionButton`, `DropZone`, `ProgressBar`, `ModelBadge`, `BeforeAfterSlider`, `CanvasStage`, `DataTable`, `Tabs`, `StatCard`, `CopyButton`, `SliderField`, `ToastProvider`, `useToast`.

## Important Gotchas
1. Always lazy-load tools via `() => import('./MyTool')` inside `ToolDefinition.load`.
2. Never statically import `@huggingface/transformers`; use `loadPipeline()` or `loadTransformers()`.
3. Use `tesseract.js` (`createWorker`) with graceful try/catch fallback when offline/CDN-blocked.
4. Keep TypeScript strict-clean (`noUnusedLocals`, `noUnusedParameters`, no implicit any).
5. Always call `DisposableRegistry.disposeAll()` inside `useEffect` cleanup for created object URLs, workers, and AudioContexts.
