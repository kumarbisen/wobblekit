/**
 * Deterministic zero-network sample generators so every one of the 38 tools
 * works immediately out of the box with no external fetches required.
 */

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function generateSampleImage(width = 640, height = 420, label = 'Local AI Studio Sample'): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(width, height);
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#1e1b4b');
  grad.addColorStop(0.5, '#312e81');
  grad.addColorStop(1, '#0f766e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Soft geometric shapes
  ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
  ctx.beginPath();
  ctx.arc(width * 0.78, height * 0.28, Math.min(width, height) * 0.22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(99, 102, 241, 0.35)';
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(width * 0.38, height * 0.48);
  ctx.lineTo(width * 0.74, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(20, 184, 166, 0.4)';
  ctx.beginPath();
  ctx.moveTo(width * 0.35, height);
  ctx.lineTo(width * 0.72, height * 0.42);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  // Foreground badge
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = 'bold 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, width / 2, height * 0.32);

  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  ctx.font = '15px Inter, system-ui, sans-serif';
  ctx.fillText('100% Browser-Local Sample Canvas • Zero Upload', width / 2, height * 0.4);
  return c;
}

export function generatePortraitCanvas(width = 480, height = 600): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(width, height);
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(1, '#0f172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle studio backdrop glow
  const glow = ctx.createRadialGradient(width * 0.5, height * 0.36, 30, width * 0.5, height * 0.36, width * 0.6);
  glow.addColorStop(0, 'rgba(99, 102, 241, 0.4)');
  glow.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Shoulders
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.88, width * 0.36, height * 0.24, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(width * 0.86, height);
  ctx.lineTo(width * 0.14, height);
  ctx.closePath();
  ctx.fill();

  // Collar / Shirt
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(width * 0.42, height * 0.66);
  ctx.lineTo(width * 0.5, height * 0.78);
  ctx.lineTo(width * 0.58, height * 0.66);
  ctx.closePath();
  ctx.fill();

  // Neck
  ctx.fillStyle = '#d6a382';
  ctx.fillRect(width * 0.44, height * 0.55, width * 0.12, height * 0.14);

  // Head
  ctx.fillStyle = '#e0b08f';
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.39, width * 0.18, height * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hair
  ctx.fillStyle = '#1f2937';
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.28, width * 0.19, height * 0.13, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(width * 0.68, height * 0.38);
  ctx.quadraticCurveTo(width * 0.62, height * 0.26, width * 0.5, height * 0.26);
  ctx.quadraticCurveTo(width * 0.38, height * 0.26, width * 0.32, height * 0.38);
  ctx.closePath();
  ctx.fill();

  // Eyes & smile
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(width * 0.43, height * 0.39, 6, 0, Math.PI * 2);
  ctx.arc(width * 0.57, height * 0.39, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#9a5b44';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(width * 0.5, height * 0.44, 24, 0.2 * Math.PI, 0.8 * Math.PI);
  ctx.stroke();

  return c;
}

export function generateReceiptCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(520, 740);
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, 520, 740);

  // Slightly tilted receipt paper for perspective/OCR testing
  ctx.save();
  ctx.translate(260, 370);
  ctx.rotate(-0.03);
  ctx.fillStyle = '#faf8f2';
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 24;
  ctx.fillRect(-190, -310, 380, 620);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BHARAT FRESH MART', 0, -260);
  ctx.font = '13px monospace';
  ctx.fillText('Indiranagar, Bengaluru 560038', 0, -238);
  ctx.fillText('GSTIN: 29ABCDE1234F1Z5', 0, -218);
  ctx.fillText('--------------------------------', 0, -198);

  const items = [
    ['Organic Rice 5kg', '₹ 480.00'],
    ['Cold Pressed Oil 1L', '₹ 320.00'],
    ['Darjeeling Tea 250g', '₹ 245.00'],
    ['Almonds 500g', '₹ 560.00'],
    ['A2 Milk 2L', '₹ 160.00'],
  ];
  ctx.textAlign = 'left';
  let y = -168;
  for (const [name, price] of items) {
    ctx.fillText(name, -165, y);
    ctx.textAlign = 'right';
    ctx.fillText(price, 165, y);
    ctx.textAlign = 'left';
    y += 30;
  }

  ctx.textAlign = 'center';
  ctx.fillText('--------------------------------', 0, y + 6);
  ctx.textAlign = 'left';
  ctx.fillText('Subtotal', -165, y + 36);
  ctx.textAlign = 'right';
  ctx.fillText('₹ 1,765.00', 165, y + 36);
  ctx.textAlign = 'left';
  ctx.fillText('CGST (2.5%)', -165, y + 62);
  ctx.textAlign = 'right';
  ctx.fillText('₹ 44.13', 165, y + 62);
  ctx.textAlign = 'left';
  ctx.fillText('SGST (2.5%)', -165, y + 88);
  ctx.textAlign = 'right';
  ctx.fillText('₹ 44.13', 165, y + 88);

  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('TOTAL PAID (UPI)', -165, y + 128);
  ctx.textAlign = 'right';
  ctx.fillText('₹ 1,853.26', 165, y + 128);

  ctx.font = '12px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('Date: 28/12/2026  Txn: UPI4928172', 0, y + 178);
  ctx.fillText('UPI: mart@okicici', 0, y + 198);
  ctx.fillText('Thank you! Visit again.', 0, y + 236);
  ctx.restore();
  return c;
}

export function generateGstInvoiceCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(800, 1020);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 800, 1020);

  ctx.fillStyle = '#1e1b4b';
  ctx.fillRect(0, 0, 800, 110);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px Inter, system-ui, sans-serif';
  ctx.fillText('TAX INVOICE (GST)', 42, 54);
  ctx.font = '14px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#c7d2fe';
  ctx.fillText('Invoice No: INV-2026-0412   |   Date: 28-12-2026', 42, 82);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px Inter, system-ui, sans-serif';
  ctx.fillText('Supplier: Kaveri Tech Solutions Pvt Ltd', 42, 154);
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('GSTIN: 29AABCK1234M1Z2  |  Bengaluru, Karnataka (29)', 42, 176);
  ctx.fillText('Bank: HDFC0001234  |  UPI: kaveritech@okhdfcbank', 42, 196);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px Inter, system-ui, sans-serif';
  ctx.fillText('Bill To: Deccan Retail Ventures LLP', 42, 240);
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('GSTIN: 27AAACD9876K1Z8  |  Pune, Maharashtra (27)', 42, 262);

  // Table header
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(42, 300, 716, 40);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 13px Inter, system-ui, sans-serif';
  ctx.fillText('Description', 56, 325);
  ctx.fillText('HSN/SAC', 370, 325);
  ctx.fillText('Qty', 475, 325);
  ctx.fillText('Rate (₹)', 540, 325);
  ctx.fillText('Amount (₹)', 650, 325);

  const rows = [
    ['Cloud Architecture Advisory', '998314', '2', '45,000.00', '90,000.00'],
    ['WebGPU Inference Pipeline', '998313', '1', '65,000.00', '65,000.00'],
    ['Security & Privacy Audit', '998316', '1', '30,000.00', '30,000.00'],
  ];
  ctx.font = '13px Inter, system-ui, sans-serif';
  let y = 374;
  for (const r of rows) {
    ctx.fillStyle = '#1e293b';
    ctx.fillText(r[0], 56, y);
    ctx.fillText(r[1], 370, y);
    ctx.fillText(r[2], 475, y);
    ctx.fillText(r[3], 540, y);
    ctx.fillText(r[4], 650, y);
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(42, y + 18);
    ctx.lineTo(758, y + 18);
    ctx.stroke();
    y += 50;
  }

  ctx.fillStyle = '#334155';
  ctx.font = '14px Inter, system-ui, sans-serif';
  ctx.fillText('Taxable Value:', 490, 580);
  ctx.fillText('₹ 1,85,000.00', 640, 580);
  ctx.fillText('IGST @ 18%:', 490, 610);
  ctx.fillText('₹ 33,300.00', 640, 610);

  ctx.fillStyle = '#1e1b4b';
  ctx.fillRect(470, 636, 288, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 16px Inter, system-ui, sans-serif';
  ctx.fillText('Total: ₹ 2,18,300.00', 500, 666);

  ctx.fillStyle = '#475569';
  ctx.font = '12px Inter, system-ui, sans-serif';
  ctx.fillText('Amount in words: Rupees Two Lakh Eighteen Thousand Three Hundred Only', 42, 730);
  ctx.fillText('PAN: AABCK1234M  |  Contact: accounts@kaveritech.in  |  +91 9845012345', 42, 760);
  return c;
}

