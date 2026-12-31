import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  IndianRupee,
  Mic,
  Package,
  Play,
  Users,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  decodeAudioFile,
  DisposableRegistry,
  drawWaveform,
  DropZone,
  extractIndianEntities,
  generateSampleAudioBuffer,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  StatCard,
  ToolShell,
  transcribeWithWhisperOrFallback,
  useToast,
} from '../../../core';

interface ActionSummary {
  amounts: string[];
  dates: string[];
  parties: string[];
  orders: string[];
  pendingPayments: string[];
  urgency: 'High' | 'Medium' | 'Normal';
  actionItems: string[];
}

const DEMO_TRANSCRIPT =
  'Bhaiya Ramesh ji bol raha hoon Sharma Hardware se. Kal jo 20 bag Ambuja Cement aur 15 box Asian Paints primer bheja tha, uska bill ₹ 42,500 bana tha. Usme se ₹ 20,000 abhi UPI kar diya hai, baaki ₹ 22,500 parso Somwar tak pending rahega. Please urgent mein 10 packet plywood screws aur bhej dena, aur GST bill WhatsApp pe share kar dena.';

function analyzeHinglishTranscript(text: string): ActionSummary {
  const entities = extractIndianEntities(text);

  // Amounts: INR + spoken Hindi units (lakh / hazaar / k / rupaye)
  const extraAmounts =
    text.match(/\b\d+(?:\.\d+)?\s*(?:lakh|lac|hazaar|hazar|crore|cr|rupaye|rupees|rs\.?|k)\b/gi) ?? [];
  const amounts = Array.from(new Set([...entities.amounts, ...extraAmounts]));

  // Dates: English + Hindi relative terms
  const relDates =
    text.match(
      /\b(?:aaj|today|kal|tomorrow|parso|tarso|somwar|mangalwar|budhwar|guruwar|shukrawar|shaniwar|raviwar|monday|tuesday|wednesday|thursday|friday|saturday|sunday|agale hafte|next week|month end|mahine ke end)\b/gi
    ) ?? [];
  const dates = Array.from(new Set([...entities.dates, ...relDates.map((d) => d.trim())]));

  // Party names (ji / from / se / @)
  const partyMatches: string[] = [];
  const jiRx = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:ji|bhai|bhaiya|sir|madam)\b/g;
  let m: RegExpExecArray | null;
  while ((m = jiRx.exec(text)) !== null) partyMatches.push(m[1]);
  const seRx = /\bfrom\s+([A-Z][a-zA-Z&\s]{2,26}?)(?:[.,]|$)|\b([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2}\s+(?:Traders|Hardware|Enterprise|Enterprises|Mart|Store|Stores|Agency|Solutions|LLP|Pvt))\b/g;
  while ((m = seRx.exec(text)) !== null) {
    const val = (m[1] || m[2] || '').trim();
    if (val) partyMatches.push(val);
  }
  const parties = Array.from(new Set(partyMatches));

  // Order quantities (e.g. "20 bag Ambuja Cement", "15 box Asian Paints", "10 packet plywood screws")
  const orderMatches =
    text.match(
      /\b\d+\s*(?:bag|bags|box|boxes|packet|packets|pkt|pcs|piece|pieces|kg|litre|ltr|liter|ton|bundle|bundles|carton|cartons|bottle|bottles|units?)\s+[a-zA-Z0-9\s]{2,28}/gi
    ) ?? [];
  const orders = Array.from(
    new Set(orderMatches.map((o) => o.replace(/\s+(aur|and|bhej|bheja|ka|ki|ke|ko|send|please|tha|hai).*$/i, '').trim()))
  );

  // Pending / payment cues
  const pendingPayments: string[] = [];
  const sentences = text.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const s of sentences) {
    if (/pending|baaki|baki|udhar|balance|due|payment|upi|gpay|paytm|neft|rtgs|paisa|paise|bill/i.test(s)) {
      pendingPayments.push(s);
    }
  }

  // Urgency detection
  const urgency: 'High' | 'Medium' | 'Normal' = /urgent|jaldi|abhi|immediately|asap|turant|zaroori/i.test(text)
    ? 'High'
    : /kal|tomorrow|pending|baaki|reminder|follow\s*up/i.test(text)
      ? 'Medium'
      : 'Normal';

  // Action items extraction
  const actionItems: string[] = [];
  if (orders.length > 0) actionItems.push(`Confirm & dispatch order: ${orders.slice(0, 3).join(', ')}`);
  if (/gst\s*bill|invoice|bill\s+whatsapp|share\s+bill/i.test(text)) {
    actionItems.push('Share GST tax invoice PDF on WhatsApp');
  }
  if (pendingPayments.length > 0 && amounts.length > 0) {
    actionItems.push(`Verify received payment & track pending balance (${amounts.slice(-1)[0]})`);
  }
  if (dates.length > 0) {
    actionItems.push(`Set follow-up reminder for: ${dates.slice(0, 2).join(', ')}`);
  }
  if (actionItems.length === 0 && text.trim()) {
    actionItems.push('Acknowledge message and confirm next delivery / payment step');
  }

  return { amounts, dates, parties, orders, pendingPayments, urgency, actionItems };
}

