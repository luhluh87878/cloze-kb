/* =========================================================
   個人知識庫與隨機挖空複習平台｜core.js (v2.2)
   純邏輯引擎：無 Firebase / DOM 依賴（檔案匯入除外）
   ========================================================= */

// ---------- 1. 容量與學習排程常數 ----------

export const LIMITS = Object.freeze({
  TITLE_BYTES: 180,
  SUMMARY_BYTES: 240,
  BODY_BYTES: 11000,
  BANK_PAYLOAD_BYTES: 24000,
  PROGRESS_PAYLOAD_BYTES: 24000,
  SESSION_SNAPSHOT_BYTES: 32000,
  MAX_UPLOAD_FILE_BYTES: 10 * 1024 * 1024, // 10 MB
  MAX_BLANKS_PER_SESSION: 15,
  MIN_PDF_TEXT_CHARS: 10,
});

export const LEARNING_CONFIG = Object.freeze({
  ROLLOVER_HOUR: 4, // 本機凌晨 4:00 換日
  INTERVAL_DAYS: Object.freeze([1, 3, 7, 14, 30, 60]),
  INTERVAL_GROWTH: 1.8,
  MAX_INTERVAL_DAYS: 180,
  EMA_OLD_WEIGHT: 0.65,
  EMA_NEW_WEIGHT: 0.35,
  MIN_CONCEPT_WEIGHT: 0.4,
  SAME_PHRASE_DECAY: 0.65,
  MIN_VALID_RESPONSE_MS: 400,
  MAX_VALID_RESPONSE_MS: 120000,
  OUTLIER_RATIO: 2.8,
  TIME_EMA_OLD: 0.7,
  TIME_EMA_NEW: 0.3,
  FAST_RATIO: 0.85,
  SLOW_RATIO: 1.35,
});

const EPOCH_UTC_MS = Date.UTC(2026, 0, 1);
const MS_PER_DAY = 86400000;
const encoder = new TextEncoder();

const SRC_TO_CODE = Object.freeze({ manual: 0, ai: 1 });
const CODE_TO_SRC = Object.freeze(['manual', 'ai']);

const KIND_TO_CODE = Object.freeze({
  term: 0,
  noun: 1,
  concept: 2,
  statement: 3,
  phrase: 4,
});
const CODE_TO_KIND = Object.freeze(['term', 'noun', 'concept', 'statement', 'phrase']);

const RE_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;
const RE_CJK_GLOBAL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/gu;
const RE_WORD_LIKE = /[\p{L}\p{N}\p{M}_]/u;
const RE_HAS_ALNUM = /[\p{L}\p{N}]/u;

// ---------- 2. 位元組、字元與日期工具 ----------

export function utf8ByteLength(str) {
  return encoder.encode(str || '').length;
}

export function isCjkChar(ch) {
  return Boolean(ch && RE_CJK.test(ch));
}

export function isNonCjkWordChar(ch) {
  return Boolean(ch && RE_WORD_LIKE.test(ch) && !isCjkChar(ch));
}

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function snapIndexToCodePoint(str, index, direction = 'left') {
  let i = Math.max(0, Math.min(index, str.length));
  if (i > 0 && i < str.length && isLowSurrogate(str.charCodeAt(i)) && isHighSurrogate(str.charCodeAt(i - 1))) {
    i = direction === 'right' ? i + 1 : i - 1;
  }
  return i;
}

function getPrevCodePoint(str, index) {
  if (index <= 0) return '';
  const c1 = str.charCodeAt(index - 1);
  if (isLowSurrogate(c1) && index >= 2 && isHighSurrogate(str.charCodeAt(index - 2))) {
    return str.slice(index - 2, index);
  }
  return str[index - 1];
}

function getNextCodePoint(str, index) {
  if (index >= str.length) return '';
  const c1 = str.charCodeAt(index);
  if (isHighSurrogate(c1) && index + 1 < str.length && isLowSurrogate(str.charCodeAt(index + 1))) {
    return str.slice(index, index + 2);
  }
  return str[index];
}

function getFirstCodePoint(str) {
  return str ? getNextCodePoint(str, 0) : '';
}

function getLastCodePoint(str) {
  return str ? getPrevCodePoint(str, str.length) : '';
}

export function getLocalStudyDay(ms = Date.now(), rolloverHour = LEARNING_CONFIG.ROLLOVER_HOUR) {
  const shifted = new Date(ms - rolloverHour * 3600000);
  const localAsUtc = Date.UTC(shifted.getFullYear(), shifted.getMonth(), shifted.getDate());
  return Math.floor((localAsUtc - EPOCH_UTC_MS) / MS_PER_DAY);
}

export function formatStudyDay(dayNum) {
  if (dayNum === null || dayNum === undefined || !Number.isFinite(dayNum)) return '—';
  const d = new Date(EPOCH_UTC_MS + dayNum * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateTime(ms) {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function truncateUtf8(str, maxBytes, ellipsis = '…') {
  const text = String(str || '');
  if (utf8ByteLength(text) <= maxBytes) return text;
  const ellBytes = utf8ByteLength(ellipsis);
  let bytes = 0;
  let out = '';
  for (const ch of text) {
    const cb = utf8ByteLength(ch);
    if (bytes + cb + ellBytes > maxBytes) break;
    out += ch;
    bytes += cb;
  }
  return out + ellipsis;
}

// ---------- 3. 文字正規化、字數統計與摘要 ----------

export function normalizeContent(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/^\uFEFF/, '')
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\t]/g, ' ')
    .replace(/[ \u00A0]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function unwrapHardLineBreaks(raw) {
  const text = normalizeContent(raw);
  if (!text) return '';
  const paragraphs = text.split(/\n{2,}/);
  const merged = paragraphs.map((para) => {
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length <= 1) return lines[0] || '';
    let acc = lines[0];
    for (let i = 1; i < lines.length; i++) {
      const prev = getLastCodePoint(acc);
      const next = getFirstCodePoint(lines[i]);
      if (isCjkChar(prev) && isCjkChar(next)) {
        acc += lines[i];
      } else {
        acc += ' ' + lines[i];
      }
    }
    return acc;
  });
  return merged.filter(Boolean).join('\n\n');
}

export function dehyphenateEnglish(raw) {
  return String(raw || '').replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2');
}

export function countTextStats(text) {
  const normalized = typeof text === 'string' ? text : '';
  const byteSize = utf8ByteLength(normalized);
  const cjkMatches = normalized.match(RE_CJK_GLOBAL);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  // 非 CJK 詞數：先將 CJK 替換為空白，再依空白切分並保留含字母或數字的詞
  const nonCjkText = normalized.replace(RE_CJK_GLOBAL, ' ');
  const tokens = nonCjkText.split(/\s+/).filter((t) => RE_HAS_ALNUM.test(t));
  const wordCount = tokens.length;

  return { byteSize, cjkCount, wordCount };
}

export function makeSummary(content, maxBytes = LIMITS.SUMMARY_BYTES) {
  const oneLine = String(content || '').replace(/\s+/g, ' ').trim();
  return truncateUtf8(oneLine, maxBytes, '…');
}

// ---------- 4. 瀏覽器端檔案擷取（TXT / PDF / DOCX） ----------

let pdfJsPromise = null;
let mammothPromise = null;

async function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs')
      .then((mod) => {
        if (mod.GlobalWorkerOptions) {
          mod.GlobalWorkerOptions.workerSrc =
            'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs';
        }
        return mod;
      })
      .catch((err) => {
        pdfJsPromise = null;
        throw new Error(`無法載入 PDF 解析套件（請檢查網路或改用貼上文字）：${err.message}`);
      });
  }
  return pdfJsPromise;
}