export function generateIdCardCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(640, 400);
  const bg = ctx.createLinearGradient(0, 0, 640, 400);
  bg.addColorStop(0, '#f8fafc');
  bg.addColorStop(1, '#e0e7ff');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 640, 400);

  ctx.fillStyle = '#312e81';
  ctx.fillRect(0, 0, 640, 68);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px Inter, system-ui, sans-serif';
  ctx.fillText('DEMO IDENTITY CARD (SAMPLE — NOT REAL)', 28, 42);

  // Avatar box
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(32, 98, 130, 160);
  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.arc(97, 152, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(97, 238, 48, Math.PI, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px Inter, system-ui, sans-serif';
  ctx.fillText('Aarav Sharma', 190, 126);
  ctx.font = '15px monospace';
  ctx.fillStyle = '#334155';
  ctx.fillText('ID:  4821 7390 6124', 190, 166);
  ctx.fillText('PAN: ABCDE1234F', 190, 198);
  ctx.fillText('DOB: 14/08/1994', 190, 230);
  ctx.fillText('PH:  +91 9876543210', 190, 262);
  ctx.fillText('MAIL: aarav.demo@example.in', 190, 294);

  ctx.fillStyle = '#475569';
  ctx.font = '12px Inter, system-ui, sans-serif';
  ctx.fillText('Synthetic test fixture generated locally for redaction & OCR verification.', 32, 368);
  return c;
}

export function generateUiMockupCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(760, 480);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 760, 480);

  // Header nav
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 760, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px Inter, system-ui, sans-serif';
  ctx.fillText('Acme Studio', 28, 34);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillText('Dashboard    Analytics    Billing    Settings', 180, 34);

  // Cards
  const colors = ['#4f46e5', '#0d9488', '#d97706'];
  const titles = ['Active Users', 'Conversion', 'Revenue'];
  const vals = ['12,480', '4.82%', '₹ 8.4L'];
  for (let i = 0; i < 3; i++) {
    const x = 28 + i * 240;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.fillRect(x, 84, 220, 120);
    ctx.strokeRect(x, 84, 220, 120);
    ctx.fillStyle = colors[i];
    ctx.fillRect(x, 84, 220, 6);
    ctx.fillStyle = '#64748b';
    ctx.font = '13px Inter, system-ui, sans-serif';
    ctx.fillText(titles[i], x + 20, 124);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px Inter, system-ui, sans-serif';
    ctx.fillText(vals[i], x + 20, 168);
  }

  // Primary panel
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(28, 228, 704, 220);
  ctx.strokeRect(28, 228, 704, 220);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 16px Inter, system-ui, sans-serif';
  ctx.fillText('Weekly Throughput', 52, 264);

  // Bar chart
  const bars = [42, 68, 54, 88, 76, 95, 62];
  for (let i = 0; i < bars.length; i++) {
    const bx = 68 + i * 90;
    const bh = bars[i] * 1.3;
    ctx.fillStyle = i === 5 ? '#4f46e5' : '#cbd5e1';
    ctx.fillRect(bx, 412 - bh, 48, bh);
  }

  // CTA button
  ctx.fillStyle = '#4f46e5';
  ctx.fillRect(580, 242, 126, 36);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px Inter, system-ui, sans-serif';
  ctx.fillText('Export Report', 598, 265);
  return c;
}

