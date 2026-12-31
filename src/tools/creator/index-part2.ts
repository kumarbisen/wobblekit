import { RECOMMENDED_MODELS } from '../../core/inference';
import type { ToolDefinition } from '../../core/types';

export const creatorPart2Tools: ToolDefinition[] = [
  {
    id: 'slowed-reverb',
    number: 7,
    title: 'Slowed + Reverb Video Factory',
    shortDesc:
      'Turn any track into slowed + reverb, deep lo-fi, vaporwave, or nightcore with bass-synced VHS/aurora canvas visuals and real WAV + video export.',
    category: 'creator',
    tags: ['music', 'audio', 'reverb', 'vaporwave', 'lofi', 'visualizer'],
    icon: 'Music',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./slowed-reverb/SlowedReverbTool'),
  },
  {
    id: 'video-dubber',
    number: 8,
    title: 'Multi-Language Video Dubber',
    shortDesc:
      'Transcribe locally, translate into 6 languages with offline phrasebook or optional OPUS-MT EN→HI, preview fitted speech, and export dubbed video + SRT/VTT/JSON.',
    category: 'creator',
    tags: ['dubbing', 'translation', 'subtitles', 'whisper', 'hindi', 'video'],
    icon: 'Languages',
    models: [RECOMMENDED_MODELS.whisperTinyMulti, RECOMMENDED_MODELS.translateEnHi],
    usesWebGPU: true,
    worksOfflineInstant: true,
    load: () => import('./video-dubber/VideoDubberTool'),
  },
  {
    id: 'viral-hook',
    number: 9,
    title: 'Auto-Cut Viral Hook Finder',
    shortDesc:
      'Detect dead air with live energy VAD, rank top 3–5 viral hook clips, smart-crop to 9:16 with captions, and export trimmed WAV, video, EDL, SRT & JSON.',
    category: 'creator',
    tags: ['shorts', 'reels', 'vad', 'hooks', 'crop', 'captions'],
    icon: 'Scissors',
    models: [RECOMMENDED_MODELS.whisperTiny],
    usesWebGPU: true,
    worksOfflineInstant: true,
    load: () => import('./viral-hook/ViralHookTool'),
  },
  {
    id: 'voice-card',
    number: 10,
    title: 'Personalized Voice Card',
    shortDesc:
      'Build 9:16 birthday, roast, hype, or congrats voice cards with confetti/glitch/grain FX, live mic recording, kinetic text, and PNG/video export.',
    category: 'creator',
    tags: ['birthday', 'roast', 'hype', 'voice', 'card', 'confetti'],
    icon: 'Mic',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./voice-card/VoiceCardTool'),
  },
  {
    id: 'study-reels',
    number: 11,
    title: 'Study Notes → Audio Reels',
    shortDesc:
      'Convert .txt/.md/.pdf notes via TextRank/TF-IDF (or optional DistilBART) into editable 60s Hook → Key Points → Quiz → Recap vertical reels with flashcards.',
    category: 'creator',
    tags: ['study', 'notes', 'pdf', 'reels', 'flashcards', 'quiz'],
    icon: 'BookOpen',
    models: [RECOMMENDED_MODELS.summarizer],
    usesWebGPU: true,
    worksOfflineInstant: true,
    load: () => import('./study-reels/StudyReelsTool'),
  },
];
