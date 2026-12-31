export type DiffOp = 'equal' | 'add' | 'remove';

export interface DiffLine {
  op: DiffOp;
  text: string;
  leftNo: number | null;
  rightNo: number | null;
}

export interface WordToken {
  op: DiffOp;
  text: string;
}

export interface SideBySideRow {
  leftNo: number | null;
  leftText: string;
  leftOp: DiffOp | 'empty';
  leftTokens?: WordToken[];
  rightNo: number | null;
  rightText: string;
  rightOp: DiffOp | 'empty';
  rightTokens?: WordToken[];
}

export interface DiffOptions {
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
}

function normalizeForCompare(line: string, opts: DiffOptions): string {
  let s = line;
  if (opts.ignoreWhitespace) s = s.trim().replace(/\s+/g, ' ');
  if (opts.ignoreCase) s = s.toLowerCase();
  return s;
}

function computeLcsOps<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean): { op: DiffOp; aIdx: number; bIdx: number }[] {
  // Trim identical prefix & suffix for O(1) fast path on large inputs
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && eq(a[prefix], b[prefix])) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    eq(a[a.length - 1 - suffix], b[b.length - 1 - suffix])
  ) {
    suffix++;
  }

  const res: { op: DiffOp; aIdx: number; bIdx: number }[] = [];
  for (let i = 0; i < prefix; i++) res.push({ op: 'equal', aIdx: i, bIdx: i });

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const n = midA.length;
  const m = midB.length;

  // Guard against extreme quadratic allocations (> 600k cells)
  if (n * m > 600_000) {
    for (let i = 0; i < n; i++) res.push({ op: 'remove', aIdx: prefix + i, bIdx: -1 });
    for (let j = 0; j < m; j++) res.push({ op: 'add', aIdx: -1, bIdx: prefix + j });
  } else if (n > 0 || m > 0) {
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (eq(midA[i], midB[j])) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (eq(midA[i], midB[j])) {
        res.push({ op: 'equal', aIdx: prefix + i, bIdx: prefix + j });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        res.push({ op: 'remove', aIdx: prefix + i, bIdx: -1 });
        i++;
      } else {
        res.push({ op: 'add', aIdx: -1, bIdx: prefix + j });
        j++;
      }
    }
    while (i < n) {
      res.push({ op: 'remove', aIdx: prefix + i, bIdx: -1 });
      i++;
    }
    while (j < m) {
      res.push({ op: 'add', aIdx: -1, bIdx: prefix + j });
      j++;
    }
  }

  for (let s = 0; s < suffix; s++) {
    res.push({ op: 'equal', aIdx: a.length - suffix + s, bIdx: b.length - suffix + s });
  }
  return res;
}

export function diffWordTokens(a: string, b: string, opts: DiffOptions = {}): { left: WordToken[]; right: WordToken[] } {
  const split = (s: string) => s.match(/(\s+|[^\s]+)/g) ?? [];
  const ta = split(a);
  const tb = split(b);
  const ops = computeLcsOps(ta, tb, (x, y) => normalizeForCompare(x, opts) === normalizeForCompare(y, opts));

  const left: WordToken[] = [];
  const right: WordToken[] = [];
  for (const step of ops) {
    if (step.op === 'equal') {
      left.push({ op: 'equal', text: ta[step.aIdx] });
      right.push({ op: 'equal', text: tb[step.bIdx] });
    } else if (step.op === 'remove') {
      left.push({ op: 'remove', text: ta[step.aIdx] });
    } else {
      right.push({ op: 'add', text: tb[step.bIdx] });
    }
  }
  return { left, right };
}

