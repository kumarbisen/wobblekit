export type TargetLangCode = 'hi' | 'es' | 'fr' | 'de' | 'ja' | 'ta';

export interface TargetLanguageSpec {
  code: TargetLangCode;
  name: string;
  nativeName: string;
  speechLang: string;
  supportsOpusModel: boolean;
  opusModelId?: string;
}

export const TARGET_LANGUAGES: TargetLanguageSpec[] = [
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    speechLang: 'hi-IN',
    supportsOpusModel: true,
    opusModelId: 'Xenova/opus-mt-en-hi',
  },
  { code: 'es', name: 'Spanish', nativeName: 'Español', speechLang: 'es-ES', supportsOpusModel: false },
  { code: 'fr', name: 'French', nativeName: 'Français', speechLang: 'fr-FR', supportsOpusModel: false },
  { code: 'de', name: 'German', nativeName: 'Deutsch', speechLang: 'de-DE', supportsOpusModel: false },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', speechLang: 'ja-JP', supportsOpusModel: false },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', speechLang: 'ta-IN', supportsOpusModel: false },
];

export interface DubSegment {
  id: string;
  start: number;
  end: number;
  sourceText: string;
  translatedText: string;
  engine: 'phrasebook' | 'opus-mt' | 'manual';
}

const PHRASE_MAP: Record<TargetLangCode, Record<string, string>> = {
  hi: {
    'welcome back to build local.': 'बिल्ड लोकल में फिर से आपका स्वागत है।',
    'today we are exploring why webgpu is changing everyday creative apps.':
      'आज हम जानेंगे कि WebGPU रोज़मर्रा के क्रिएटिव ऐप्स को कैसे बदल रहा है।',
    'thanks for having me!': 'मुझे बुलाने के लिए धन्यवाद!',
    'the biggest shift is running models right inside browser memory.':
      'सबसे बड़ा बदलाव सीधे ब्राउज़र मेमोरी में मॉडल चलाना है।',
    'nothing ever leaves your laptop.': 'आपका डेटा कभी भी आपके लैपटॉप से बाहर नहीं जाता।',
    'privacy becomes a built-in guarantee.': 'प्राइवेसी एक अंतर्निर्मित गारंटी बन जाती है।',
    'good morning team!': 'सुप्रभात टीम!',
    'hello everyone': 'सभी को नमस्ते',
    'thank you for watching': 'देखने के लिए धन्यवाद',
    'subscribe for more': 'और वीडियो के लिए सब्सक्राइब करें',
  },
  es: {
    'welcome back to build local.': 'Bienvenidos de nuevo a Build Local.',
    'today we are exploring why webgpu is changing everyday creative apps.':
      'Hoy exploramos por qué WebGPU está cambiando las aplicaciones creativas diarias.',
    'thanks for having me!': '¡Gracias por invitarme!',
    'the biggest shift is running models right inside browser memory.':
      'El mayor cambio es ejecutar modelos directamente en la memoria del navegador.',
    'nothing ever leaves your laptop.': 'Nada sale jamás de tu portátil.',
    'privacy becomes a built-in guarantee.': 'La privacidad se convierte en una garantía integrada.',
    'good morning team!': '¡Buenos días equipo!',
    'hello everyone': 'Hola a todos',
    'thank you for watching': 'Gracias por ver',
    'subscribe for more': 'Suscríbete para más',
  },
  fr: {
    'welcome back to build local.': 'Bienvenue à nouveau sur Build Local.',
    'today we are exploring why webgpu is changing everyday creative apps.':
      "Aujourd'hui nous découvrons pourquoi WebGPU transforme les applications créatives.",
    'thanks for having me!': "Merci de m'accueillir !",
    'the biggest shift is running models right inside browser memory.':
      "Le plus grand changement est d'exécuter les modèles dans la mémoire du navigateur.",
    'nothing ever leaves your laptop.': 'Rien ne quitte jamais votre ordinateur.',
    'privacy becomes a built-in guarantee.': 'La confidentialité devient une garantie intégrée.',
    'good morning team!': "Bonjour l'équipe !",
    'hello everyone': 'Bonjour à tous',
    'thank you for watching': "Merci d'avoir regardé",
    'subscribe for more': 'Abonnez-vous pour plus',
  },
  de: {
    'welcome back to build local.': 'Willkommen zurück bei Build Local.',
    'today we are exploring why webgpu is changing everyday creative apps.':
      'Heute erkunden wir, warum WebGPU kreative Alltags-Apps verändert.',
    'thanks for having me!': 'Danke für die Einladung!',
    'the biggest shift is running models right inside browser memory.':
      'Der größte Wandel ist das Ausführen von Modellen direkt im Browserspeicher.',
    'nothing ever leaves your laptop.': 'Nichts verlässt jemals deinen Laptop.',
    'privacy becomes a built-in guarantee.': 'Datenschutz wird zur eingebauten Garantie.',
    'good morning team!': 'Guten Morgen Team!',
    'hello everyone': 'Hallo zusammen',
    'thank you for watching': 'Danke fürs Zuschauen',
    'subscribe for more': 'Abonniere für mehr',
  },
  ja: {
    'welcome back to build local.': 'Build Localへおかえりなさい。',
    'today we are exploring why webgpu is changing everyday creative apps.':
      '今日はWebGPUが日々のクリエイティブアプリをどう変えているか見ていきます。',
    'thanks for having me!': 'お招きいただきありがとうございます！',
    'the biggest shift is running models right inside browser memory.':
      '最大の変化はブラウザメモリ内で直接モデルを実行できることです。',
    'nothing ever leaves your laptop.': 'データがあなたのPCから外に出ることはありません。',
    'privacy becomes a built-in guarantee.': 'プライバシーは標準装備の保証になります。',
    'good morning team!': 'チームのみなさん、おはようございます！',
    'hello everyone': 'みなさんこんにちは',
    'thank you for watching': 'ご視聴ありがとうございます',
    'subscribe for more': 'チャンネル登録お願いします',
  },
  ta: {
    'welcome back to build local.': 'Build Local-க்கு மீண்டும் வரவேற்கிறோம்.',
    'today we are exploring why webgpu is changing everyday creative apps.':
      'இன்று WebGPU தினசரி படைப்பாற்றல் செயலிகளை எப்படி மாற்றுகிறது என்று பார்ப்போம்.',
    'thanks for having me!': 'என்னை அழைத்ததற்கு நன்றி!',
    'the biggest shift is running models right inside browser memory.':
      'மிகப்பெரிய மாற்றம் உலாவி நினைவகத்திலேயே மாடல்களை இயக்குவதுதான்.',
    'nothing ever leaves your laptop.': 'எந்தத் தரவும் உங்கள் மடிக்கணினியை விட்டு வெளியே போகாது.',
    'privacy becomes a built-in guarantee.': 'தனியுரிமை ஒரு உள்ளமைக்கப்பட்ட உத்தரவாதமாக மாறுகிறது.',
    'good morning team!': 'குழுவினருக்கு காலை வணக்கம்!',
    'hello everyone': 'அனைவருக்கும் வணக்கம்',
    'thank you for watching': 'பார்த்ததற்கு நன்றி',
    'subscribe for more': 'மேலும் வீடியோக்களுக்கு சந்தா செலுத்துங்கள்',
  },
};

