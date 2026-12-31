export interface YouTubeKeyFrameCandidate {
  key: string;
  label: string;
  approxTimestampSec: number;
  url: string;
  tier: 'cover' | 'keyframe' | 'mq';
}

export interface YouTubeOEmbedMeta {
  title: string;
  authorName: string;
  authorUrl?: string;
}

const YT_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

/**
 * Extracts an 11-character YouTube video ID from standard watch, short, shorts,
 * embed, live, mobile, music, nocookie URLs, or a bare video ID.
 */
export function parseYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (YT_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  let candidateUrl = trimmed;
  if (!/^https?:\/\//i.test(candidateUrl) && /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(candidateUrl)) {
    candidateUrl = `https://${candidateUrl}`;
  }

  try {
    const parsed = new URL(candidateUrl);
    const host = parsed.hostname.toLowerCase().replace(/^(www|m|music)\./, '');

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return YT_ID_REGEX.test(seg) ? seg : null;
    }

    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const vParam = parsed.searchParams.get('v');
      if (vParam && YT_ID_REGEX.test(vParam)) return vParam;

      const parts = parsed.pathname.split('/').filter(Boolean);
      const prefix = parts[0];
      const id = parts[1] ?? '';
      if (
        (prefix === 'shorts' || prefix === 'embed' || prefix === 'live' || prefix === 'v') &&
        YT_ID_REGEX.test(id)
      ) {
        return id;
      }
    }
  } catch {
    // Fallback regex scan for slightly malformed URLs
    const match = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
    if (match && YT_ID_REGEX.test(match[1])) {
      return match[1];
    }
  }

  return null;
}

export function isHttpUrl(input: string): boolean {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getYouTubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0&modestbranding=1`;
}

export function getYouTubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * Public YouTube thumbnail & auto-keyframe endpoints in priority order.
 * Note: `maxresdefault.jpg` may return a 120x90 placeholder on older/SD uploads;
 * callers should skip images where naturalWidth <= 120 && naturalHeight <= 90.
 */
export function buildYouTubeKeyFrameCandidates(videoId: string): YouTubeKeyFrameCandidate[] {
  const base = `https://img.youtube.com/vi/${encodeURIComponent(videoId)}`;
  return [
    { key: 'maxresdefault', label: 'HD Cover (maxres)', approxTimestampSec: 0, url: `${base}/maxresdefault.jpg`, tier: 'cover' },
    { key: 'sddefault', label: 'SD Cover (sd)', approxTimestampSec: 0, url: `${base}/sddefault.jpg`, tier: 'cover' },
    { key: 'hqdefault', label: 'HQ Cover (hq)', approxTimestampSec: 0, url: `${base}/hqdefault.jpg`, tier: 'cover' },
    { key: '0', label: 'Main Auto-Frame', approxTimestampSec: 0, url: `${base}/0.jpg`, tier: 'keyframe' },
    { key: '1', label: 'Keyframe ~25%', approxTimestampSec: 15, url: `${base}/1.jpg`, tier: 'keyframe' },
    { key: '2', label: 'Keyframe ~50%', approxTimestampSec: 30, url: `${base}/2.jpg`, tier: 'keyframe' },
    { key: '3', label: 'Keyframe ~75%', approxTimestampSec: 45, url: `${base}/3.jpg`, tier: 'keyframe' },
    { key: 'hq1', label: 'HQ Keyframe ~25%', approxTimestampSec: 15, url: `${base}/hq1.jpg`, tier: 'keyframe' },
    { key: 'hq2', label: 'HQ Keyframe ~50%', approxTimestampSec: 30, url: `${base}/hq2.jpg`, tier: 'keyframe' },
    { key: 'hq3', label: 'HQ Keyframe ~75%', approxTimestampSec: 45, url: `${base}/hq3.jpg`, tier: 'keyframe' },
    { key: 'mq1', label: 'MQ Keyframe ~25%', approxTimestampSec: 15, url: `${base}/mq1.jpg`, tier: 'mq' },
    { key: 'mq2', label: 'MQ Keyframe ~50%', approxTimestampSec: 30, url: `${base}/mq2.jpg`, tier: 'mq' },
    { key: 'mq3', label: 'MQ Keyframe ~75%', approxTimestampSec: 45, url: `${base}/mq3.jpg`, tier: 'mq' },
  ];
}

/**
 * Checks whether a loaded YouTube thumbnail is YouTube's gray 120x90 "missing" placeholder.
 */
export function isYouTubePlaceholderFrame(width: number, height: number): boolean {
  return width <= 120 && height <= 90;
}

/**
 * Optional metadata lookup using YouTube's public CORS-friendly oEmbed endpoint.
 * Never throws; returns null when offline, blocked, or invalid.
 */
export async function fetchYouTubeOEmbed(
  videoId: string,
  signal?: AbortSignal
): Promise<YouTubeOEmbedMeta | null> {
  try {
    const watch = getYouTubeWatchUrl(videoId);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`,
      { signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: unknown;
      author_name?: unknown;
      author_url?: unknown;
    };
    if (typeof data.title !== 'string' || !data.title.trim()) return null;
    return {
      title: data.title.trim(),
      authorName: typeof data.author_name === 'string' ? data.author_name.trim() : 'YouTube',
      authorUrl: typeof data.author_url === 'string' ? data.author_url : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Attempts to load an image with anonymous CORS enabled for safe Canvas pixel readback.
 * Resolves to null cleanly on network/CORS failure (zero thrown SecurityErrors).
 */
export function loadCorsImage(
  url: string,
  signal?: AbortSignal
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    let settled = false;
    const done = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => done(null);
    const timer = window.setTimeout(() => done(null), 6500);
    signal?.addEventListener('abort', onAbort, { once: true });

    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}
