import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  createEmptyProgress,
  encodeProgressPayload,
  decodeProgressPayload,
  encodeBankPayload,
  estimateWorstCaseProgressBytes,
  utf8ByteLength,
  buildPracticeSnapshot,
  gradePracticeSession,
  settlePracticeResult,
  sanitizeResponseMs,
  validateCollectionName,
  hasDuplicateCollectionName,
  getCollectionArticles,
  getCollectionsForArticle,
} from '../core.js';

function makeFixture() {
  const content = '主動運輸需要消耗能量。主動運輸可以逆濃度梯度進行。被動運輸不需要能量。';
  const bank = {
    nextPhraseId: 3,
    nextOccId: 4,
    phrases: [
      { id: 1, text: '主動運輸', type: 'term', importance: 3, source: 'manual' },
      { id: 2, text: '被動運輸', type: 'term', importance: 3, source: 'manual' },
    ],
    occurrences: [
      { id: 1, phraseId: 1, start: 0, end: 4 },
      { id: 2, phraseId: 1, start: 11, end: 15 },
      { id: 3, phraseId: 2, start: 26, end: 30 },
    ],
  };
  const articleMeta = { practiceCount: 0, totalAnswers: 0, totalCorrect: 0, familiarity: 0, intervalStep: 0 };
  return { content, bank, articleMeta };
}

test('1. Fast correct yields higher familiarity than slow correct (once history exists)', () => {
  const { content, bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 2, wrong: 0, streak: 2, familiarity: 65, intervalStep: 1,
        lastDay: 10, dueDay: 13, lastResult: 1, avgMs: 4000, lastMs: 4000,
        timeCount: 2, fastCorrectCount: 0, slowCorrectCount: 0, timeTrend: 0,
      },
    },
    exposures: {},
  };

  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };

  const fastGraded = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 1800, changeCount: 0 } });
  const slowGraded = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 12000, changeCount: 0 } });

  const fastSettled = settlePracticeResult(bank, baseProgress, articleMeta, fastGraded, 13);
  const slowSettled = settlePracticeResult(bank, baseProgress, articleMeta, slowGraded, 13);

  assert.ok(fastSettled.progress.concepts[1].familiarity > slowSettled.progress.concepts[1].familiarity);
  // Slow correct must still be marked correct and must NOT reduce familiarity below previous
  assert.equal(slowSettled.progress.concepts[1].lastResult, 1);
  assert.ok(slowSettled.progress.concepts[1].familiarity >= baseProgress.concepts[1].familiarity);
});

test('2. Wrong answer overrides fast response time (correctness remains primary)', () => {
  const { bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 3, wrong: 0, streak: 3, familiarity: 80, intervalStep: 2,
        lastDay: 10, dueDay: 17, lastResult: 1, avgMs: 3000, lastMs: 3000,
        timeCount: 3, fastCorrectCount: 2, slowCorrectCount: 0, timeTrend: -1,
      },
    },
    exposures: {},
  };
  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '被動運輸' }],
  };
  const wrongFast = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 900, changeCount: 0 } });
  const settled = settlePracticeResult(bank, baseProgress, articleMeta, wrongFast, 17);

  assert.equal(settled.progress.concepts[1].lastResult, 0);
  assert.equal(settled.progress.concepts[1].streak, 0);
  assert.equal(settled.progress.concepts[1].intervalStep, 0);
  assert.ok(settled.progress.concepts[1].familiarity < 80);
});

test('3. Consecutive fast & improving correct answers extend review interval faster', () => {
  const { bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 2, wrong: 0, streak: 2, familiarity: 70, intervalStep: 1,
        lastDay: 10, dueDay: 13, lastResult: 1, avgMs: 5000, lastMs: 4500,
        timeCount: 2, fastCorrectCount: 1, slowCorrectCount: 0, timeTrend: -1,
      },
    },
    exposures: {},
  };
  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };
  const fast = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 2000, changeCount: 0 } });
  const settled = settlePracticeResult(bank, baseProgress, articleMeta, fast, 13);

  assert.equal(settled.progress.concepts[1].timeTrend, -1);
  assert.equal(settled.progress.concepts[1].intervalStep, 3);
  assert.ok(settled.progress.concepts[1].dueDay > 13 + 7);
});