const WORD_GLOSSARY: Record<TargetLangCode, Record<string, string>> = {
  hi: {
    hello: 'नमस्ते', hi: 'नमस्ते', welcome: 'स्वागत', today: 'आज', video: 'वीडियो',
    audio: 'ऑडियो', voice: 'आवाज़', privacy: 'प्राइवेसी', local: 'लोकल', browser: 'ब्राउज़र',
    memory: 'मेमोरी', fast: 'तेज़', free: 'मुफ़्त', safe: 'सुरक्षित', data: 'डेटा',
    thanks: 'धन्यवाद', thank: 'धन्यवाद', you: 'आप', team: 'टीम', models: 'मॉडल', model: 'मॉडल',
    running: 'चलाना', creative: 'क्रिएटिव', apps: 'ऐप्स', future: 'भविष्य', easy: 'आसान',
    watch: 'देखें', build: 'बनाएँ', start: 'शुरू', learn: 'सीखें', secret: 'राज़',
    zero: 'शून्य', upload: 'अपलोड', offline: 'ऑफ़लाइन', guaranteed: 'गारंटीड', shift: 'बदलाव',
  },
  es: {
    hello: 'hola', hi: 'hola', welcome: 'bienvenido', today: 'hoy', video: 'video',
    audio: 'audio', voice: 'voz', privacy: 'privacidad', local: 'local', browser: 'navegador',
    memory: 'memoria', fast: 'rápido', free: 'gratis', safe: 'seguro', data: 'datos',
    thanks: 'gracias', thank: 'gracias', you: 'tú', team: 'equipo', models: 'modelos', model: 'modelo',
    running: 'ejecutando', creative: 'creativo', apps: 'apps', future: 'futuro', easy: 'fácil',
    watch: 'mira', build: 'construye', start: 'empieza', learn: 'aprende', secret: 'secreto',
    zero: 'cero', upload: 'subida', offline: 'sin conexión', shift: 'cambio',
  },
  fr: {
    hello: 'bonjour', hi: 'salut', welcome: 'bienvenue', today: "aujourd'hui", video: 'vidéo',
    audio: 'audio', voice: 'voix', privacy: 'confidentialité', local: 'local', browser: 'navigateur',
    memory: 'mémoire', fast: 'rapide', free: 'gratuit', safe: 'sûr', data: 'données',
    thanks: 'merci', thank: 'merci', you: 'vous', team: 'équipe', models: 'modèles', model: 'modèle',
    running: 'exécution', creative: 'créatif', apps: 'apps', future: 'avenir', easy: 'facile',
    watch: 'regarder', build: 'construire', start: 'commencer', learn: 'apprendre', secret: 'secret',
    zero: 'zéro', upload: 'envoi', offline: 'hors ligne', shift: 'virage',
  },
  de: {
    hello: 'hallo', hi: 'hallo', welcome: 'willkommen', today: 'heute', video: 'Video',
    audio: 'Audio', voice: 'Stimme', privacy: 'Datenschutz', local: 'lokal', browser: 'Browser',
    memory: 'Speicher', fast: 'schnell', free: 'kostenlos', safe: 'sicher', data: 'Daten',
    thanks: 'danke', thank: 'danke', you: 'du', team: 'Team', models: 'Modelle', model: 'Modell',
    running: 'laufen', creative: 'kreativ', apps: 'Apps', future: 'Zukunft', easy: 'einfach',
    watch: 'schau', build: 'bauen', start: 'starten', learn: 'lernen', secret: 'Geheimnis',
    zero: 'null', upload: 'Upload', offline: 'offline', shift: 'Wandel',
  },
  ja: {
    hello: 'こんにちは', hi: 'やあ', welcome: 'ようこそ', today: '今日', video: '動画',
    audio: '音声', voice: '声', privacy: 'プライバシー', local: 'ローカル', browser: 'ブラウザ',
    memory: 'メモリ', fast: '高速', free: '無料', safe: '安全', data: 'データ',
    thanks: 'ありがとう', thank: 'ありがとう', you: 'あなた', team: 'チーム', models: 'モデル', model: 'モデル',
    running: '実行', creative: 'クリエイティブ', apps: 'アプリ', future: '未来', easy: '簡単',
    watch: '視聴', build: '構築', start: '開始', learn: '学ぶ', secret: '秘密',
    zero: 'ゼロ', upload: 'アップロード', offline: 'オフライン', shift: '変化',
  },
  ta: {
    hello: 'வணக்கம்', hi: 'வணக்கம்', welcome: 'வரவேற்கிறோம்', today: 'இன்று', video: 'வீடியோ',
    audio: 'ஆடியோ', voice: 'குரல்', privacy: 'தனியுரிமை', local: 'உள்ளூர்', browser: 'உலாவி',
    memory: 'நினைவகம்', fast: 'வேகமான', free: 'இலவசம்', safe: 'பாதுகாப்பான', data: 'தரவு',
    thanks: 'நன்றி', thank: 'நன்றி', you: 'நீங்கள்', team: 'குழு', models: 'மாடல்கள்', model: 'மாடல்',
    running: 'இயக்குகிறது', creative: 'படைப்பு', apps: 'செயலிகள்', future: 'எதிர்காலம்', easy: 'எளிது',
    watch: 'பார்க்க', build: 'உருவாக்க', start: 'தொடங்க', learn: 'கற்றுக்கொள்ள', secret: 'ரகசியம்',
    zero: 'பூஜ்ஜியம்', upload: 'பதிவேற்றம்', offline: 'ஆஃப்லைன்', shift: 'மாற்றம்',
  },
};