export function generateTextureCanvas(size = 512): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const wave =
        Math.sin(nx * Math.PI * 10) * Math.cos(ny * Math.PI * 10) * 0.5 +
        Math.sin((nx + ny) * Math.PI * 6) * 0.3 +
        Math.cos((nx - ny) * Math.PI * 18) * 0.2;
      const grain = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const n = (grain - Math.floor(grain)) * 18;
      const v = Math.max(0, Math.min(255, Math.round(122 + wave * 68 + n)));
      const i = (y * size + x) * 4;
      d[i] = Math.min(255, v + 14);
      d[i + 1] = v;
      d[i + 2] = Math.max(0, v - 18);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function generateSampleAudioBuffer(durationSec = 6, sampleRate = 44100): AudioBuffer {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const len = Math.floor(durationSec * sampleRate);
  const buffer = ctx.createBuffer(1, len, sampleRate);
  const data = buffer.getChannelData(0);
  void ctx.close().catch(() => undefined);

  // Rhythmic synth pulse at 120 BPM with pauses (good for beat detection & VAD)
  const beatDur = 0.5;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const inPause = (t > 1.7 && t < 2.4) || (t > 4.1 && t < 4.8);
    if (inPause) {
      data[i] = (Math.sin(t * 2345) * 0.004); // tiny noise floor
      continue;
    }
    const beatPhase = (t % beatDur) / beatDur;
    const env = Math.exp(-beatPhase * 7);
    const freq = t < 3 ? 110 : 146.83;
    const kick = Math.sin(2 * Math.PI * (freq * (1 + 1.5 * Math.exp(-beatPhase * 22))) * beatPhase * beatDur);
    const tone = 0.35 * Math.sin(2 * Math.PI * (t < 3 ? 440 : 523.25) * t) * Math.exp(-beatPhase * 4);
    data[i] = Math.max(-0.95, Math.min(0.95, kick * env * 0.65 + tone + (Math.random() * 2 - 1) * 0.01));
  }
  return buffer;
}

