export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu (Old)',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
};

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Computes the official GSTIN mod-36 check digit for the first 14 characters.
 */
export function computeGstinCheckDigit(first14: string): string | null {
  const s = first14.toUpperCase();
  if (s.length !== 14) return null;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const val = GSTIN_CHARS.indexOf(s[i]);
    if (val === -1) return null;
    const factor = i % 2 === 0 ? 1 : 2;
    const prod = val * factor;
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  const rem = sum % 36;
  const checkVal = (36 - rem) % 36;
  return GSTIN_CHARS[checkVal];
}

export function validateGstin(gstin: string): {
  valid: boolean;
  reason?: string;
  stateCode: string;
  stateName: string;
  expectedCheckDigit?: string;
} {
  const clean = gstin.trim().toUpperCase();
  if (!clean) {
    return { valid: false, reason: 'Missing GSTIN', stateCode: '', stateName: 'Unknown' };
  }
  const stateCode = clean.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode] ?? 'Unknown State';
  if (clean.length !== 15) {
    return { valid: false, reason: `Expected 15 chars, got ${clean.length}`, stateCode, stateName };
  }
  if (!GSTIN_REGEX.test(clean)) {
    return { valid: false, reason: 'Invalid GSTIN format', stateCode, stateName };
  }
  if (!GST_STATE_CODES[stateCode]) {
    return { valid: false, reason: `Unknown state code ${stateCode}`, stateCode, stateName };
  }
  const expected = computeGstinCheckDigit(clean.slice(0, 14));
  if (!expected || expected !== clean[14]) {
    return {
      valid: false,
      reason: `Checksum mismatch (expected '${expected ?? '?'}', got '${clean[14]}')`,
      stateCode,
      stateName,
      expectedCheckDigit: expected ?? undefined,
    };
  }
  return { valid: true, stateCode, stateName, expectedCheckDigit: expected };
}

/**
 * Generates a real valid GSTIN string with accurate mod-36 check digit for synthetic demos.
 */
export function makeValidDemoGstin(first14: string): string {
  const clean = first14.toUpperCase().slice(0, 14);
  const check = computeGstinCheckDigit(clean) ?? '0';
  return clean + check;
}

export interface ParsedGstQr {
  format: 'einvoice-jwt' | 'json' | 'eway-kv' | 'raw';
  sellerGstin: string;
  buyerGstin: string;
  docNo: string;
  docTyp: string;
  docDt: string;
  totInvVal: number;
  itemCnt: number;
  mainHsnCode: string;
  irn: string;
  ewayBillNo: string;
  raw: string;
}