export function translateWithOfflinePhrasebook(text: string, lang: TargetLangCode): string {
  const cleaned = text.trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase().replace(/\s+/g, ' ');
  const exact = PHRASE_MAP[lang][lower];
  if (exact) return exact;

  // Check substring match for known phrases
  for (const [src, dst] of Object.entries(PHRASE_MAP[lang])) {
    const bare = src.replace(/[.!?]+$/, '');
    if (lower.includes(bare)) {
      return dst;
    }
  }

  // Word-level glossary substitution (preserves untranslated technical nouns honestly)
  const dict = WORD_GLOSSARY[lang];
  const translated = cleaned.replace(/[A-Za-z]+/g, (word) => {
    const replacement = dict[word.toLowerCase()];
    return replacement ?? word;
  });

  if (translated === cleaned) {
    const meta = TARGET_LANGUAGES.find((l) => l.code === lang);
    return `[${meta?.nativeName ?? lang}] ${cleaned}`;
  }
  return translated;
}

export function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export function formatVttTime(sec: number): string {
  return formatSrtTime(sec).replace(',', '.');
}

export function buildSrt(segments: { start: number; end: number; text: string }[]): string {
  return segments
    .map((s, i) => `${i + 1}\n${formatSrtTime(s.start)} --> ${formatSrtTime(s.end)}\n${s.text.trim()}`)
    .join('\n\n');
}