export function generateSampleBankTransactions(): {
  date: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
  category: string;
}[] {
  return [
    { date: '2026-12-01', description: 'UPI/433519/SWIGGY BANGALORE/swiggy@icici', debit: 485, credit: 0, balance: 84515, category: 'Food' },
    { date: '2026-12-02', description: 'NEFT CR-INFOSYS SALARY DEC 2026', debit: 0, credit: 145000, balance: 229515, category: 'Salary' },
    { date: '2026-12-03', description: 'UPI/433812/BIGBASKET GROCERIES', debit: 2340, credit: 0, balance: 227175, category: 'Groceries' },
    { date: '2026-12-04', description: 'ACH DEBIT HDFC HOME LOAN EMI', debit: 38500, credit: 0, balance: 188675, category: 'Loan/EMI' },
    { date: '2026-12-05', description: 'UPI/434001/BESCOM ELECTRICITY BILL', debit: 1920, credit: 0, balance: 186755, category: 'Utilities' },
    { date: '2026-12-07', description: 'UPI/434210/INDIGO AIRLINES 6E-204', debit: 6840, credit: 0, balance: 179915, category: 'Travel' },
    { date: '2026-12-08', description: 'UPI/434389/AMAZON PAY INDIA', debit: 3299, credit: 0, balance: 176616, category: 'Shopping' },
    { date: '2026-12-10', description: 'UPI/434510/ZOMATO ORDER #9821', debit: 640, credit: 0, balance: 175976, category: 'Food' },
    { date: '2026-12-12', description: 'SIP AUTOPAY NIFTY 50 INDEX FUND', debit: 25000, credit: 0, balance: 150976, category: 'Investment' },
    { date: '2026-12-15', description: 'UPI/434822/APOLLO PHARMACY', debit: 815, credit: 0, balance: 150161, category: 'Health' },
    { date: '2026-12-18', description: 'IMPS CR-FREELANCE DESIGN INVOICE', debit: 0, credit: 22000, balance: 172161, category: 'Income' },
    { date: '2026-12-21', description: 'UPI/435100/NETFLIX SUBSCRIPTION', debit: 649, credit: 0, balance: 171512, category: 'Entertainment' },
  ];
}

