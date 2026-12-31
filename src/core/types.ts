import type { ComponentType } from 'react';

export type ToolCategory =
  | 'creator'
  | 'india-office'
  | 'pro'
  | 'utilities'
  | 'images'
  | 'pdf'
  | 'text'
  | 'design'
  | 'files'
  | 'business'
  | 'social'
  | 'media';

export interface CategoryMeta {
  id: ToolCategory;
  label: string;
  shortLabel: string;
  description: string;
  accentClass: string;
  badgeClass: string;
}

export interface ModelSpec {
  id: string;
  label: string;
  hfId: string;
  sizeMB: number;
  task: string;
  license: string;
  fallbackNote: string;
}

export interface ToolDefinition {
  id: string;
  number: number;
  title: string;
  shortDesc: string;
  category: ToolCategory;
  tags: string[];
  icon: string;
  models: ModelSpec[];
  usesWebGPU: boolean;
  worksOfflineInstant: boolean;
  load: () => Promise<{ default: ComponentType }>;
}

export interface ProgressInfo {
  progress: number; // 0..100
  label?: string;
  stage?: string;
  loadedBytes?: number;
  totalBytes?: number;
}

export type ComputeBackend = 'webgpu' | 'webgl' | 'wasm' | 'cpu';

export interface DeviceCapabilities {
  webgpu: boolean;
  webgpuAdapterName: string | null;
  webgpuMaxBufferMB: number | null;
  webgl2: boolean;
  wasm: boolean;
  wasmSimd: boolean;
  sharedArrayBuffer: boolean;
  webcodecs: boolean;
  webcodecsEncoder: boolean;
  opfs: boolean;
  indexedDB: boolean;
  faceDetector: boolean;
  speechSynthesis: boolean;
  fileSystemAccess: boolean;
  deviceMemoryGB: number | null;
  hardwareConcurrency: number;
  jsHeapUsedMB: number | null;
  jsHeapLimitMB: number | null;
  preferredBackend: ComputeBackend;
  userAgent: string;
}

export interface CachedModelEntry {
  id: string;
  label: string;
  hfId?: string;
  backend: 'opfs' | 'indexeddb';
  sizeBytes: number;
  mimeType: string;
  storedAt: number;
  task?: string;
  metadata?: Record<string, unknown>;
}
