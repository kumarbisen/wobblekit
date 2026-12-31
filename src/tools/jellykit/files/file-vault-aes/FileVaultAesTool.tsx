import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DisposableRegistry,
  downloadBlob,
  DropZone,
  formatBytes,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../../core';
import {
  decryptVaultToFile,
  encryptFileToVault,
  evaluatePasswordStrength,
  generateStrongPassword,
  parseVaultHeader,
  sha256Hex,
  type DecryptResult,
  type EncryptResult,
  type ParsedVaultHeader,
} from './vaultCrypto';

type VaultTab = 'encrypt' | 'decrypt';

export default function FileVaultAesTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());

  const [tab, setTab] = useState<VaultTab>('encrypt');

  // Encrypt state
  const [encFile, setEncFile] = useState<File | null>(null);
  const [encPassword, setEncPassword] = useState('');
  const [encConfirm, setEncConfirm] = useState('');
  const [showEncPw, setShowEncPw] = useState(false);
  const [encrypting, setEncrypting] = useState(false);
  const [encResult, setEncResult] = useState<EncryptResult | null>(null);

  // Decrypt state
  const [decFile, setDecFile] = useState<Blob | null>(null);
  const [decFileName, setDecFileName] = useState('');
  const [decHeader, setDecHeader] = useState<ParsedVaultHeader | null>(null);
  const [decPassword, setDecPassword] = useState('');
  const [showDecPw, setShowDecPw] = useState(false);
  const [decrypting, setDecrypting] = useState(false);
  const [decResult, setDecResult] = useState<DecryptResult | null>(null);
  const [decTextPreview, setDecTextPreview] = useState<string | null>(null);
  const [decImageUrl, setDecImageUrl] = useState<string | null>(null);

  // Round-trip status
  const [roundTripReport, setRoundTripReport] = useState<{
    filename: string;
    plainSha: string;
    decSha: string;
    matched: boolean;
    bytes: number;
  } | null>(null);

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const strength = useMemo(() => evaluatePasswordStrength(encPassword), [encPassword]);

  const clearDecPreviews = () => {
    if (decImageUrl) registryRef.current.revokeObjectURL(decImageUrl);
    setDecImageUrl(null);
    setDecTextPreview(null);
  };

  const handleLoadVaultFile = async (blob: Blob, name: string) => {
    clearDecPreviews();
    setDecResult(null);
    setDecFile(blob);
    setDecFileName(name);
    try {
      const header = parseVaultHeader(await blob.arrayBuffer());
      setDecHeader(header);
      toast(`Loaded ${name}`, { description: `PBKDF2 ${header.iterations.toLocaleString()} iterations`, kind: 'success' });
    } catch (err) {
      setDecHeader(null);
      toast('Invalid .wkenc header', {
        description: err instanceof Error ? err.message : 'Not a recognized container',
        kind: 'warning',
      });
    }
  };

  const handleEncrypt = async () => {
    if (!encFile) {
      toast('Select a file to encrypt', { kind: 'warning' });
      return;
    }
    if (!encPassword) {
      toast('Enter an encryption password', { kind: 'warning' });
      return;
    }
    if (encConfirm && encPassword !== encConfirm) {
      toast('Passwords do not match', { kind: 'error' });
      return;
    }
    setEncrypting(true);
    try {
      const res = await encryptFileToVault(encFile, encFile.name, encPassword);
      setEncResult(res);
      downloadBlob(res.blob, res.filename);
      toast(`Encrypted → ${res.filename}`, {
        description: 'AES-256-GCM + PBKDF2-SHA256 (250k rounds)',
        kind: 'success',
      });
    } catch (err) {
      toast('Encryption failed', {
        description: err instanceof Error ? err.message : 'Web Crypto error',
        kind: 'error',
      });
    } finally {
      setEncrypting(false);
    }
  };

  const handleDecrypt = async () => {
    if (!decFile || !decPassword) {
      toast('Select a .wkenc file and enter the password', { kind: 'warning' });
      return;
    }
    setDecrypting(true);
    clearDecPreviews();
    try {
      const res = await decryptVaultToFile(decFile, decPassword);
      setDecResult(res);
      if (res.metadata.type.startsWith('image/')) {
        setDecImageUrl(registryRef.current.createObjectURL(res.blob));
      } else if (
        res.metadata.type.startsWith('text/') ||
        /\.(txt|md|json|csv|xml|svg|js|ts)$/i.test(res.metadata.name)
      ) {
        const text = await res.blob.text();
        setDecTextPreview(text.slice(0, 12000));
      }
      toast(`Decrypted ${res.metadata.name}`, {
        description: 'GCM auth tag verified — file is intact.',
        kind: 'success',
      });
    } catch (err) {
      setDecResult(null);
      toast('Decryption rejected', {
        description: err instanceof Error ? err.message : 'Wrong password or tampered file',
        kind: 'error',
      });
    } finally {
      setDecrypting(false);
    }
  };

  const handleDemoRoundTrip = async () => {
    setEncrypting(true);
    setRoundTripReport(null);
    clearDecPreviews();
    try {
      const sampleText = `CONFIDENTIAL TEST REPORT — wobblekit File Vault\nGenerated: ${new Date().toISOString()}\nPayload: Zero-knowledge AES-256-GCM round-trip verification.\n`;
      const demoBlob = new Blob([sampleText], { type: 'text/plain' });
      const demoPw = generateStrongPassword(20);
      const plainSha = await sha256Hex(demoBlob);

      const encrypted = await encryptFileToVault(demoBlob, 'secret-report.txt', demoPw);
      setEncResult(encrypted);
      setEncPassword(demoPw);
      setEncConfirm(demoPw);

      const decrypted = await decryptVaultToFile(encrypted.blob, demoPw);
      const decSha = await sha256Hex(decrypted.blob);

      setDecFile(encrypted.blob);
      setDecFileName(encrypted.filename);
      setDecHeader(encrypted.header);
      setDecPassword(demoPw);
      setDecResult(decrypted);
      setDecTextPreview(await decrypted.blob.text());

      setRoundTripReport({
        filename: encrypted.filename,
        plainSha,
        decSha,
        matched: plainSha === decSha,
        bytes: encrypted.encryptedBytes,
      });
      toast('Round-trip encryption & SHA-256 verified', {
        description: `${encrypted.filename} decrypted with 100% integrity.`,
        kind: 'success',
      });
    } catch (err) {
      toast('Round-trip demo failed', {
        description: err instanceof Error ? err.message : 'Web Crypto error',
        kind: 'error',
      });
    } finally {
      setEncrypting(false);
    }
  };

  return (
    <ToolShell
      title="AES-256-GCM File Encryptor & Decryptor"
      description="Zero-knowledge browser encryption using Web Crypto PBKDF2-SHA256 (250k iterations) + AES-256-GCM with authenticated headers and encrypted filename/MIME metadata inside portable .wkenc containers."
      badge="Files #57"
      worksOfflineInstant
      onLoadSample={handleDemoRoundTrip}
      sampleLabel="Demo Round-Trip Test"
    >
      {roundTripReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--text-primary)]" />
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                Encrypt → Decrypt round-trip {roundTripReport.matched ? 'PASSED' : 'FAILED'}
              </div>
              <div className="font-mono text-[10px] text-[var(--text-muted)]">
                SHA-256: {roundTripReport.plainSha.slice(0, 24)}… · {formatBytes(roundTripReport.bytes)}
              </div>
            </div>
          </div>
          <ActionButton variant="secondary" size="sm" onClick={() => setTab('decrypt')}>
            View Decrypted Output
          </ActionButton>
        </div>
      )}

      <Tabs<VaultTab>
        tabs={[
          { id: 'encrypt', label: 'Encrypt File' },
          { id: 'decrypt', label: 'Decrypt .wkenc' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'encrypt' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="1. Select File & Passphrase">
            <div className="space-y-4">
              <DropZone
                compact={Boolean(encFile)}
                onFiles={(files) => {
                  if (files[0]) {
                    setEncFile(files[0]);
                    setEncResult(null);
                  }
                }}
                title={encFile ? `${encFile.name} (${formatBytes(encFile.size)})` : 'Drop ANY file to encrypt locally'}
                subtitle="Filename, MIME type & bytes are encrypted inside the GCM payload"
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Passphrase</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const pw = generateStrongPassword(24);
                        setEncPassword(pw);
                        setEncConfirm(pw);
                        setShowEncPw(true);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)] underline-offset-2 hover:underline cursor-pointer"
                    >
                      <KeyRound className="h-3 w-3" /> Generate Strong
                    </button>
                    {encPassword && <CopyButton text={encPassword} label="Copy" className="!py-0.5 !px-2 !text-[10px]" />}
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2">
                  <input
                    type={showEncPw ? 'text' : 'password'}
                    value={encPassword}
                    onChange={(e) => setEncPassword(e.target.value)}
                    placeholder="Enter a strong passphrase..."
                    className="w-full bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEncPw((v) => !v)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showEncPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {/* Strength meter */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                    <span>Strength: <strong className="text-[var(--text-primary)]">{strength.label}</strong></span>
                    <span className="font-mono">~{strength.entropyBits} bits entropy</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all"
                      style={{ width: `${strength.score}%`, opacity: 0.45 + (strength.score / 100) * 0.55 }}
                    />
                  </div>
                </div>

                <input
                  type={showEncPw ? 'text' : 'password'}
                  value={encConfirm}
                  onChange={(e) => setEncConfirm(e.target.value)}
                  placeholder="Confirm passphrase (optional)"
                  className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </div>

              <ActionButton
                variant="primary"
                className="w-full"
                loading={encrypting}
                disabled={!encFile || !encPassword}
                icon={<Lock className="h-4 w-4" />}
                onClick={handleEncrypt}
              >
                Encrypt & Download .wkenc
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard title="2. Container Spec & Result" subtitle="Authenticated binary layout (no metadata leaks)">
            {!encResult ? (
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs text-[var(--text-secondary)]">
                <div className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">.wkenc Binary Format v1</div>
                <ul className="space-y-1.5 font-mono text-[11px]">
                  <li>• 00..07: Magic "WKENC1\0\0"</li>
                  <li>• 08..09: Version (1) + Flags (0)</li>
                  <li>• 10..13: PBKDF2-SHA256 rounds (250,000)</li>
                  <li>• 14..29: Random 16-byte salt</li>
                  <li>• 30..41: Random 12-byte GCM IV</li>
                  <li>• 42..end: AES-256-GCM(metadata+file) + 128b tag</li>
                </ul>
                <p className="text-[11px] text-[var(--text-muted)]">
                  The entire 42-byte header is bound as AES-GCM Additional Authenticated Data (AAD), so even 1 flipped header bit fails verification.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <StatCard label="Original" value={formatBytes(encResult.plainBytes)} />
                  <StatCard label="Encrypted" value={formatBytes(encResult.encryptedBytes)} hint="+$ header & tag" />
                </div>
                <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[10px] text-[var(--text-secondary)]">
                  <div>file: <span className="text-[var(--text-primary)]">{encResult.filename}</span></div>
                  <div>kdf: PBKDF2-SHA256 ({encResult.header.iterations.toLocaleString()} rounds)</div>
                  <div className="break-all">salt: {encResult.header.saltHex}</div>
                  <div className="break-all">iv: {encResult.header.ivHex}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    variant="primary"
                    size="sm"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => downloadBlob(encResult.blob, encResult.filename)}
                  >
                    Download .wkenc
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void handleLoadVaultFile(encResult.blob, encResult.filename);
                      setTab('decrypt');
                    }}
                  >
                    Send to Decrypt Tab
                  </ActionButton>
                </div>
              </div>
            )}
          </SectionCard>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="1. Open .wkenc Container">
            <div className="space-y-4">
              <DropZone
                compact={Boolean(decFile)}
                onFiles={(files) => {
                  if (files[0]) void handleLoadVaultFile(files[0], files[0].name);
                }}
                title={decFile ? `${decFileName} (${formatBytes(decFile.size)})` : 'Drop a .wkenc encrypted file'}
                subtitle="Verifies magic header + AES-GCM authentication tag"
              />

              {decHeader && (
                <div className="space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[10px] text-[var(--text-secondary)]">
                  <div className="flex items-center gap-1.5 font-sans text-xs font-semibold text-[var(--text-primary)]">
                    <ShieldCheck className="h-3.5 w-3.5" /> Valid WKENC v{decHeader.version} Header
                  </div>
                  <div>iterations: {decHeader.iterations.toLocaleString()}</div>
                  <div>ciphertext: {formatBytes(decHeader.ciphertextBytes)}</div>
                  <div className="break-all">salt: {decHeader.saltHex}</div>
                  <div className="break-all">iv: {decHeader.ivHex}</div>
                </div>
              )}

              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2">
                <input
                  type={showDecPw ? 'text' : 'password'}
                  value={decPassword}
                  onChange={(e) => setDecPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleDecrypt()}
                  placeholder="Enter passphrase to decrypt..."
                  className="w-full bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowDecPw((v) => !v)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showDecPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              <ActionButton
                variant="primary"
                className="w-full"
                loading={decrypting}
                disabled={!decFile || !decPassword}
                icon={<Unlock className="h-4 w-4" />}
                onClick={handleDecrypt}
              >
                Verify & Decrypt File
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard title="2. Recovered Output">
            {!decResult ? (
              <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                Recovered filename, MIME type, preview & download appear here after GCM verification succeeds.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs">
                  <div className="font-semibold text-[var(--text-primary)]">{decResult.metadata.name}</div>
                  <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {decResult.metadata.type} · {formatBytes(decResult.metadata.size)} · Encrypted{' '}
                    {new Date(decResult.metadata.createdAt).toLocaleString()}
                  </div>
                </div>

                {decImageUrl && (
                  <div className="flex justify-center rounded-xl border border-[var(--border-subtle)] p-3 studio-checkerboard">
                    <img src={decImageUrl} alt={decResult.metadata.name} className="max-h-56 rounded object-contain" />
                  </div>
                )}

                {decTextPreview !== null && (
                  <pre className="max-h-56 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)] studio-scrollbar">
                    <code>{decTextPreview}</code>
                  </pre>
                )}

                <ActionButton
                  variant="primary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadBlob(decResult.blob, decResult.metadata.name)}
                >
                  Download {decResult.metadata.name}
                </ActionButton>
              </div>
            )}
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