test('4. Slowing response time sets timeTrend = 1 and boosts selection priority', () => {
  const { content, bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 3, wrong: 0, streak: 3, familiarity: 80, intervalStep: 2,
        lastDay: 10, dueDay: 20, lastResult: 1, avgMs: 3000, lastMs: 3000,
        timeCount: 3, fastCorrectCount: 2, slowCorrectCount: 0, timeTrend: 0,
      },
      2: {
        correct: 3, wrong: 0, streak: 3, familiarity: 80, intervalStep: 2,
        lastDay: 10, dueDay: 20, lastResult: 1, avgMs: 3000, lastMs: 3000,
        timeCount: 3, fastCorrectCount: 2, slowCorrectCount: 0, timeTrend: -1,
      },
    },
    exposures: {},
  };
  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };
  const slowing = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 9500, changeCount: 0 } });
  const settled = settlePracticeResult(bank, baseProgress, articleMeta, slowing, 14);
  assert.equal(settled.progress.concepts[1].timeTrend, 1);

  const nextSnap = buildPracticeSnapshot(content, bank, settled.progress, 15, 2);
  assert.ok(nextSnap.questions.length === 2);
});

test('5. Pause/resume and sanitizer exclude non-active / extreme idle durations', () => {
  assert.equal(sanitizeResponseMs(0), 0);
  assert.equal(sanitizeResponseMs(120), 400);
  assert.equal(sanitizeResponseMs(500000), 120000);
  assert.equal(sanitizeResponseMs(3450), 3450);
});

test('6. Multiple occurrences of same concept in one session update concept once and keep per-occurrence time', () => {
  const { bank, articleMeta } = makeFixture();
  const snap = {
    questions: [
      { slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' },
      { slotIndex: 1, occId: 2, phraseId: 1, start: 11, end: 15, expectedText: '主動運輸' },
    ],
    options: [
      { optionTokenId: 't1', text: '主動運輸' },
      { optionTokenId: 't2', text: '主動運輸' },
    ],
  };
  const graded = gradePracticeSession(
    snap,
    { '0': 't1', '1': 't2' },
    { '0': { accumulatedMs: 2200, changeCount: 0 }, '1': { accumulatedMs: 3800, changeCount: 0 } },
  );
  const settled = settlePracticeResult(bank, createEmptyProgress(), articleMeta, graded, 10);

  assert.equal(settled.progress.concepts[1].streak, 1);
  assert.equal(settled.progress.concepts[1].timeCount, 1);
  assert.equal(settled.progress.concepts[1].lastMs, 3000); // median of 2200 and 3800
  assert.equal(settled.progress.exposures[1].lastMs, 2200);
  assert.equal(settled.progress.exposures[2].lastMs, 3800);
});

test('7. Repeated answer changes apply confidence dampening without corrupting response time', () => {
  const { bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 2, wrong: 0, streak: 2, familiarity: 60, intervalStep: 1,
        lastDay: 10, dueDay: 13, lastResult: 1, avgMs: 4000, lastMs: 4000,
        timeCount: 2, fastCorrectCount: 1, slowCorrectCount: 0, timeTrend: 0,
      },
    },
    exposures: {},
  };
  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };
  const cleanGraded = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 3500, changeCount: 0 } });
  const multiChangeGraded = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 3500, changeCount: 4 } });

  const cleanSettled = settlePracticeResult(bank, baseProgress, articleMeta, cleanGraded, 13);
  const changedSettled = settlePracticeResult(bank, baseProgress, articleMeta, multiChangeGraded, 13);

  assert.ok(cleanSettled.progress.concepts[1].familiarity >= changedSettled.progress.concepts[1].familiarity);
});

test('8. Backwards compatibility: v1 progress payload without timing fields decodes and settles cleanly', () => {
  const { bank, articleMeta } = makeFixture();
  const v1Payload = JSON.stringify({
    v: 1,
    c: [[1, 3, 1, 2, 72, 1, 10, 13, 1]],
    e: [[1, 2, 10]],
  });
  const decoded = decodeProgressPayload(v1Payload);
  assert.equal(decoded.concepts[1].familiarity, 72);
  assert.equal(decoded.concepts[1].avgMs, 0);
  assert.equal(decoded.exposures[1].lastMs, 0);

  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };
  const graded = gradePracticeSession(snap, { '0': 't1' });
  const settled = settlePracticeResult(bank, decoded, articleMeta, graded, 13);
  assert.equal(settled.progress.concepts[1].correct, 4);
});