export function diffLines(leftText: string, rightText: string, opts: DiffOptions = {}): {
  unified: DiffLine[];
  sideBySide: SideBySideRow[];
  stats: { added: number; removed: number; unchanged: number };
} {
  const a = leftText.replace(/\r\n/g, '\n').split('\n');
  const b = rightText.replace(/\r\n/g, '\n').split('\n');

  const ops = computeLcsOps(a, b, (x, y) => normalizeForCompare(x, opts) === normalizeForCompare(y, opts));

  const unified: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (const step of ops) {
    if (step.op === 'equal') {
      unchanged++;
      unified.push({ op: 'equal', text: b[step.bIdx], leftNo: step.aIdx + 1, rightNo: step.bIdx + 1 });
    } else if (step.op === 'remove') {
      removed++;
      unified.push({ op: 'remove', text: a[step.aIdx], leftNo: step.aIdx + 1, rightNo: null });
    } else {
      added++;
      unified.push({ op: 'add', text: b[step.bIdx], leftNo: null, rightNo: step.bIdx + 1 });
    }
  }

  // Pair consecutive remove/add runs into side-by-side rows with inline word diff
  const sideBySide: SideBySideRow[] = [];
  let i = 0;
  while (i < unified.length) {
    const cur = unified[i];
    if (cur.op === 'equal') {
      sideBySide.push({
        leftNo: cur.leftNo,
        leftText: cur.text,
        leftOp: 'equal',
        rightNo: cur.rightNo,
        rightText: cur.text,
        rightOp: 'equal',
      });
      i++;
      continue;
    }

    const removes: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < unified.length && unified[i].op !== 'equal') {
      if (unified[i].op === 'remove') removes.push(unified[i]);
      else adds.push(unified[i]);
      i++;
    }
    const maxLen = Math.max(removes.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const rem = removes[k];
      const add = adds[k];
      if (rem && add) {
        const wt = diffWordTokens(rem.text, add.text, opts);
        sideBySide.push({
          leftNo: rem.leftNo,
          leftText: rem.text,
          leftOp: 'remove',
          leftTokens: wt.left,
          rightNo: add.rightNo,
          rightText: add.text,
          rightOp: 'add',
          rightTokens: wt.right,
        });
      } else if (rem) {
        sideBySide.push({
          leftNo: rem.leftNo,
          leftText: rem.text,
          leftOp: 'remove',
          rightNo: null,
          rightText: '',
          rightOp: 'empty',
        });
      } else if (add) {
        sideBySide.push({
          leftNo: null,
          leftText: '',
          leftOp: 'empty',
          rightNo: add.rightNo,
          rightText: add.text,
          rightOp: 'add',
        });
      }
    }
  }

  return { unified, sideBySide, stats: { added, removed, unchanged } };
}

export function buildUnifiedPatch(unified: DiffLine[], labelA = 'original.txt', labelB = 'revised.txt'): string {
  const header = [`--- a/${labelA}`, `+++ b/${labelB}`, `@@ -1 +1 @@`];
  const body = unified.map((l) => {
    const prefix = l.op === 'add' ? '+' : l.op === 'remove' ? '-' : ' ';
    return `${prefix}${l.text}`;
  });
  return [...header, ...body].join('\n');
}

export interface ListSetOpsResult {
  union: string[];
  intersection: string[];
  onlyA: string[];
  onlyB: string[];
  symmetricDiff: string[];
  dupesA: string[];
  dupesB: string[];
}

export function computeListSetOps(
  rawA: string,
  rawB: string,
  opts: { trim?: boolean; ignoreCase?: boolean; sortAsc?: boolean } = {}
): ListSetOpsResult {
  const normalize = (s: string) => {
    const t = opts.trim !== false ? s.trim() : s;
    return opts.ignoreCase ? t.toLowerCase() : t;
  };
  const parse = (raw: string) =>
    raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => (opts.trim !== false ? l.trim() : l))
      .filter((l) => l.length > 0);

  const listA = parse(rawA);
  const listB = parse(rawB);

  const countMap = (list: string[]) => {
    const counts = new Map<string, { display: string; count: number }>();
    for (const item of list) {
      const k = normalize(item);
      const existing = counts.get(k);
      if (existing) existing.count++;
      else counts.set(k, { display: item, count: 1 });
    }
    return counts;
  };

  const mapA = countMap(listA);
  const mapB = countMap(listB);

  const unionMap = new Map<string, string>();
  for (const [k, v] of mapA.entries()) unionMap.set(k, v.display);
  for (const [k, v] of mapB.entries()) if (!unionMap.has(k)) unionMap.set(k, v.display);

  const maybeSort = (arr: string[]) =>
    opts.sortAsc ? [...arr].sort((x, y) => x.localeCompare(y)) : arr;

  const intersection: string[] = [];
  const onlyA: string[] = [];
  for (const [k, v] of mapA.entries()) {
    if (mapB.has(k)) intersection.push(v.display);
    else onlyA.push(v.display);
  }
  const onlyB: string[] = [];
  for (const [k, v] of mapB.entries()) {
    if (!mapA.has(k)) onlyB.push(v.display);
  }

  return {
    union: maybeSort(Array.from(unionMap.values())),
    intersection: maybeSort(intersection),
    onlyA: maybeSort(onlyA),
    onlyB: maybeSort(onlyB),
    symmetricDiff: maybeSort([...onlyA, ...onlyB]),
    dupesA: maybeSort(Array.from(mapA.values()).filter((x) => x.count > 1).map((x) => x.display)),
    dupesB: maybeSort(Array.from(mapB.values()).filter((x) => x.count > 1).map((x) => x.display)),
  };
}