function generateDrafts(summary: ActionSummary) {
  const party = summary.parties[0] ?? 'Sir';
  const orderText = summary.orders.length > 0 ? summary.orders.join(', ') : 'your requested items';
  const balText = summary.amounts.length > 0 ? summary.amounts[summary.amounts.length - 1] : 'the balance amount';
  const dateText = summary.dates[0] ?? 'the agreed date';

  const english = `Namaste ${party} ji,\n\nThank you for your voice message. We have noted the details:\n• Items: ${orderText}\n• Pending balance noted: ${balText} (expected by ${dateText})\n• We will share the GST invoice on WhatsApp shortly.\n\nPlease confirm if we should proceed with dispatch. Thank you for your business!`;

  const hinglish = `Namaste ${party} ji 🙏\n\nAapka voice note mil gaya. Maine yeh details note kar li hain:\n• Order: ${orderText}\n• Baaki payment: ${balText} (${dateText} tak)\n• GST bill jaldi hi WhatsApp par share kar dunga.\n\nEk baar confirm kar dijiye toh dispatch ready karwa dete hain. Dhanyawaad!`;

  const hindi = `नमस्ते ${party} जी 🙏\n\nआपका वॉइस मैसेज मिल गया। हमने विवरण नोट कर लिया है:\n• ऑर्डर: ${orderText}\n• बकाया राशि: ${balText} (${dateText} तक)\n• जीएसटी बिल शीघ्र ही व्हाट्सएप पर भेज दिया जाएगा।\n\nकृपया पुष्टि करें। धन्यवाद!`;

  return { english, hinglish, hindi };
}

export default function WhatsappVoiceReplyTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const waveRef = useRef<HTMLCanvasElement | null>(null);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [transcript, setTranscript] = useState('');
  const [useWhisper, setUseWhisper] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [engineUsed, setEngineUsed] = useState<'none' | 'whisper' | 'vad-fallback' | 'demo'>('none');

  const [draftEn, setDraftEn] = useState('');
  const [draftHiEn, setDraftHiEn] = useState('');
  const [draftHi, setDraftHi] = useState('');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  useEffect(() => {
    if (audioBuffer && waveRef.current) {
      drawWaveform(waveRef.current, audioBuffer, { color: '#22c55e', background: '#0b1220' });
    }
  }, [audioBuffer]);

  const summary = useMemo(() => analyzeHinglishTranscript(transcript), [transcript]);

  useEffect(() => {
    if (!transcript.trim()) return;
    const d = generateDrafts(summary);
    setDraftEn(d.english);
    setDraftHiEn(d.hinglish);
    setDraftHi(d.hindi);
  }, [summary, transcript]);

  const handleLoadDemo = () => {
    const buf = generateSampleAudioBuffer(5, 16000);
    setAudioBuffer(buf);
    setFileName('demo-sharma-hardware-voice.ogg');
    setAudioUrl(null);
    setTranscript(DEMO_TRANSCRIPT);
    setEngineUsed('demo');
    toast('Loaded demo Hinglish WhatsApp voice note', { kind: 'success' });
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setFileName(file.name);
    if (audioUrl) registryRef.current.revokeObjectURL(audioUrl);
    setAudioUrl(registryRef.current.createObjectURL(file));

    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      setTranscribing(true);
      setProgress(10);
      setStatus(useWhisper ? 'Loading Whisper Tiny Multilingual…' : 'Analyzing speech segments offline…');

      const res = await transcribeWithWhisperOrFallback(buf, {
        multilingual: true,
        useModel: useWhisper,
        onProgress: (info) => {
          setProgress(info.progress);
          setStatus(info.label ?? 'Transcribing…');
        },
      });
      setTranscript(res.text);
      setEngineUsed(res.engine);
      toast(
        res.engine === 'whisper'
          ? 'Transcribed locally with Whisper Multilingual'
          : 'Audio analyzed offline (paste/edit transcript or enable Whisper)',
        { kind: res.engine === 'whisper' ? 'success' : 'info' }
      );
    } catch {
      toast('Could not decode audio file (try .wav/.mp3/.ogg or paste transcript)', { kind: 'error' });
    } finally {
      setTranscribing(false);
    }
  };

  const handleReTranscribe = async () => {
    if (!audioBuffer) return;
    setTranscribing(true);
    setProgress(8);
    setStatus('Running Whisper Tiny (Multilingual) locally…');
    try {
      const res = await transcribeWithWhisperOrFallback(audioBuffer, {
        multilingual: true,
        useModel: true,
        onProgress: (info) => {
          setProgress(info.progress);
          setStatus(info.label ?? 'Transcribing…');
        },
      });
      setTranscript(res.text);
      setEngineUsed(res.engine);
      toast(res.engine === 'whisper' ? 'Whisper transcription complete' : 'Whisper unavailable — used offline VAD fallback', {
        kind: res.engine === 'whisper' ? 'success' : 'warning',
      });
    } finally {
      setTranscribing(false);
    }
  };

  return (
    <ToolShell
      title="WhatsApp Voice Note → Clean Hindi/Hinglish/English Reply"
      description="Turn customer voice notes (.ogg/.opus/.wav/.mp3) or pasted Hinglish transcripts into structured order/payment action items and 3 ready-to-paste WhatsApp replies."
      badge="Hinglish Smart"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTinyMulti]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <SectionCard title="1. Voice Note Input">
            <label className="mb-3 flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={useWhisper}
                onChange={(e) => setUseWhisper(e.target.checked)}
                className="accent-indigo-500"
              />
              <span>Auto-download Whisper Tiny Multilingual (~42 MB, cached locally)</span>
            </label>
            <DropZone
              compact
              accept="audio/*,.ogg,.opus,.wav,.mp3,.m4a"
              onFiles={handleFiles}
              title="Drop WhatsApp voice note (.ogg / .opus / .wav / .mp3)"
              subtitle="Audio stays strictly in browser memory"
            />
            {transcribing && <ProgressBar value={progress} label={status} className="mt-3" />}
            {audioBuffer && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span className="truncate font-medium text-[var(--text-primary)]">{fileName}</span>
                  <span>{audioBuffer.duration.toFixed(1)}s</span>
                </div>
                <canvas ref={waveRef} width={520} height={84} className="w-full rounded-lg border border-[var(--border-subtle)]" />
                <div className="flex items-center justify-between gap-2">
                  {audioUrl ? (
                    <audio controls src={audioUrl} className="h-8 w-full" />
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <Play className="h-3 w-3" /> Synthetic demo waveform
                    </span>
                  )}
                  <ActionButton size="sm" variant="secondary" loading={transcribing} icon={<Mic className="h-3.5 w-3.5" />} onClick={handleReTranscribe}>
                    Run Whisper
                  </ActionButton>
                </div>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="2. Transcript (Paste or Edit Hinglish)"
            subtitle={engineUsed !== 'none' ? `Source: ${engineUsed}` : 'Edit anytime to update replies instantly'}
          >
            <textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={7}
              placeholder="Paste or type voice note transcript in Hindi, Hinglish, or English..."
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs leading-relaxed text-[var(--text-primary)]"
            />
          </SectionCard>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Amounts Found" value={summary.amounts.length} hint={summary.amounts.join(', ') || 'None'} icon={<IndianRupee className="h-4 w-4" />} />
            <StatCard label="Dates / Deadlines" value={summary.dates.length} hint={summary.dates.slice(0, 2).join(', ') || 'None'} icon={<CalendarClock className="h-4 w-4" />} />
            <StatCard label="Orders / Qty" value={summary.orders.length} hint={summary.orders[0]?.slice(0, 22) || 'None'} icon={<Package className="h-4 w-4" />} />
            <StatCard
              label="Urgency"
              value={summary.urgency}
              hint={summary.parties[0] ?? 'General'}
              icon={summary.urgency === 'High' ? <AlertCircle className="h-4 w-4 text-rose-400" /> : <Users className="h-4 w-4" />}
            />
          </div>

          <SectionCard title="Extracted Action Items & Payment Summary">
            {summary.actionItems.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Load the demo sample or paste a transcript to extract structured actions.</p>
            ) : (
              <ul className="space-y-1.5 text-xs text-[var(--text-primary)]">
                {summary.actionItems.map((item, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-[10px] font-bold text-indigo-300">
                      {i + 1}
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <div className="grid gap-3">
            {[
              { title: 'Reply 1 — Polite English', value: draftEn, onChange: setDraftEn },
              { title: 'Reply 2 — Friendly Hinglish', value: draftHiEn, onChange: setDraftHiEn },
              { title: 'Reply 3 — Short Hindi (हिन्दी)', value: draftHi, onChange: setDraftHi },
            ].map((draft) => (
              <SectionCard
                key={draft.title}
                title={draft.title}
                actions={<CopyButton text={draft.value} label="Copy WhatsApp Reply" />}
              >
                <textarea
                  value={draft.value}
                  onChange={(e) => draft.onChange(e.target.value)}
                  rows={4}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
                />
              </SectionCard>
            ))}
          </div>
        </div>
      </div>
    </ToolShell>
  );
}