async function loadMammoth() {
  if (!mammothPromise) {
    mammothPromise = import('https://esm.sh/mammoth@1.8.0')
      .then((mod) => mod.default || mod)
      .catch(() => new Promise((resolve, reject) => {
        if (window.mammoth) {
          resolve(window.mammoth);
          return;
        }
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js';
        script.onload = () => (window.mammoth ? resolve(window.mammoth) : reject(new Error('mammoth 初始化失敗')));
        script.onerror = () => {
          mammothPromise = null;
          reject(new Error('無法載入 DOCX 解析套件（請檢查網路或改用貼上文字）'));
        };
        document.head.appendChild(script);
      }));
  }
  return mammothPromise;
}

function decodeTxtBuffer(buffer) {
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { text: utf8, encoding: 'UTF-8' };
  } catch {
    try {
      const big5 = new TextDecoder('big5', { fatal: false }).decode(buffer);
      return { text: big5, encoding: 'Big5' };
    } catch {
      throw new Error('無法解碼此 TXT 檔案，請另存為 UTF-8 編碼後再上傳。');
    }
  }
}

async function extractPdfText(buffer) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/standard_fonts/',
  }).promise;

  const pages = [];
  let effectiveChars = 0;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let pageOut = '';
    let prevY = null;
    let prevEndChar = '';

    for (const item of tc.items) {
      if (!item || typeof item.str !== 'string') continue;
      const s = item.str;
      const y = Array.isArray(item.transform) ? item.transform[5] : null;
      if (prevY !== null && y !== null && Math.abs(y - prevY) > 4) {
        pageOut += '\n';
        prevEndChar = '\n';
      } else if (pageOut && s && prevEndChar !== '\n' && prevEndChar !== ' ') {
        const first = getFirstCodePoint(s);
        if (!isCjkChar(prevEndChar) || !isCjkChar(first)) {
          if (item.hasEOL !== true && !/^\s/.test(s)) {
            pageOut += ' ';
          }
        }
      }
      pageOut += s;
      if (s.length > 0) prevEndChar = getLastCodePoint(s);
      if (item.hasEOL) {
        pageOut += '\n';
        prevEndChar = '\n';
      }
      if (y !== null) prevY = y;
    }

    const cleaned = pageOut.trim();
    if (cleaned) {
      effectiveChars += cleaned.replace(/\s+/g, '').length;
      pages.push(cleaned);
    }
  }

  if (doc.numPages > 0 && effectiveChars < LIMITS.MIN_PDF_TEXT_CHARS) {
    throw new Error('此 PDF 看起來像掃描圖片型檔案（有效文字過少），本版暫不支援 OCR。');
  }

  return pages.join('\n\n');
}

async function extractDocxText(buffer) {
  const mammoth = await loadMammoth();
  const res = await mammoth.extractRawText({ arrayBuffer: buffer });
  return res && typeof res.value === 'string' ? res.value : '';
}

export async function extractTextFromFile(file) {
  if (!file) throw new Error('請選擇檔案。');
  if (file.size > LIMITS.MAX_UPLOAD_FILE_BYTES) {
    throw new Error('檔案超過 10 MB 上限，請先拆分或改用貼上文字。');
  }
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.doc') && !name.endsWith('.docx')) {
    throw new Error('不支援舊版二進位 .doc 格式，請另存為 .docx 或 .txt 後再上傳。');
  }

  const buffer = await file.arrayBuffer();

  if (name.endsWith('.txt')) {
    const { text, encoding } = decodeTxtBuffer(buffer);
    return {
      sourceType: 'txt',
      text: normalizeContent(text),
      note: encoding === 'Big5' ? '已自動以 Big5 解碼，請先確認文字是否正確。' : '',
    };
  }
  if (name.endsWith('.pdf')) {
    const text = await extractPdfText(buffer);
    return {
      sourceType: 'pdf',
      text: normalizeContent(text),
      note: '已擷取 PDF 文字層；建議檢視斷行並善用上方整理按鈕。',
    };
  }
  if (name.endsWith('.docx')) {
    const text = await extractDocxText(buffer);
    return {
      sourceType: 'docx',
      text: normalizeContent(text),
      note: '已擷取 DOCX 純文字段落。',
    };
  }

  throw new Error('僅支援上傳 .txt、.pdf 或 .docx 檔案。');
}

// ---------- 5. 分類樹純邏輯（防循環、防同層同名） ----------

export function validateCategoryName(name) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('分類名稱不可為空白。');
  if (utf8ByteLength(clean) > 120 || clean.length > 60) {
    throw new Error('分類名稱過長（上限 60 字）。');
  }
  return clean;
}

export function hasSiblingDuplicateName(nodes, parentId, name, excludeId = null) {
  const targetParent = parentId || null;
  const targetName = String(name || '').trim();
  return Object.values(nodes || {}).some((n) => (
    n && n.id !== excludeId && (n.parentId || null) === targetParent && n.name === targetName
  ));
}

export function getDescendantCategoryIds(nodes, rootId) {
  if (!rootId || !nodes || !nodes[rootId]) return [];
  const childrenMap = new Map();
  for (const n of Object.values(nodes)) {
    const p = n.parentId || null;
    if (!childrenMap.has(p)) childrenMap.set(p, []);
    childrenMap.get(p).push(n.id);
  }
  const result = [];
  const visited = new Set();
  const stack = [rootId];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (visited.has(curr)) continue;
    visited.add(curr);
    result.push(curr);
    const kids = childrenMap.get(curr) || [];
    for (const k of kids) stack.push(k);
  }
  return result;
}

export function validateCategoryMove(nodes, categoryId, newParentId) {
  if (!nodes || !nodes[categoryId]) throw new Error('找不到要移動的分類。');
  const targetParent = newParentId || null;
  if (targetParent === categoryId) {
    throw new Error('不可將分類移到自己底下。');
  }
  if (targetParent !== null) {
    if (!nodes[targetParent]) throw new Error('目標父分類不存在。');
    const descendants = new Set(getDescendantCategoryIds(nodes, categoryId));
    if (descendants.has(targetParent)) {
      throw new Error('不可將分類移到自己的子分類底下（會產生循環）。');
    }
  }
  if (hasSiblingDuplicateName(nodes, targetParent, nodes[categoryId].name, categoryId)) {
    throw new Error('目標位置底下已存在相同名稱的分類。');
  }
  return true;
}