export function buildVtt(segments: { start: number; end: number; text: string }[]): string {
  const body = segments
    .map((s, i) => `${i + 1}\n${formatVttTime(s.start)} --> ${formatVttTime(s.end)}\n${s.text.trim()}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

export function computeFittedSpeechRate(sourceText: string, translatedText: string, slotDurationSec: number): number {
  const words = Math.max(1, translatedText.trim().split(/\s+/).length);
  const srcWords = Math.max(1, sourceText.trim().split(/\s+/).length);
  // Rough target speech ~2.4 words/sec adjusted to slot
  const estNaturalSec = Math.max(0.8, words / 2.4);
  const targetRatio = slotDurationSec > 0.4 ? estNaturalSec / slotDurationSec : words / srcWords;
  return Math.round(Math.max(0.7, Math.min(1.65, targetRatio)) * 100) / 100;
}

export function getDemoDubSegments(): Omit<DubSegment, 'translatedText' | 'engine'>[] {
  return [
    { id: 'd1', start: 0, end: 2.8, sourceText: 'Welcome back to Build Local.' },
    {
      id: 'd2',
      start: 2.8,
      end: 6.4,
      sourceText: 'Today we are exploring why WebGPU is changing everyday creative apps.',
    },
    { id: 'd3', start: 6.4, end: 8.6, sourceText: 'Thanks for having me!' },
    {
      id: 'd4',
      start: 8.6,
      end: 12.2,
      sourceText: 'The biggest shift is running models right inside browser memory.',
    },
    { id: 'd5', start: 12.2, end: 14.8, sourceText: 'Nothing ever leaves your laptop.' },
    { id: 'd6', start: 14.8, end: 17.5, sourceText: 'Privacy becomes a built-in guarantee.' },
  ];
}
