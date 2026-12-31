import type { CategoryMeta, ToolCategory, ToolDefinition } from '../core/types';
import { creatorPart1Tools } from '../tools/creator/index-part1';
import { creatorPart2Tools } from '../tools/creator/index-part2';
import { indiaOfficeTools } from '../tools/india/index';
import { proPart1Tools } from '../tools/pro/index-part1';
import { proPart2Tools } from '../tools/pro/index-part2';
import { utilityTools } from '../tools/utilities/index';
import { imagesSuiteTools } from '../tools/jellykit/index-images';
import { pdfSuiteTools } from '../tools/jellykit/index-pdf';
import { textSuiteTools } from '../tools/jellykit/index-text';
import { designSuiteTools } from '../tools/jellykit/index-design';
import { filesSuiteTools } from '../tools/jellykit/index-files';
import { businessSuiteTools } from '../tools/jellykit/index-business';
import { socialSuiteTools } from '../tools/jellykit/index-social';
import { mediaSuiteTools } from '../tools/jellykit/index-media';

export const EXPECTED_TOOL_COUNT = 70;

export const AI_STUDIO_CATEGORIES: ToolCategory[] = [
  'creator',
  'india-office',
  'pro',
  'utilities',
];

export const KIT_SUITE_CATEGORIES: ToolCategory[] = [
  'images',
  'pdf',
  'text',
  'design',
  'files',
  'business',
  'social',
  'media',
];

export const CATEGORY_ORDER: ToolCategory[] = [
  ...AI_STUDIO_CATEGORIES,
  ...KIT_SUITE_CATEGORIES,
];

const MONO_BADGE =
  'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]';

export const CATEGORY_META: Record<ToolCategory, CategoryMeta> = {
  creator: {
    id: 'creator',
    label: 'Creator & Media Studio',
    shortLabel: 'Creator',
    description: 'Video, audio, image cutouts, subtitles, beats & studio polish.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  'india-office': {
    id: 'india-office',
    label: 'India & Office Suite',
    shortLabel: 'India & Office',
    description: 'GST invoices, bank PDFs, Aadhaar/PAN redaction, currency words & OCR.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  pro: {
    id: 'pro',
    label: 'Pro, Dev & Knowledge',
    shortLabel: 'Pro & Dev',
    description: 'Embeddings, code X-ray, data cleanup, UI tools, geo & docs.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  utilities: {
    id: 'utilities',
    label: 'Instant Utilities',
    shortLabel: 'Utilities',
    description: 'Zero-upload background removal, dewarping, upscaling, erasing & tables.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  images: {
    id: 'images',
    label: 'Images',
    shortLabel: 'Images',
    description: 'Compress, convert, crop, watermark, batch-resize & edit images locally.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  pdf: {
    id: 'pdf',
    label: 'PDF',
    shortLabel: 'PDF',
    description: 'Merge, split, rotate, compress, watermark & annotate PDFs privately.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  text: {
    id: 'text',
    label: 'Text',
    shortLabel: 'Text',
    description: 'Diff, format, count, clean, transform, markdown & encoding tools.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  design: {
    id: 'design',
    label: 'Design',
    shortLabel: 'Design',
    description: 'Palettes, contrast, gradients, CSS shadows, typography & grid kits.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  files: {
    id: 'files',
    label: 'Files',
    shortLabel: 'Files',
    description: 'Archive, hash, inspect metadata, rename & convert files offline.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  business: {
    id: 'business',
    label: 'Business',
    shortLabel: 'Business',
    description: 'Invoices, estimates, ROI/margin calculators, signatures & reports.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  social: {
    id: 'social',
    label: 'Social',
    shortLabel: 'Social',
    description: 'Post resizers, carousels, hook writers, bio/hashtag & OG card builders.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
  media: {
    id: 'media',
    label: 'Media',
    shortLabel: 'Media',
    description: 'Audio trim/convert, GIF/video utilities, subtitles & waveform tools.',
    accentClass: 'bg-[var(--text-primary)]',
    badgeClass: MONO_BADGE,
  },
};

export function createEmptyCategoryMap<T>(factory: () => T): Record<ToolCategory, T> {
  return {
    creator: factory(),
    'india-office': factory(),
    pro: factory(),
    utilities: factory(),
    images: factory(),
    pdf: factory(),
    text: factory(),
    design: factory(),
    files: factory(),
    business: factory(),
    social: factory(),
    media: factory(),
  };
}

export function getToolIconColor(_tool: Pick<ToolDefinition, 'number'>): string {
  return 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]';
}

export const ALL_TOOLS: ToolDefinition[] = [
  ...creatorPart1Tools,
  ...creatorPart2Tools,
  ...indiaOfficeTools,
  ...proPart1Tools,
  ...proPart2Tools,
  ...utilityTools,
  ...imagesSuiteTools,
  ...pdfSuiteTools,
  ...textSuiteTools,
  ...designSuiteTools,
  ...filesSuiteTools,
  ...businessSuiteTools,
  ...socialSuiteTools,
  ...mediaSuiteTools,
].sort((a, b) => a.number - b.number);

export function getToolById(id: string): ToolDefinition | undefined {
  return ALL_TOOLS.find((t) => t.id === id);
}

export function getToolsByCategory(category: ToolCategory): ToolDefinition[] {
  return ALL_TOOLS.filter((t) => t.category === category);
}