export function generateSampleWhatsAppChat(): string {
  return `[12/12/2026, 09:15] Priya: Good morning team! Did we finalize the Q4 launch checklist?
[12/12/2026, 09:17] Rohan: Almost! Still waiting on the GST invoice draft from accounts.
[12/12/2026, 09:20] Ananya: I'll share the revised pricing sheet by 2 PM today.
[12/12/2026, 09:24] Priya: Awesome, thank you! Also remember to test the mobile build on low-RAM Android.
[12/12/2026, 09:28] Rohan: Good catch — I ran the benchmark yesterday, WebGPU cut latency by 4x.
[12/12/2026, 11:05] Vikram: Hey folks, client asked if data leaves the browser. Confirmed zero server uploads!
[12/12/2026, 11:09] Priya: That's our biggest differentiator. Let's put a privacy badge in the hero.
[12/12/2026, 14:02] Ananya: Shared the pricing sheet in the drive. Let's review on tomorrow's 10 AM call.`;
}

export function generateSampleGeoCsv(): string {
  return `city,state,lat,lng,orders,revenue_inr
Bengaluru,Karnataka,12.9716,77.5946,1420,2840000
Mumbai,Maharashtra,19.0760,72.8777,1680,3510000
New Delhi,Delhi,28.6139,77.2090,1290,2640000
Hyderabad,Telangana,17.3850,78.4867,980,1920000
Chennai,Tamil Nadu,13.0827,80.2707,860,1710000
Pune,Maharashtra,18.5204,73.8567,790,1540000
Kolkata,West Bengal,22.5726,88.3639,650,1210000
Ahmedabad,Gujarat,23.0225,72.5714,540,1080000
Jaipur,Rajasthan,26.9124,75.7873,410,790000
Kochi,Kerala,9.9312,76.2673,360,740000`;
}

export function generateSampleCodebaseFiles(): { path: string; content: string }[] {
  return [
    {
      path: 'src/auth.ts',
      content: `export interface Session {\n  userId: string;\n  role: 'admin' | 'member';\n  expiresAt: number;\n}\n\nexport function isSessionValid(s: Session | null): boolean {\n  if (!s) return false;\n  return s.expiresAt > Date.now();\n}\n`,
    },
    {
      path: 'src/api/billing.ts',
      content: `export function calculateGst(amount: number, rate = 18): { base: number; gst: number; total: number } {\n  const gst = Math.round(amount * (rate / 100) * 100) / 100;\n  return { base: amount, gst, total: amount + gst };\n}\n`,
    },
    {
      path: 'src/utils/retry.ts',
      content: `export async function retry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {\n  let lastErr: unknown;\n  for (let i = 0; i < attempts; i++) {\n    try { return await fn(); } catch (e) { lastErr = e; }\n  }\n  throw lastErr;\n}\n`,
    },
  ];
}

export function generateSampleNotesText(): string {
  return `Project Apollo — Product Strategy & Privacy Review (Dec 2026)

Executive Summary:
Our customers increasingly reject cloud SaaS tools that upload sensitive PDFs, Aadhaar/PAN scans, or bank statements to third-party servers. Moving inference to browser RAM with WebGPU acceleration enables zero-trust privacy, zero server GPU costs, and instant offline execution.

Action Items:
1. Finalize quantized model caching in OPFS with automatic IndexedDB fallback.
2. Benchmark Whisper Tiny EN/Multilingual on 8 GB laptops without dedicated GPUs.
3. Add deterministic offline fallbacks for every single tool so first-time users never hit a wall.
4. Prepare GST-compliant invoice export templates and Indian numbering formatter.

Risks & Mitigations:
- Large models (>150 MB) may pressure tab RAM on mobile browsers. Mitigation: lazy dynamic imports + explicit Dispose buttons + RAM pill indicator.
- Safari WebGPU codec differences. Mitigation: MediaRecorder codec negotiation with MP4/H.264 preference and WebM fallback.`;
}

export function generateSamplePodcastScript(): string {
  return `00:00:00,000 --> 00:00:05,500
Host: Welcome back to Build Local. Today we're exploring why WebGPU is changing everyday creative apps.

00:00:05,500 --> 00:00:12,000
Guest: Thanks for having me! The biggest shift is running 40 MB quantized models right inside browser memory with zero API keys.

00:00:12,000 --> 00:00:18,500
Host: And because nothing ever leaves the user's laptop, privacy becomes a built-in guarantee instead of a legal promise.

00:00:18,500 --> 00:00:25,000
Guest: Exactly. Combine OPFS caching with Web Workers and the UX feels just as fast as a native desktop studio.`;
}