function base64UrlDecode(segment: string): string {
  let s = segment.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parses Indian GST e-Invoice Signed QR JWT, plain JSON QR, or e-Way Bill key-value QR payloads.
 */
export function parseGstQrPayload(raw: string): ParsedGstQr {
  const trimmed = raw.trim();

  // 1. e-Invoice JWT (header.payload.signature)
  if (trimmed.split('.').length === 3 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(trimmed)) {
    try {
      const payloadStr = base64UrlDecode(trimmed.split('.')[1]);
      const outer = JSON.parse(payloadStr) as Record<string, unknown>;
      const dataObj =
        typeof outer.data === 'string'
          ? (JSON.parse(outer.data) as Record<string, unknown>)
          : ((outer.data as Record<string, unknown> | undefined) ?? outer);

      return {
        format: 'einvoice-jwt',
        sellerGstin: String(dataObj.SellerGstin ?? dataObj.sellerGstin ?? '').toUpperCase(),
        buyerGstin: String(dataObj.BuyerGstin ?? dataObj.buyerGstin ?? '').toUpperCase(),
        docNo: String(dataObj.DocNo ?? dataObj.docNo ?? ''),
        docTyp: String(dataObj.DocTyp ?? dataObj.docTyp ?? 'INV'),
        docDt: String(dataObj.DocDt ?? dataObj.docDt ?? ''),
        totInvVal: num(dataObj.TotInvVal ?? dataObj.totInvVal),
        itemCnt: Math.max(1, Math.round(num(dataObj.ItemCnt ?? dataObj.itemCnt, 1))),
        mainHsnCode: String(dataObj.MainHsnCode ?? dataObj.mainHsnCode ?? ''),
        irn: String(dataObj.Irn ?? dataObj.irn ?? ''),
        ewayBillNo: String(dataObj.EwbNo ?? dataObj.ewayBillNo ?? ''),
        raw: trimmed,
      };
    } catch {
      /* fall through */
    }
  }

  // 2. Direct JSON payload
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const dataObj = JSON.parse(trimmed) as Record<string, unknown>;
      return {
        format: 'json',
        sellerGstin: String(dataObj.SellerGstin ?? dataObj.sellerGstin ?? dataObj.gstin ?? dataObj.fromGstin ?? '').toUpperCase(),
        buyerGstin: String(dataObj.BuyerGstin ?? dataObj.buyerGstin ?? dataObj.toGstin ?? '').toUpperCase(),
        docNo: String(dataObj.DocNo ?? dataObj.docNo ?? dataObj.invNo ?? ''),
        docTyp: String(dataObj.DocTyp ?? dataObj.docTyp ?? 'INV'),
        docDt: String(dataObj.DocDt ?? dataObj.docDt ?? dataObj.date ?? ''),
        totInvVal: num(dataObj.TotInvVal ?? dataObj.totInvVal ?? dataObj.total ?? dataObj.val),
        itemCnt: Math.max(1, Math.round(num(dataObj.ItemCnt ?? dataObj.itemCnt, 1))),
        mainHsnCode: String(dataObj.MainHsnCode ?? dataObj.hsn ?? ''),
        irn: String(dataObj.Irn ?? dataObj.irn ?? ''),
        ewayBillNo: String(dataObj.EwbNo ?? dataObj.ewbNo ?? dataObj.ewayBillNo ?? ''),
        raw: trimmed,
      };
    } catch {
      /* fall through */
    }
  }

  // 3. Key-Value / Slash-delimited e-Way Bill QR (e.g. "ewbNo/fromGstin/date" or "EWB:123|GSTIN:...")
  if (trimmed.includes('/') && /^\d{12}\/[0-9A-Z]{15}\//i.test(trimmed)) {
    const parts = trimmed.split('/');
    return {
      format: 'eway-kv',
      sellerGstin: (parts[1] ?? '').toUpperCase(),
      buyerGstin: '',
      docNo: `EWB-${parts[0]}`,
      docTyp: 'EWB',
      docDt: parts[2] ?? '',
      totInvVal: num(parts[3] ?? 0),
      itemCnt: 1,
      mainHsnCode: parts[4] ?? '',
      irn: '',
      ewayBillNo: parts[0],
      raw: trimmed,
    };
  }

  if (/[=|;:]/.test(trimmed)) {
    const kv: Record<string, string> = {};
    for (const part of trimmed.split(/[|\n;]+/)) {
      const m = part.match(/^\s*([A-Za-z_ ]+?)\s*[:=]\s*(.+?)\s*$/);
      if (m) kv[m[1].toLowerCase().replace(/\s+/g, '')] = m[2];
    }
    const seller = kv.sellergstin ?? kv.gstin ?? kv.fromgstin ?? kv.supplier ?? '';
    if (seller || kv.ewbno || kv.docno || kv.ewaybill) {
      return {
        format: 'eway-kv',
        sellerGstin: seller.toUpperCase(),
        buyerGstin: (kv.buyergstin ?? kv.togstin ?? kv.buyer ?? '').toUpperCase(),
        docNo: kv.docno ?? kv.invno ?? kv.invoiceno ?? '',
        docTyp: kv.doctyp ?? (kv.ewbno || kv.ewaybill ? 'EWB' : 'INV'),
        docDt: kv.docdt ?? kv.date ?? kv.ewbdate ?? '',
        totInvVal: num(kv.totinvval ?? kv.total ?? kv.amount ?? kv.val),
        itemCnt: Math.max(1, Math.round(num(kv.itemcnt ?? kv.items, 1))),
        mainHsnCode: kv.mainhsncode ?? kv.hsn ?? '',
        irn: kv.irn ?? '',
        ewayBillNo: kv.ewbno ?? kv.ewaybill ?? kv.eway ?? '',
        raw: trimmed,
      };
    }
  }

  return {
    format: 'raw',
    sellerGstin: '',
    buyerGstin: '',
    docNo: '',
    docTyp: 'RAW',
    docDt: '',
    totInvVal: 0,
    itemCnt: 1,
    mainHsnCode: '',
    irn: '',
    ewayBillNo: '',
    raw: trimmed,
  };
}

export function buildGstTaxBreakdown(
  totalInvoiceValue: number,
  gstRatePercent: number,
  sellerGstin: string,
  buyerGstin: string
): {
  isInterstate: boolean;
  supplyType: 'IGST (Inter-state)' | 'CGST+SGST (Intra-state)';
  sellerState: string;
  buyerState: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
} {
  const sCode = sellerGstin.trim().slice(0, 2);
  const bCode = buyerGstin.trim().slice(0, 2);
  const isInterstate = Boolean(sCode && bCode && sCode !== bCode);
  const rate = Math.max(0, gstRatePercent) / 100;
  const taxableValue = Math.round((totalInvoiceValue / (1 + rate)) * 100) / 100;
  const totalTax = Math.round((totalInvoiceValue - taxableValue) * 100) / 100;
  const half = Math.round((totalTax / 2) * 100) / 100;

  return {
    isInterstate,
    supplyType: isInterstate ? 'IGST (Inter-state)' : 'CGST+SGST (Intra-state)',
    sellerState: GST_STATE_CODES[sCode] ?? (sCode || 'Unknown'),
    buyerState: GST_STATE_CODES[bCode] ?? (bCode || 'Unknown'),
    taxableValue,
    cgst: isInterstate ? 0 : half,
    sgst: isInterstate ? 0 : Math.round((totalTax - half) * 100) / 100,
    igst: isInterstate ? totalTax : 0,
    totalTax,
  };
}

export function formatInr(val: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}