export function flattenCategoryTree(nodes) {
  const safeNodes = nodes || {};
  const byParent = new Map();
  for (const n of Object.values(safeNodes)) {
    const p = n.parentId && safeNodes[n.parentId] ? n.parentId : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  const out = [];
  const visited = new Set();
  const walk = (parentId, depth, path) => {
    const list = byParent.get(parentId) || [];
    for (const n of list) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      const nextPath = path ? `${path} / ${n.name}` : n.name;
      out.push({ id: n.id, name: n.name, parentId, depth, path: nextPath });
      walk(n.id, depth + 1, nextPath);
    }
  };
  walk(null, 0, '');
  return out;
}

// ---------- 6. 緊湊序列化（20 KB 容量控管） ----------

export function createEmptyBank() {
  return { nextPhraseId: 1, nextOccId: 1, phrases: [], occurrences: [] };
}

export function encodeBankPayload(bank) {
  const compact = {
    v: 1,
    np: bank.nextPhraseId || 1,
    no: bank.nextOccId || 1,
    p: (bank.phrases || []).map((p) => [
      p.id,
      p.text,
      SRC_TO_CODE[p.source] ?? 0,
      KIND_TO_CODE[p.kind] ?? 2,
    ]),
    o: (bank.occurrences || []).map((o) => [
      o.id,
      o.phraseId,
      o.start,
      o.end,
    ]),
  };
  return JSON.stringify(compact);
}

export function decodeBankPayload(payloadStr) {
  if (!payloadStr || typeof payloadStr !== 'string') return createEmptyBank();
  const raw = JSON.parse(payloadStr);
  const phrases = Array.isArray(raw.p)
    ? raw.p.map(([id, text, srcCode, kindCode]) => ({
      id,
      text,
      source: CODE_TO_SRC[srcCode] || 'manual',
      kind: CODE_TO_KIND[kindCode] || 'concept',
    }))
    : [];
  const occurrences = Array.isArray(raw.o)
    ? raw.o.map(([id, phraseId, start, end]) => ({
      id,
      phraseId,
      start,
      end,
    }))
    : [];
  return {
    nextPhraseId: Number.isInteger(raw.np) ? raw.np : (phrases.reduce((m, p) => Math.max(m, p.id), 0) + 1),
    nextOccId: Number.isInteger(raw.no) ? raw.no : (occurrences.reduce((m, o) => Math.max(m, o.id), 0) + 1),
    phrases,
    occurrences,
  };
}

export function createEmptyProgress() {
  return { concepts: {}, exposures: {} };
}

export function encodeProgressPayload(progress) {
  const cArr = Object.entries(progress.concepts || {}).map(([idStr, c]) => [
    Number(idStr),
    c.correct || 0,
    c.wrong || 0,
    c.streak || 0,
    c.familiarity || 0,
    c.intervalStep || 0,
    c.lastDay ?? 0,
    c.dueDay ?? 0,
    c.lastResult === 1 ? 1 : 0,
    Math.round(c.avgMs || 0),
    Math.round(c.lastMs || 0),
    c.timeCount || 0,
    c.fastCorrectCount || 0,
    c.slowCorrectCount || 0,
    c.timeTrend || 0,
  ]);
  const eArr = Object.entries(progress.exposures || {}).map(([idStr, e]) => [
    Number(idStr),
    e.count || 0,
    e.lastDay ?? 0,
    Math.round(e.lastMs || 0),
  ]);
  return JSON.stringify({ v: 2, c: cArr, e: eArr });
}

export function decodeProgressPayload(payloadStr) {
  if (!payloadStr || typeof payloadStr !== 'string') return createEmptyProgress();
  const raw = JSON.parse(payloadStr);
  const concepts = {};
  if (Array.isArray(raw.c)) {
    for (const tuple of raw.c) {
      const [
        id,
        correct,
        wrong,
        streak,
        familiarity,
        intervalStep,
        lastDay,
        dueDay,
        lastResult,
        avgMs = 0,
        lastMs = 0,
        timeCount = 0,
        fastCorrectCount = 0,
        slowCorrectCount = 0,
        timeTrend = 0,
      ] = tuple;
      concepts[id] = {
        correct,
        wrong,
        streak,
        familiarity,
        intervalStep,
        lastDay,
        dueDay,
        lastResult,
        avgMs: avgMs || 0,
        lastMs: lastMs || 0,
        timeCount: timeCount || 0,
        fastCorrectCount: fastCorrectCount || 0,
        slowCorrectCount: slowCorrectCount || 0,
        timeTrend: timeTrend || 0,
      };
    }
  }
  const exposures = {};
  if (Array.isArray(raw.e)) {
    for (const tuple of raw.e) {
      const [id, count, lastDay, lastMs = 0] = tuple;
      exposures[id] = { count, lastDay, lastMs: lastMs || 0 };
    }
  }
  return { concepts, exposures };
}

/**
 * 預估此題庫下「所有概念與位置都反覆練習多年」的最壞進度位元組數 (v2)
 */
export function estimateWorstCaseProgressBytes(bank) {
  const cArr = (bank.phrases || []).map((p) => [
    Math.max(p.id, 99),
    999,
    999,
    99,
    100,
    99,
    99999,
    99999,
    1,
    99999,
    99999,
    999,
    999,
    999,
    1,
  ]);
  const eArr = (bank.occurrences || []).map((o) => [
    Math.max(o.id, 999),
    999,
    99999,
    99999,
  ]);
  return utf8ByteLength(JSON.stringify({ v: 2, c: cArr, e: eArr }));
}

export function cloneBank(bank) {
  return {
    nextPhraseId: bank.nextPhraseId,
    nextOccId: bank.nextOccId,
    phrases: (bank.phrases || []).map((p) => ({ ...p })),
    occurrences: (bank.occurrences || []).map((o) => ({ ...o })),
  };
}

export function cloneProgress(progress) {
  const concepts = {};
  for (const [k, v] of Object.entries(progress.concepts || {})) {
    concepts[k] = { ...v };
  }
  const exposures = {};
  for (const [k, v] of Object.entries(progress.exposures || {})) {
    exposures[k] = { ...v };
  }
  return { concepts, exposures };
}

// ---------- 7. 原文精確大小寫掃描與非重疊題庫管理 ----------

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function isValidBoundary(content, phrase, start, end) {
  if (start < 0 || end > content.length || end <= start) return false;
  if (snapIndexToCodePoint(content, start, 'left') !== start) return false;
  if (snapIndexToCodePoint(content, end, 'right') !== end) return false;

  const first = getFirstCodePoint(phrase);
  if (isNonCjkWordChar(first)) {
    const prev = getPrevCodePoint(content, start);
    if (isNonCjkWordChar(prev)) return false;
  }
  const last = getLastCodePoint(phrase);
  if (isNonCjkWordChar(last)) {
    const next = getNextCodePoint(content, end);
    if (isNonCjkWordChar(next)) return false;
  }
  return true;
}

