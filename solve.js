// solve.js: a faster drop-in for makefun-diff 1.0.0's diffPatch, same patch for every input.
// Lines are interned to integer ids, Myers's greedy search runs over Int32Arrays with the same tie-break
// (furthest into the old text, deletion on a tie, no edge pruning), and the edit script is rebuilt by backtracking
// a saved trace of each step's frontier instead of keeping a linked path per diagonal.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const NONE = 0x3fffffff; // an unreachable diagonal (jsdiff's undefined path): past every end, so no bound admits it

/** Splits a text into lines, each keeping its "\n"; a last line without one is kept as is. */
function splitLines(text) {
  const lines = [];
  let start = 0;
  const len = text.length;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(text.slice(start));
      break;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}

/**
 * Integer ids for the lines of a and b between lo and the two his, equal lines sharing an id. Each array ends in a
 * sentinel (-1 after a's lines, -2 after b's) that matches nothing, so a snake stops at either end unchecked.
 */
function internLines(a, aLo, aHi, b, bLo, bHi) {
  const ids = new Map();
  const ia = new Int32Array(aHi - aLo + 1);
  const ib = new Int32Array(bHi - bLo + 1);
  ia[aHi - aLo] = -1;
  ib[bHi - bLo] = -2;
  let next = 0;
  for (let i = aLo; i < aHi; i++) {
    let id = ids.get(a[i]);
    if (id === undefined) { id = next++; ids.set(a[i], id); }
    ia[i - aLo] = id;
  }
  for (let i = bLo; i < bHi; i++) {
    let id = ids.get(b[i]);
    if (id === undefined) { id = next++; ids.set(b[i], id); }
    ib[i - bLo] = id;
  }
  return [ia, ib];
}

/**
 * Myers's search over id arrays. Returns the edit ops as a Uint8Array (0 keep, 1 delete, 2 insert) in order.
 * x is jsdiff's oldPos (last old line consumed, -1 for none); diagonal k = x - y.
 */
// The trace is one flat Int32Array: row d (the frontier after d edits) holds the d + 1 diagonals k = -d, -d + 2,
// ..., d, starting at d * (d + 1) / 2, diagonal k at (k + d) / 2. Each step reads row d - 1 and writes row d, so no
// frontier is ever copied.
let traceBuf = new Int32Array(1 << 22);

const rowStart = (d) => (d * (d + 1)) / 2;

function ensureRows(d) {
  const need = rowStart(d + 1);
  if (need <= traceBuf.length) return;
  let size = traceBuf.length;
  while (size < need) size *= 2;
  const bigger = new Int32Array(size);
  bigger.set(traceBuf);
  traceBuf = bigger;
}

/** Row d - 1's value on diagonal k, NONE outside the row. */
function prevAt(T, d, k) {
  const pd = d - 1;
  return k >= -pd && k <= pd ? T[rowStart(pd) + ((k + pd) >> 1)] : NONE;
}

// n and m are the line counts; A and B carry one sentinel past them.
function editOps(A, B, n, m) {
  const max = n + m;

  let x = -1;
  while (A[x + 1] === B[x + 1]) x++;
  if (x + 1 >= n && x + 1 >= m) return backtrack(n, m, 0, 0);
  traceBuf[0] = x;

  for (let d = 1; d <= max; d++) {
    ensureRows(d);
    const T = traceBuf;
    const row = rowStart(d); // row d, slot i is diagonal k = -d + 2i
    const prow = rowStart(d - 1); // row d - 1, slot j is diagonal -(d - 1) + 2j
    for (let i = 0, k = -d; i <= d; i++, k += 2) {
      // Diagonal k - 1 is slot i - 1 of row d - 1, diagonal k + 1 slot i; the edges read nothing there.
      // NONE is huge, so an unreachable diagonal fails both bounds tests below on its own.
      const rem = i > 0 ? T[prow + i - 1] : NONE;
      const add = i < d ? T[prow + i] : NONE;
      const canRemove = rem + 1 < n;
      const canAdd = add - k < m;
      let px;
      if (canRemove) px = canAdd && add > rem + 1 ? add : rem + 1;
      else if (canAdd) px = add;
      else { T[row + i] = NONE; continue; }
      let py = px - k;
      while (A[px + 1] === B[py + 1]) { px++; py++; }
      if (px + 1 >= n && py + 1 >= m) return backtrack(n, m, d, k);
      T[row + i] = px;
    }
  }
  throw new Error('diff: the search ended without reaching both ends');
}