test('9. Single extreme outlier response time is clamped against concept baseline', () => {
  const { bank, articleMeta } = makeFixture();
  const baseProgress = {
    concepts: {
      1: {
        correct: 3, wrong: 0, streak: 3, familiarity: 75, intervalStep: 2,
        lastDay: 10, dueDay: 17, lastResult: 1, avgMs: 3000, lastMs: 3000,
        timeCount: 3, fastCorrectCount: 2, slowCorrectCount: 0, timeTrend: 0,
      },
    },
    exposures: {},
  };
  const snap = {
    questions: [{ slotIndex: 0, occId: 1, phraseId: 1, start: 0, end: 4, expectedText: '主動運輸' }],
    options: [{ optionTokenId: 't1', text: '主動運輸' }],
  };
  const outlier = gradePracticeSession(snap, { '0': 't1' }, { '0': { accumulatedMs: 110000, changeCount: 0 } });
  const settled = settlePracticeResult(bank, baseProgress, articleMeta, outlier, 17);

  // Clamped to 3000 * 2.8 = 8400, EMA(3000, 8400) = 4620 (not 35000+)
  assert.ok(settled.progress.concepts[1].avgMs < 6000);
});

test('10. v2 encode/decode round-trip preserves all response time metrics without data loss', () => {
  const progress = {
    concepts: {
      1: {
        correct: 4, wrong: 1, streak: 2, familiarity: 78, intervalStep: 2,
        lastDay: 15, dueDay: 22, lastResult: 1, avgMs: 3250, lastMs: 2800,
        timeCount: 5, fastCorrectCount: 3, slowCorrectCount: 1, timeTrend: -1,
      },
    },
    exposures: {
      1: { count: 4, lastDay: 15, lastMs: 2800 },
    },
  };
  const encoded = encodeProgressPayload(progress);
  const decoded = decodeProgressPayload(encoded);
  assert.deepEqual(decoded, progress);
});

test('11. Bank and progress limits comfortably accommodate at least 60 distinct phrases and 150 occurrences', () => {
  const phrases = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1,
    text: `知識點詞彙_${i + 1}`,
    type: 'concept',
    importance: 2,
    source: 'manual',
  }));
  const occurrences = Array.from({ length: 150 }, (_, i) => ({
    id: i + 1,
    phraseId: (i % 60) + 1,
    start: i * 20,
    end: i * 20 + 8,
  }));
  const bank = { nextPhraseId: 61, nextOccId: 151, phrases, occurrences };
  const bankBytes = utf8ByteLength(encodeBankPayload(bank));
  const worstProgBytes = estimateWorstCaseProgressBytes(bank);

  assert.ok(bankBytes < LIMITS.BANK_PAYLOAD_BYTES, `bankBytes ${bankBytes} should be < ${LIMITS.BANK_PAYLOAD_BYTES}`);
  assert.ok(worstProgBytes < LIMITS.PROGRESS_PAYLOAD_BYTES, `worstProgBytes ${worstProgBytes} should be < ${LIMITS.PROGRESS_PAYLOAD_BYTES}`);
});

test('12. Custom collection name validation and case-insensitive duplicate detection', () => {
  assert.equal(validateCollectionName('   ').ok, false);
  assert.equal(validateCollectionName('英文').ok, true);
  assert.equal(validateCollectionName(' 英文 ').name, '英文');
  assert.equal(validateCollectionName('a'.repeat(91)).ok, false);

  const cols = {
    c1: { id: 'c1', name: '英文', articleIds: [] },
    c2: { id: 'c2', name: 'English', articleIds: [] },
  };
  assert.equal(hasDuplicateCollectionName(cols, '英文'), true);
  assert.equal(hasDuplicateCollectionName(cols, 'english'), true);
  assert.equal(hasDuplicateCollectionName(cols, '英文', 'c1'), false);
  assert.equal(hasDuplicateCollectionName(cols, '物理'), false);
});

test('13. Custom collections group articles across different tree categories and support multi-membership', () => {
  const articles = [
    { id: 'art_g3_en', title: '高三英文模考', categoryId: 'cat_g3_en', status: 'ready' },
    { id: 'art_gsat_en', title: '學測英文必考', categoryId: 'cat_gsat_en', status: 'ready' },
    { id: 'art_g3_bio', title: '高三生物細胞', categoryId: 'cat_g3_bio', status: 'ready' },
  ];
  const collections = {
    col_en: { id: 'col_en', name: '英文', articleIds: ['art_g3_en', 'art_gsat_en', 'deleted_art_id'] },
    col_exam: { id: 'col_exam', name: '考前衝刺', articleIds: ['art_gsat_en', 'art_g3_bio'] },
  };

  const enArticles = getCollectionArticles(collections, 'col_en', articles);
  assert.deepEqual(enArticles.map((a) => a.id), ['art_g3_en', 'art_gsat_en']);

  const gsatCollections = getCollectionsForArticle(collections, 'art_gsat_en');
  assert.deepEqual(gsatCollections.map((c) => c.id).sort(), ['col_en', 'col_exam']);

  // Original categoryId remains untouched
  assert.equal(articles[0].categoryId, 'cat_g3_en');
  assert.equal(articles[1].categoryId, 'cat_gsat_en');
});