/**
 * 精確大小寫＋語系感知邊界掃描，保留所有不與 occupiedRanges 及自我重疊的位置
 */
export function scanAvailableOccurrences(content, phraseText, occupiedRanges = []) {
  const accepted = [];
  const conflicts = [];
  let selfOverlapSkipped = 0;
  let totalRawMatches = 0;

  if (!content || !phraseText) {
    return { accepted, conflicts, selfOverlapSkipped, totalRawMatches };
  }

  let pos = 0;
  while (pos <= content.length - phraseText.length) {
    const idx = content.indexOf(phraseText, pos);
    if (idx === -1) break;
    const end = idx + phraseText.length;

    if (!isValidBoundary(content, phraseText, idx, end)) {
      const step = Math.max(1, getNextCodePoint(content, idx).length);
      pos = idx + step;
      continue;
    }

    totalRawMatches += 1;

    // 檢查是否與自身已接受區間重疊
    const selfHit = accepted.some((r) => rangesOverlap(idx, end, r.start, r.end));
    if (selfHit) {
      selfOverlapSkipped += 1;
      const step = Math.max(1, getNextCodePoint(content, idx).length);
      pos = idx + step;
      continue;
    }

    // 檢查是否與既有題庫區間衝突
    const hitExisting = occupiedRanges.find((r) => rangesOverlap(idx, end, r.start, r.end));
    if (hitExisting) {
      conflicts.push({
        start: idx,
        end,
        conflictPhraseId: hitExisting.phraseId,
        conflictText: hitExisting.text || '',
      });
      const step = Math.max(1, getNextCodePoint(content, idx).length);
      pos = idx + step;
      continue;
    }

    accepted.push({ start: idx, end });
    pos = end;
  }

  return { accepted, conflicts, selfOverlapSkipped, totalRawMatches };
}

function buildOccupiedWithText(bank) {
  const pMap = new Map((bank.phrases || []).map((p) => [p.id, p.text]));
  return (bank.occurrences || []).map((o) => ({
    start: o.start,
    end: o.end,
    phraseId: o.phraseId,
    text: pMap.get(o.phraseId) || '',
  }));
}

function checkBankCapacity(candidateBank) {
  const bankBytes = utf8ByteLength(encodeBankPayload(candidateBank));
  if (bankBytes > LIMITS.BANK_PAYLOAD_BYTES) {
    return { ok: false, reason: 'capacity_bank', bankBytes, progressBytes: 0 };
  }
  const progressBytes = estimateWorstCaseProgressBytes(candidateBank);
  if (progressBytes > LIMITS.PROGRESS_PAYLOAD_BYTES) {
    return { ok: false, reason: 'capacity_progress', bankBytes, progressBytes };
  }
  return { ok: true, bankBytes, progressBytes };
}

export function addPhraseToBank(content, currentBank, rawText, source = 'manual', kind = 'concept') {
  const phraseText = String(rawText || '').trim();
  if (!phraseText) {
    return { ok: false, reason: 'empty', message: '請輸入候選字句。' };
  }
  if (phraseText.includes('\n') || phraseText.includes('\r')) {
    return { ok: false, reason: 'multiline', message: '候選字句不可包含換行，請改選同一段落內的完整字句。' };
  }
  if (currentBank.phrases.some((p) => p.text === phraseText)) {
    return { ok: false, reason: 'duplicate', message: `「${phraseText}」已在候選題庫中。` };
  }

  const occupied = buildOccupiedWithText(currentBank);
  const scan = scanAvailableOccurrences(content, phraseText, occupied);

  if (scan.totalRawMatches === 0) {
    return {
      ok: false,
      reason: 'not_found',
      message: `原文中找不到完全符合大小寫與字詞邊界的「${phraseText}」。`,
    };
  }
  if (scan.accepted.length === 0) {
    const conflictNames = [...new Set(scan.conflicts.map((c) => c.conflictText).filter(Boolean))];
    return {
      ok: false,
      reason: 'all_overlapped',
      conflictNames,
      message: `「${phraseText}」的所有出現位置皆與既有字句重疊（${conflictNames.join('、')}）。`,
    };
  }

  const nextBank = cloneBank(currentBank);
  const phraseId = nextBank.nextPhraseId++;
  nextBank.phrases.push({
    id: phraseId,
    text: phraseText,
    source: SRC_TO_CODE[source] !== undefined ? source : 'manual',
    kind: KIND_TO_CODE[kind] !== undefined ? kind : 'concept',
  });

  for (const r of scan.accepted) {
    const occId = nextBank.nextOccId++;
    nextBank.occurrences.push({
      id: occId,
      phraseId,
      start: r.start,
      end: r.end,
    });
  }
  nextBank.occurrences.sort((a, b) => a.start - b.start);

  const cap = checkBankCapacity(nextBank);
  if (!cap.ok) {
    return {
      ok: false,
      reason: cap.reason,
      message: cap.reason === 'capacity_bank'
        ? `題庫已達 ${LIMITS.BANK_PAYLOAD_BYTES.toLocaleString()} B 上限（加上此字句需 ${cap.bankBytes} B），請先刪除部分字句。`
        : `已達最壞進度容量預估上限（${LIMITS.PROGRESS_PAYLOAD_BYTES.toLocaleString()} B），無法再新增此字句。`,
    };
  }

  const conflictNames = [...new Set(scan.conflicts.map((c) => c.conflictText).filter(Boolean))];
  return {
    ok: true,
    bank: nextBank,
    addedPhraseId: phraseId,
    addedCount: scan.accepted.length,
    skippedOverlaps: scan.conflicts.length,
    selfOverlapSkipped: scan.selfOverlapSkipped,
    conflictNames,
    bankBytes: cap.bankBytes,
    progressBytes: cap.progressBytes,
  };
}

export function importAiCandidatesToBank(content, currentBank, candidates) {
  let working = cloneBank(currentBank);
  const added = [];
  const skipped = [];

  // AI 優先順序：重要性高 → 字數長 → 原文首次出現早
  const ranked = [...(candidates || [])].map((c) => ({
    ...c,
    firstIdx: content.indexOf(c.text),
  })).sort((a, b) => {
    if ((b.importance || 2) !== (a.importance || 2)) return (b.importance || 2) - (a.importance || 2);
    if (b.text.length !== a.text.length) return b.text.length - a.text.length;
    return (a.firstIdx === -1 ? 1e9 : a.firstIdx) - (b.firstIdx === -1 ? 1e9 : b.firstIdx);
  });

  for (const item of ranked) {
    const res = addPhraseToBank(content, working, item.text, 'ai', item.type || 'concept');
    if (res.ok) {
      working = res.bank;
      added.push({
        text: item.text,
        count: res.addedCount,
        skippedOverlaps: res.skippedOverlaps,
        conflictNames: res.conflictNames,
        selfOverlapSkipped: res.selfOverlapSkipped,
      });
    } else {
      skipped.push({
        text: item.text,
        reason: res.reason,
        message: res.message,
      });
    }
  }

  return { bank: working, added, skipped };
}