/** Walks the trace back from (d, k) at the end, emitting ops in order. */
function backtrack(n, m, dEnd, kEnd) {
  const T = traceBuf;
  const ops = new Uint8Array(n + m);
  let w = n + m; // ops are written from the end
  let x = n - 1;
  let y = m - 1;
  let k = kEnd;
  for (let d = dEnd; d > 0; d--) {
    const rem = prevAt(T, d, k - 1);
    const add = prevAt(T, d, k + 1);
    const canRemove = rem !== NONE && rem + 1 < n;
    const canAdd = add !== NONE && add - k < m;
    const byDel = canRemove ? rem + 1 : -2;
    const byIns = canAdd ? add : -2;
    const startX = byDel >= byIns ? rem + 1 : add;
    // the snake from startX to x along k
    for (let i = x - startX; i > 0; i--) ops[--w] = 0;
    if (byDel >= byIns) { ops[--w] = 1; x = rem; k = k - 1; } else { ops[--w] = 2; x = add; k = k + 1; }
    y = x - k;
  }
  for (let i = x + 1; i > 0; i--) ops[--w] = 0; // the first snake from (-1, -1)
  return ops.subarray(w);
}

/** A line as the patch writes it. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** make.fun's patch of input.old into input.new. */
export function run(input) {
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  // Change runs (o, p, dels, ins), flattened into one Int32Array-like list.
  const co = [], cp = [], cd = [], ci = [];
  let deleted = 0, inserted = 0;
  const midA = n - suffix - prefix;
  const midB = m - suffix - prefix;
  if (midA > 0 || midB > 0) {
    let ops;
    if (midA === 0) ops = new Uint8Array(midB).fill(2);
    else if (midB === 0) ops = new Uint8Array(midA).fill(1);
    else {
      const [A, B] = internLines(a, prefix, n - suffix, b, prefix, m - suffix);
      ops = editOps(A, B, midA, midB);
    }
    let o = prefix, p = prefix, last = -1;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (op === 0) { o++; p++; continue; }
      if (last < 0 || co[last] + cd[last] !== o || cp[last] + ci[last] !== p) {
        last = co.length;
        co.push(o); cp.push(p); cd.push(0); ci.push(0);
      }
      if (op === 1) { cd[last]++; o++; deleted++; } else { ci[last]++; p++; inserted++; }
    }
  }

  // Hunks: change runs at most 2 * CONTEXT kept lines apart share one. hs holds each hunk's first run index.
  const hs = [];
  for (let c = 0; c < co.length; c++) {
    if (c === 0 || co[c] - (co[c - 1] + cd[c - 1]) > 2 * CONTEXT) hs.push(c);
  }
  hs.push(co.length);
  let out = `${FORMAT} old=${n} new=${m} hunks=${hs.length - 1} deleted=${deleted} inserted=${inserted}\n`;
  for (let h = 0; h + 1 < hs.length; h++) {
    const first = hs[h];
    const lastC = hs[h + 1] - 1;
    const oldStart = Math.max(0, co[first] - CONTEXT);
    const newStart = cp[first] - (co[first] - oldStart);
    const endO = co[lastC] + cd[lastC];
    const after = Math.min(CONTEXT, n - endO);
    const oldEnd = endO + after;
    const newEnd = cp[lastC] + ci[lastC] + after;
    out += `@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`;
    let at = oldStart;
    for (let c = first; c <= lastC; c++) {
      for (; at < co[c]; at++) out += written('=', a[at]);
      for (let i = 0; i < cd[c]; i++) out += written('-', a[co[c] + i]);
      for (let i = 0; i < ci[c]; i++) out += written('+', b[cp[c] + i]);
      at = co[c] + cd[c];
    }
    for (; at < oldEnd; at++) out += written('=', a[at]);
  }
  return out;
}