export function removePhraseFromBank(currentBank, currentProgress, phraseId) {
  const nextBank = cloneBank(currentBank);
  const nextProgress = cloneProgress(currentProgress);

  const removedOccIds = new Set(
    nextBank.occurrences.filter((o) => o.phraseId === phraseId).map((o) => o.id),
  );
  nextBank.phrases = nextBank.phrases.filter((p) => p.id !== phraseId);
  nextBank.occurrences = nextBank.occurrences.filter((o) => o.phraseId !== phraseId);

  delete nextProgress.concepts[phraseId];
  for (const oid of removedOccIds) {
    delete nextProgress.exposures[oid];
  }

  return { bank: nextBank, progress: nextProgress, removedOccCount: removedOccIds.size };
}

/**
 * 手動補齊可用位置（例如刪除長片語後，幫既有短詞補回原本被擋住的獨立位置）
 */
export function refillAllBankOccurrences(content, currentBank) {
  const nextBank = cloneBank(currentBank);
  const filled = [];
  const capBlocked = [];

  for (const phrase of nextBank.phrases) {
    const occupied = buildOccupiedWithText(nextBank);
    const scan = scanAvailableOccurrences(content, phrase.text, occupied);
    if (scan.accepted.length === 0) continue;

    let addedHere = 0;
    for (const r of scan.accepted) {
      const trial = cloneBank(nextBank);
      const occId = trial.nextOccId++;
      trial.occurrences.push({
        id: occId,
        phraseId: phrase.id,
        start: r.start,
        end: r.end,
      });
      trial.occurrences.sort((a, b) => a.start - b.start);

      const cap = checkBankCapacity(trial);
      if (!cap.ok) {
        capBlocked.push(phrase.text);
        break;
      }
      nextBank.nextOccId = trial.nextOccId;
      nextBank.occurrences = trial.occurrences;
      addedHere += 1;
    }

    if (addedHere > 0) {
      filled.push({ text: phrase.text, addedCount: addedHere });
    }
  }

  return { bank: nextBank, filled, capBlocked: [...new Set(capBlocked)] };
}

// ---------- 8. AI Prompt 產生與 JSON 解析 ----------

export function buildAiAnalysisPrompt(title, content) {
  const { cjkCount, wordCount } = countTextStats(content);
  const isLong = cjkCount >= 1200 || wordCount >= 600;
  const suggestedRange = isLong ? '15 到 40' : '8 到 20';

  return [
    '你是一位精通知識提取與測驗設計的助教。請閱讀以下文章，挑選出最值得透過「挖空填空」記憶的重點知識候選字句。',
    '',
    '輸出規則（請嚴格遵守）：',
    '1. 只輸出合法 JSON 陣列，不要附加任何前言、後語或說明文字。',
    '2. 每個元素格式為：{"text":"原文完全一致的字句","type":"term|noun|concept|statement|phrase","importance":3}',
    '   - type 只能是：term（專業術語）、noun（專有名詞）、concept（核心概念）、statement（關鍵敘述）、phrase（重要片語）。',
    '   - importance 為整數 1（次要）、2（重要）、3（核心必背）。',
    '3. text 必須一字不差地摘錄自下方原文，保留完全相同的大小寫與標點，不可改寫、不可跨段落換行，也不要回傳字元位置或索引。',
    '4. 優先挑選獨立的核心名詞與短術語，減少過長片語覆蓋其他重要名詞的機率。',
    `5. 依據篇幅，建議挑選 ${suggestedRange} 個不重複的候選字句。`,
    '',
    `文章標題：${title || '未命名文章'}`,
    '--- 原文開始 ---',
    content,
    '--- 原文結束 ---',
  ].join('\n');
}

export function parseAiCandidatesJson(rawText) {
  let cleaned = String(rawText || '').trim();
  if (!cleaned) throw new Error('請先貼回 AI 產生的 JSON 內容。');

  // 剝除常見 Markdown code fence
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // 嘗試從混有說明文字的內容中擷取 JSON 陣列或物件
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
    } else {
      const objStart = cleaned.indexOf('{');
      const objEnd = cleaned.lastIndexOf('}');
      if (objStart !== -1 && objEnd > objStart) {
        parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
      } else {
        throw new Error('找不到合法的 JSON 陣列，請確認貼回內容格式。');
      }
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : (parsed && Array.isArray(parsed.candidates)
      ? parsed.candidates
      : (parsed && Array.isArray(parsed.items) ? parsed.items : null));

  if (!list) {
    throw new Error('JSON 根層必須是陣列（或包含 candidates 陣列的物件）。');
  }

  const validTypes = new Set(Object.keys(KIND_TO_CODE));
  const dedup = new Map();

  for (const entry of list) {
    if (!entry) continue;
    const text = typeof entry === 'string'
      ? entry.trim()
      : (typeof entry.text === 'string' ? entry.text.trim() : '');
    if (!text) continue;
    const type = typeof entry === 'object' && validTypes.has(entry.type) ? entry.type : 'concept';
    const rawImp = typeof entry === 'object' ? Number(entry.importance) : 2;
    const importance = Number.isFinite(rawImp) ? Math.min(3, Math.max(1, Math.round(rawImp))) : 2;

    const prev = dedup.get(text);
    if (!prev || importance > prev.importance) {
      dedup.set(text, { text, type, importance });
    }
  }

  if (dedup.size === 0) {
    throw new Error('JSON 中沒有可用的候選字句。');
  }
  return Array.from(dedup.values());
}

// ---------- 9. 段落切分與錯誤詳情原句擷取 ----------

export function splitIntoParagraphs(content) {
  const text = String(content || '');
  const paragraphs = [];
  let i = 0;
  let idx = 0;
  while (i < text.length) {
    const nlIdx = text.indexOf('\n', i);
    const end = nlIdx === -1 ? text.length : nlIdx;
    if (end > i) {
      paragraphs.push({ index: idx++, start: i, end, text: text.slice(i, end) });
    }
    if (nlIdx === -1) break;
    i = nlIdx + 1;
    while (i < text.length && text[i] === '\n') i++;
  }
  return paragraphs;
}

export function extractContextSentence(content, start, end, padLimit = 120) {
  const text = String(content || '');
  const stops = new Set(['。', '！', '？', '!', '?', '；', ';', '\n']);

  let s = start;
  while (s > 0 && start - s < padLimit) {
    const prev = getPrevCodePoint(text, s);
    if (stops.has(prev)) break;
    // 英文句點需避開小數點與縮寫（後方接空白或結尾才斷句）
    if (prev === '.') {
      const afterDot = getNextCodePoint(text, s);
      if (!afterDot || /\s/.test(afterDot)) break;
    }
    s -= prev.length;
  }

  let e = end;
  while (e < text.length && e - end < padLimit) {
    const ch = getNextCodePoint(text, e);
    e += ch.length;
    if (stops.has(ch)) break;
    if (ch === '.') {
      const afterDot = getNextCodePoint(text, e);
      if (!afterDot || /\s/.test(afterDot)) break;
    }
  }

  s = snapIndexToCodePoint(text, s, 'left');
  e = snapIndexToCodePoint(text, e, 'right');
  return text.slice(s, e).trim();
}

// ---------- 10. 雙層遺忘曲線與均衡加權組題 ----------

export function getIntervalDays(step) {
  const seq = LEARNING_CONFIG.INTERVAL_DAYS;
  if (step <= 0) return seq[0];
  if (step < seq.length) return seq[step];
  let days = seq[seq.length - 1];
  for (let i = seq.length; i <= step; i++) {
    days = Math.min(Math.round(days * LEARNING_CONFIG.INTERVAL_GROWTH), LEARNING_CONFIG.MAX_INTERVAL_DAYS);
  }
  return days;
}

function weightedPickIndex(weights) {
  let sum = 0;
  for (const w of weights) sum += Math.max(0, w);
  if (sum <= 0) return Math.floor(Math.random() * weights.length);
  let r = Math.random() * sum;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(0, weights[i]);
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

export function shuffleArray(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function selectArticle(eligibleArticles, todayDay, lastPracticedArticleId = null) {
  if (!eligibleArticles || eligibleArticles.length === 0) return null;
  if (eligibleArticles.length === 1) return eligibleArticles[0];

  const weights = eligibleArticles.map((art) => {
    const pCount = art.practiceCount || 0;
    const bNew = pCount === 0 ? 3.0 : 0;

    const bArticleDue = art.nextArticleDueDay !== null && art.nextArticleDueDay !== undefined && art.nextArticleDueDay <= todayDay
      ? 2.5 + Math.min(Math.max(0, todayDay - art.nextArticleDueDay) * 0.3, 3.0)
      : 0;

    const dueConceptCount = art.dueConceptCount || 0;
    const bConceptDue = dueConceptCount > 0
      ? 2.0
        + Math.min(dueConceptCount * 0.35, 2.0)
        + Math.min(Math.max(0, todayDay - (art.earliestConceptDueDay ?? todayDay)) * 0.25, 2.5)
      : 0;

    const weakCount = art.weakConceptCount || 0;
    const lastWeak = pCount > 0 && (art.lastAccuracy ?? 100) < 70;
    const bWeak = (lastWeak || weakCount > 0)
      ? 2.0 + Math.min(weakCount * 0.3, 1.5)
      : 0;

    const bGap = art.lastPracticedDay !== null && art.lastPracticedDay !== undefined
      ? Math.min(Math.max(0, todayDay - art.lastPracticedDay) * 0.1, 2.0)
      : 0;

    const coolDown = art.id === lastPracticedArticleId && (art.familiarity || 0) >= 80 && weakCount === 0
      ? 0.2
      : 1.0;

    return Math.max(0.05, (1.0 + bNew + bArticleDue + bConceptDue + bWeak + bGap) * coolDown);
  });

  return eligibleArticles[weightedPickIndex(weights)];
}

export function buildPracticeSnapshot(content, bank, progress, todayDay, maxBlanks = LIMITS.MAX_BLANKS_PER_SESSION) {
  const pool = [...(bank.occurrences || [])];
  if (pool.length === 0) throw new Error('此篇文章尚無可用的候選位置。');

  const phraseMap = new Map((bank.phrases || []).map((p) => [p.id, p]));
  const concepts = progress.concepts || {};
  const exposures = progress.exposures || {};

  // 計算每個概念底下各位置的最小曝光次數（供同概念內輪替）
  const minExpByPhrase = new Map();
  for (const o of pool) {
    const exp = exposures[o.id]?.count || 0;
    const curMin = minExpByPhrase.get(o.phraseId);
    if (curMin === undefined || exp < curMin) minExpByPhrase.set(o.phraseId, exp);
  }

  const targetCount = Math.min(maxBlanks, pool.length);
  const selected = [];
  const drawnCountByPhrase = new Map();

  while (selected.length < targetCount && pool.length > 0) {
    const weights = pool.map((o) => {
      const c = concepts[o.phraseId];
      let sP = 1.0;
      if (!c || (c.correct + c.wrong) === 0) {
        sP += 3.0;
      } else {
        if (c.lastResult === 0) sP += 3.5;
        if ((c.timeTrend || 0) > 0) sP += 0.8; // 反應時間持續變長，適度提高複習優先度
        if (c.dueDay !== undefined && c.dueDay <= todayDay) {
          sP += 2.5 + Math.min(Math.max(0, todayDay - c.dueDay) * 0.25, 2.5);
        }
        sP += Math.min(Math.max(0, todayDay - (c.lastDay ?? todayDay)) * 0.1, 2.0);
        if ((c.streak || 0) >= 3 && (c.dueDay === undefined || c.dueDay > todayDay) && (c.timeTrend || 0) <= 0) {
          sP *= 0.5;
        }
        sP = Math.max(LEARNING_CONFIG.MIN_CONCEPT_WEIGHT, sP);
      }

      const expO = exposures[o.id]?.count || 0;
      const minExp = minExpByPhrase.get(o.phraseId) || 0;
      const eO = 1 / (1 + 0.5 * (expO - minExp));

      const m = drawnCountByPhrase.get(o.phraseId) || 0;
      const dP = Math.pow(LEARNING_CONFIG.SAME_PHRASE_DECAY, m);

      return Math.max(0.0001, sP * eO * dP);
    });

    const pickIdx = weightedPickIndex(weights);
    const chosen = pool.splice(pickIdx, 1)[0];
    selected.push(chosen);
    drawnCountByPhrase.set(chosen.phraseId, (drawnCountByPhrase.get(chosen.phraseId) || 0) + 1);
  }

  // 依原文位置順序編號（空格 1, 2, ...）
  selected.sort((a, b) => a.start - b.start);

  const questions = selected.map((o, i) => ({
    slotIndex: i,
    occId: o.id,
    phraseId: o.phraseId,
    start: o.start,
    end: o.end,
    expectedText: content.slice(o.start, o.end),
    phraseText: phraseMap.get(o.phraseId)?.text || content.slice(o.start, o.end),
    sentence: extractContextSentence(content, o.start, o.end),
  }));

  // 每個被抽中的位置產生一張獨立晶片（相同字句也是各自獨立）
  const options = shuffleArray(
    questions.map((q, i) => ({
      optionTokenId: `t${i + 1}`,
      text: q.expectedText,
    })),
  );

  return {
    v: 1,
    createdDay: todayDay,
    questions,
    options,
  };
}

// ---------- 11. 批改與結算（大小寫完全照原文＋防幽靈進度） ----------

export function sanitizeResponseMs(rawMs) {
  if (typeof rawMs !== 'number' || !Number.isFinite(rawMs) || rawMs <= 0) return 0;
  if (rawMs < LEARNING_CONFIG.MIN_VALID_RESPONSE_MS) return LEARNING_CONFIG.MIN_VALID_RESPONSE_MS;
  if (rawMs > LEARNING_CONFIG.MAX_VALID_RESPONSE_MS) return LEARNING_CONFIG.MAX_VALID_RESPONSE_MS;
  return Math.round(rawMs);
}

export function classifyResponseSpeed(responseMs, prevConcept, phraseText = '') {
  if (!responseMs || responseMs <= 0) return null;
  const hasBaseline = prevConcept && (prevConcept.timeCount || 0) >= 2 && (prevConcept.avgMs || 0) > 0;
  const charLen = Array.from(String(phraseText || '')).length;
  const baseline = hasBaseline
    ? prevConcept.avgMs
    : Math.min(20000, Math.max(3500, 2500 + charLen * 350));
  if (responseMs <= baseline * LEARNING_CONFIG.FAST_RATIO) return 'fast';
  if (responseMs >= baseline * LEARNING_CONFIG.SLOW_RATIO) return 'slow';
  return 'medium';
}

export function gradePracticeSession(snapshot, draftAnswers, timingBySlot = null) {
  const optionMap = new Map((snapshot.options || []).map((opt) => [opt.optionTokenId, opt]));
  const items = [];
  const wrongItems = [];
  let correctCount = 0;
  let totalResponseMs = 0;
  let timedCount = 0;

  for (const q of snapshot.questions || []) {
    const tokenId = draftAnswers ? draftAnswers[String(q.slotIndex)] : null;
    const chosenOpt = tokenId ? optionMap.get(tokenId) : null;
    const chosenText = chosenOpt ? chosenOpt.text : '';
    const isCorrect = chosenText === q.expectedText;
    if (isCorrect) correctCount += 1;

    const slotTiming = timingBySlot ? timingBySlot[String(q.slotIndex)] : null;
    const responseMs = slotTiming ? sanitizeResponseMs(slotTiming.accumulatedMs) : 0;
    const changeCount = slotTiming && Number.isFinite(slotTiming.changeCount) ? slotTiming.changeCount : 0;
    if (responseMs > 0) {
      totalResponseMs += responseMs;
      timedCount += 1;
    }

    const item = {
      slotIndex: q.slotIndex,
      occId: q.occId,
      phraseId: q.phraseId,
      start: q.start,
      end: q.end,
      expectedText: q.expectedText,
      chosenText,
      tokenId: tokenId || null,
      isCorrect,
      responseMs,
      changeCount,
      sentence: q.sentence || '',
    };
    items.push(item);
    if (!isCorrect) wrongItems.push(item);
  }

  const total = items.length;
  const wrong = total - correctCount;
  const accuracyPct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  const avgResponseMs = timedCount > 0 ? Math.round(totalResponseMs / timedCount) : 0;

  return {
    total,
    correct: correctCount,
    wrong,
    accuracyPct,
    totalResponseMs,
    avgResponseMs,
    items,
    wrongItems,
  };
}

export function computeConceptSummary(bank, progress, todayDay) {
  const existingPhraseIds = new Set((bank.phrases || []).map((p) => p.id));
  let earliestConceptDueDay = null;
  let dueConceptCount = 0;
  let weakConceptCount = 0;
  let historyWrongCount = 0;
  let fastCorrectTotal = 0;
  let slowCorrectTotal = 0;
  let improvingConceptCount = 0;
  let slowingConceptCount = 0;
  let weightedMsSum = 0;
  let weightedMsCount = 0;

  for (const [idStr, c] of Object.entries(progress.concepts || {})) {
    const id = Number(idStr);
    if (!existingPhraseIds.has(id)) continue;
    if (!c || (c.correct + c.wrong) === 0) continue;

    if (c.dueDay !== undefined && c.dueDay !== null) {
      if (earliestConceptDueDay === null || c.dueDay < earliestConceptDueDay) {
        earliestConceptDueDay = c.dueDay;
      }
      if (c.dueDay <= todayDay) dueConceptCount += 1;
    }
    if (c.lastResult === 0) weakConceptCount += 1;
    if ((c.wrong || 0) > 0) historyWrongCount += 1;
    fastCorrectTotal += c.fastCorrectCount || 0;
    slowCorrectTotal += c.slowCorrectCount || 0;
    if ((c.timeTrend || 0) < 0) improvingConceptCount += 1;
    if ((c.timeTrend || 0) > 0) slowingConceptCount += 1;
    if ((c.avgMs || 0) > 0 && (c.timeCount || 0) > 0) {
      weightedMsSum += c.avgMs * c.timeCount;
      weightedMsCount += c.timeCount;
    }
  }

  return {
    earliestConceptDueDay,
    dueConceptCount,
    weakConceptCount,
    historyWrongCount,
    fastCorrectTotal,
    slowCorrectTotal,
    improvingConceptCount,
    slowingConceptCount,
    conceptAvgResponseMs: weightedMsCount > 0 ? Math.round(weightedMsSum / weightedMsCount) : 0,
  };
}

function medianNumber(nums) {
  if (!nums || nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function settlePracticeResult(bank, currentProgress, articleMeta, graded, todayDay) {
  const nextProgress = cloneProgress(currentProgress);
  const existingPhraseIds = new Set((bank.phrases || []).map((p) => p.id));
  const existingOccIds = new Set((bank.occurrences || []).map((o) => o.id));
  const phraseById = new Map((bank.phrases || []).map((p) => [p.id, p]));

  // 1. 依概念分組：同一概念在一份練習抽中多格，狀態僅於結算更新一次
  const grouped = new Map();
  for (const item of graded.items) {
    if (!existingPhraseIds.has(item.phraseId)) continue; // 防幽靈進度
    if (!grouped.has(item.phraseId)) {
      grouped.set(item.phraseId, { correct: 0, wrong: 0, times: [], maxChanges: 0 });
    }
    const g = grouped.get(item.phraseId);
    if (item.isCorrect) g.correct += 1;
    else g.wrong += 1;
    if (item.responseMs > 0) g.times.push(item.responseMs);
    if ((item.changeCount || 0) > g.maxChanges) g.maxChanges = item.changeCount || 0;
  }

  for (const [phraseId, group] of grouped.entries()) {
    const prev = nextProgress.concepts[phraseId];
    const isFirst = !prev || (prev.correct + prev.wrong) === 0;
    const allCorrect = group.wrong === 0;
    const repMs = medianNumber(group.times);
    const phraseText = phraseById.get(phraseId)?.text || '';

    // 歷史基準與異常值夾限（避免單次極端值破壞基準）
    const prevAvgMs = prev?.avgMs || 0;
    const prevTimeCount = prev?.timeCount || 0;
    const clampedMs = (repMs > 0 && prevTimeCount >= 2 && prevAvgMs > 0)
      ? Math.min(repMs, Math.round(prevAvgMs * LEARNING_CONFIG.OUTLIER_RATIO))
      : repMs;

    const speed = classifyResponseSpeed(repMs, prev, phraseText);
    const hasEnoughHistory = prevTimeCount >= 2 && prevAvgMs > 0;

    let nextAvgMs = prevAvgMs;
    let nextTimeCount = prevTimeCount;
    let nextTimeTrend = prev?.timeTrend || 0;
    if (clampedMs > 0) {
      nextTimeCount = prevTimeCount + 1;
      nextAvgMs = prevTimeCount === 0 || prevAvgMs <= 0
        ? clampedMs
        : Math.round(LEARNING_CONFIG.TIME_EMA_OLD * prevAvgMs + LEARNING_CONFIG.TIME_EMA_NEW * clampedMs);
      if (hasEnoughHistory) {
        if (repMs <= prevAvgMs * LEARNING_CONFIG.FAST_RATIO) nextTimeTrend = -1;
        else if (repMs >= prevAvgMs * LEARNING_CONFIG.SLOW_RATIO) nextTimeTrend = 1;
        else nextTimeTrend = 0;
      }
    }

    let streak;
    let familiarity;
    let intervalStep;
    let lastResult;
    let fastCorrectCount = prev?.fastCorrectCount || 0;
    let slowCorrectCount = prev?.slowCorrectCount || 0;

    if (allCorrect) {
      streak = isFirst ? 1 : (prev.streak || 0) + 1;
      lastResult = 1;

      if (speed === 'fast') fastCorrectCount += 1;
      else if (speed === 'slow') slowCorrectCount += 1;

      // 輔助速度係數：歷史不足時大幅降低時間影響，且慢速答對絕不視為答錯
      let gainFactor = 1.0;
      let stepDelta = 1;
      if (hasEnoughHistory && speed === 'fast') {
        gainFactor = 1.2;
        stepDelta = (streak >= 2 && nextTimeTrend <= 0) ? 2 : 1;
      } else if (hasEnoughHistory && speed === 'slow') {
        gainFactor = 0.65;
        stepDelta = streak <= 1 ? 0 : 1;
      }
      if (group.maxChanges >= 3) {
        gainFactor *= 0.85;
      }

      intervalStep = isFirst ? 0 : (prev.intervalStep || 0) + stepDelta;
      if (isFirst) {
        familiarity = speed === 'slow' ? 52 : 60;
      } else {
        const gain = (100 - (prev.familiarity || 0)) * 0.35 * gainFactor;
        familiarity = Math.round((prev.familiarity || 0) + Math.max(2, gain));
      }
    } else {
      streak = 0;
      intervalStep = 0;
      familiarity = isFirst
        ? 15
        : Math.round((prev.familiarity || 0) * 0.5);
      lastResult = 0;
    }

    nextProgress.concepts[phraseId] = {
      correct: (prev?.correct || 0) + group.correct,
      wrong: (prev?.wrong || 0) + group.wrong,
      streak,
      familiarity: Math.min(100, Math.max(0, familiarity)),
      intervalStep,
      lastDay: todayDay,
      dueDay: todayDay + getIntervalDays(intervalStep),
      lastResult,
      avgMs: nextAvgMs,
      lastMs: repMs || prev?.lastMs || 0,
      timeCount: nextTimeCount,
      fastCorrectCount,
      slowCorrectCount,
      timeTrend: nextTimeTrend,
    };
  }

  // 2. 更新仍存在於題庫的出現位置曝光紀錄
  for (const item of graded.items) {
    if (!existingOccIds.has(item.occId)) continue;
    const prevExp = nextProgress.exposures[item.occId];
    nextProgress.exposures[item.occId] = {
      count: (prevExp?.count || 0) + 1,
      lastDay: todayDay,
      lastMs: item.responseMs || prevExp?.lastMs || 0,
    };
  }

  // 3. 更新文章層級排程摘要
  const prevPracticeCount = articleMeta.practiceCount || 0;
  const newFam = prevPracticeCount === 0
    ? graded.accuracyPct
    : Math.round(
      LEARNING_CONFIG.EMA_OLD_WEIGHT * (articleMeta.familiarity || 0)
      + LEARNING_CONFIG.EMA_NEW_WEIGHT * graded.accuracyPct,
    );

  let nextStep = articleMeta.intervalStep || 0;
  if (graded.accuracyPct >= 85) {
    nextStep = prevPracticeCount === 0 ? 0 : nextStep + 1;
  } else if (graded.accuracyPct < 60) {
    nextStep = 0;
  }

  const prevTotalMs = articleMeta.totalResponseMs || 0;
  const newTotalMs = prevTotalMs + (graded.totalResponseMs || 0);
  const newTotalAnswers = (articleMeta.totalAnswers || 0) + graded.total;

  const conceptSummary = computeConceptSummary(bank, nextProgress, todayDay);

  const metaPatch = {
    practiceCount: prevPracticeCount + 1,
    totalAnswers: newTotalAnswers,
    totalCorrect: (articleMeta.totalCorrect || 0) + graded.correct,
    totalResponseMs: newTotalMs,
    avgResponseMs: newTotalAnswers > 0 && newTotalMs > 0 ? Math.round(newTotalMs / newTotalAnswers) : (articleMeta.avgResponseMs || 0),
    lastPracticeTotalMs: graded.totalResponseMs || 0,
    lastPracticeAvgMs: graded.avgResponseMs || 0,
    familiarity: Math.min(100, Math.max(0, newFam)),
    intervalStep: nextStep,
    lastPracticedDay: todayDay,
    lastAccuracy: graded.accuracyPct,
    nextArticleDueDay: todayDay + getIntervalDays(nextStep),
    ...conceptSummary,
  };

  return { progress: nextProgress, metaPatch };
}

export function getPhraseKindLabel(kind) {
  const map = {
    term: '術語',
    noun: '專有名詞',
    concept: '概念',
    statement: '關鍵敘述',
    phrase: '片語',
  };
  return map[kind] || '概念';
}

// ---------- 12. 自訂主題分類（跨分類合輯） ----------

export function validateCollectionName(raw) {
  const name = String(raw || '').trim();
  if (!name) return { ok: false, message: '自訂分類名稱不可為空白。' };
  if (utf8ByteLength(name) > 90) return { ok: false, message: '自訂分類名稱過長（上限 90 bytes）。' };
  return { ok: true, name };
}

export function hasDuplicateCollectionName(collections, name, excludeId = null) {
  const target = String(name || '').trim().toLowerCase();
  return Object.values(collections || {}).some(
    (col) => col && col.id !== excludeId && String(col.name || '').trim().toLowerCase() === target,
  );
}

export function getCollectionArticles(collections, collectionId, articles) {
  const col = collections?.[collectionId];
  if (!col || !Array.isArray(col.articleIds) || col.articleIds.length === 0) return [];
  const idSet = new Set(col.articleIds);
  return (articles || []).filter((a) => idSet.has(a.id));
}

export function getCollectionsForArticle(collections, articleId) {
  if (!articleId) return [];
  return Object.values(collections || {})
    .filter((col) => col && Array.isArray(col.articleIds) && col.articleIds.includes(articleId))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));
}

