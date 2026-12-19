/* =========================================================
   個人知識庫與隨機挖空複習平台｜app.js (v2.2)
   ========================================================= */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  query,
  where,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

import {
  LIMITS,
  utf8ByteLength,
  getLocalStudyDay,
  formatStudyDay,
  truncateUtf8,
  normalizeContent,
  unwrapHardLineBreaks,
  dehyphenateEnglish,
  countTextStats,
  makeSummary,
  extractTextFromFile,
  validateCategoryName,
  hasSiblingDuplicateName,
  getDescendantCategoryIds,
  validateCategoryMove,
  flattenCategoryTree,
  createEmptyBank,
  encodeBankPayload,
  decodeBankPayload,
  createEmptyProgress,
  encodeProgressPayload,
  decodeProgressPayload,
  estimateWorstCaseProgressBytes,
  addPhraseToBank,
  importAiCandidatesToBank,
  removePhraseFromBank,
  refillAllBankOccurrences,
  buildAiAnalysisPrompt,
  parseAiCandidatesJson,
  splitIntoParagraphs,
  selectArticle,
  buildPracticeSnapshot,
  gradePracticeSession,
  computeConceptSummary,
  settlePracticeResult,
  getPhraseKindLabel,
  validateCollectionName,
  hasDuplicateCollectionName,
  getCollectionArticles,
  getCollectionsForArticle,
} from './core.js';
import {
  renderRichContent,
  appendFormattedText,
} from './richRender.js';

// ==================== 0. Firebase 設定（請填入你的專案設定） ====================
// 若 Firebase Console 提供的 CDN 版本與上方 10.14.1 不同，可同步調整 import URL 版號


const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCI9OJo-hZdpd2sszGumnQ2H7k40zQa5c8",
  authDomain: "cloze-kb.firebaseapp.com",
  databaseURL: "https://cloze-kb-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "cloze-kb",
  storageBucket: "cloze-kb.firebasestorage.app",
  messagingSenderId: "355038838495",
  appId: "1:355038838495:web:7b3768e778af05b1d0f36a",
  measurementId: "G-HYMVDDZH5F"
};

const CONFIG_READY = Boolean(
  FIREBASE_CONFIG.apiKey && !FIREBASE_CONFIG.apiKey.startsWith('YOUR_'),
);

const app = CONFIG_READY ? initializeApp(FIREBASE_CONFIG) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;

// 常數鍵名
const CAT_ALL = '__ALL__';
const CAT_UNCATEGORIZED = '__UNCATEGORIZED__';
const AI_BACKEND_URL = 'https://cloze-kb-ai-backend-311205023622.us-east1.run.app';
const IDB_NAME = 'cloze_kb_cache_v1';
const IDB_STORE = 'articles';
const BATCH_DELETE_CHUNK = 400;

// ==================== 1. 全域狀態 ====================
const state = {
  user: null,
  authTab: 'login',
  activeView: 'dashboard',
  categoryNodes: {}, // { [id]: { id, name, parentId } }
  categoryRev: 0,
  customCollections: {}, // { [id]: { id, name, articleIds: string[], createdAt, updatedAt } }
  articles: [], // articleMeta 陣列（不含 deleting）
  selectedCategoryId: CAT_ALL,
  selectedCollectionId: null,
  searchQuery: '',
  searchStatus: 'all',
  sortBy: 'recent_created',
  deepSearchHits: null, // Set<articleId> | null
  deepSearchActiveQuery: '',
  inProgressSession: null, // { id, articleId, articleTitle, updatedAt, ... }
  errorTab: 'weak',
  errorItemsCache: [],
  lastPracticedArticleId: null,
  todayCompletedCount: 0,
  aiService: {
    checked: false,
    available: false,
    busy: false,
    lastError: '',
  },

  // 匯入視窗狀態
  importSourceType: 'paste',

  // 題庫檢視狀態
  bank: {
    articleId: null,
    content: '',
    data: createEmptyBank(),
    progress: createEmptyProgress(),
    bankRev: 0,
    selectedPhraseId: null,
  },

  // 練習狀態
  practice: {
    sessionId: null,
    articleId: null,
    articleTitle: '',
    scopeType: 'all',
    scopeCategoryId: null,
    revision: 0,
    content: '',
    snapshot: null,
    draftAnswers: {}, // { [slotIndexStr]: optionTokenId }
    timing: {
      activeMs: 0,
      lastTickAt: null,
      paused: true,
      slots: {}, // { [slotIndexStr]: { presentedAtMs, firstFilledMs, lastChangedMs, accumulatedMs, changeCount } }
    },
    slotNodes: new Map(),
    chipNodes: new Map(),
    domBuiltKey: null,
    viewMode: 'focus', // 'focus' | 'full'
    activeSlotIndex: 0,
    selectedChipId: null,
    selectedSlotIndex: null,
    saveTimer: null,
    saveChain: Promise.resolve(),
    isSubmitting: false,
    conflictHalted: false,
    justDragged: false,
    lastResult: null,
  },
};

// ==================== 2. DOM 與訊息輔助函式 ====================
const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
      }
    } else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number'
      ? document.createTextNode(String(child))
      : child);
  }
  return node;
}

function clearNode(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

function showToast(message, type = 'info', duration = 3400) {
  const container = $('toast-container');
  const cls = type === 'success'
    ? 'toast toast-success'
    : type === 'warn'
      ? 'toast toast-warn'
      : type === 'error'
        ? 'toast toast-error'
        : 'toast';
  const node = el('div', { className: cls, textContent: message });
  container.appendChild(node);
  setTimeout(() => {
    node.remove();
  }, duration);
}

function setLoading(active, text = '載入中...') {
  const overlay = $('global-loader');
  $('global-loader-text').textContent = text;
  overlay.classList.toggle('hidden', !active);
}

function setSyncStatus(mode, text) {
  const pill = $('sync-status');
  pill.className = `status-pill ${mode === 'ok' ? 'status-ok' : mode === 'warn' ? 'status-warn' : 'status-err'}`;
  pill.textContent = text;
}

function formatErr(err) {
  if (!err) return '發生未知錯誤';
  const code = err.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return '電子郵件或密碼不正確。';
  }
  if (code === 'auth/email-already-in-use') return '此電子郵件已註冊過，請直接登入。';
  if (code === 'auth/weak-password') return '密碼強度不足，請至少輸入 6 個字元。';
  if (code === 'auth/invalid-email') return '電子郵件格式不正確。';
  if (code === 'auth/popup-blocked') return '瀏覽器擋住了登入彈窗，請改用電子郵件／密碼或允許彈窗。';
  if (code === 'auth/popup-closed-by-user') return '登入視窗已關閉。';
  if (code === 'permission-denied') return '權限不足或安全規則阻擋（請確認已發布最新 firestore.rules）。';
  if (code === 'unavailable') return '目前無法連線至雲端資料庫，請確認網路狀態後再試。';
  return err.message || String(err);
}

function openGenericModal(title, bodyNodes, footerNodes) {
  $('modal-generic-title').textContent = title;
  const body = $('modal-generic-body');
  const footer = $('modal-generic-footer');
  clearNode(body);
  clearNode(footer);
  for (const n of (Array.isArray(bodyNodes) ? bodyNodes : [bodyNodes])) {
    if (n) body.appendChild(n);
  }
  for (const n of (Array.isArray(footerNodes) ? footerNodes : [footerNodes])) {
    if (n) footer.appendChild(n);
  }
  $('modal-generic').classList.remove('hidden');
}

function closeModal(id) {
  const node = $(id);
  if (node) node.classList.add('hidden');
}

function confirmDialog({ title, message, confirmLabel = '確認', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      closeModal('modal-generic');
      resolve(val);
    };
    const msgEl = el('p', { className: 'hint', textContent: message });
    const btnCancel = el('button', {
      type: 'button',
      className: 'btn btn-outline',
      textContent: '取消',
      onclick: () => done(false),
    });
    const btnOk = el('button', {
      type: 'button',
      className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
      textContent: confirmLabel,
      onclick: () => done(true),
    });
    openGenericModal(title, [msgEl], [btnCancel, btnOk]);
  });
}

function setProgressBar(fillEl, bytes, maxBytes) {
  const pct = maxBytes > 0 ? Math.min(100, (bytes / maxBytes) * 100) : 0;
  fillEl.style.width = `${pct}%`;
  fillEl.classList.toggle('warn', pct >= 75 && pct < 92);
  fillEl.classList.toggle('danger', pct >= 92 || bytes > maxBytes);
}

// ==================== 3. Firestore 路徑輔助 ====================
function uid() {
  return state.user ? state.user.uid : null;
}
function catTreeRef(u = uid()) { return doc(db, 'users', u, 'categoryTree', 'main'); }
function settingsRef(u = uid()) { return doc(db, 'users', u, 'settings', 'main'); }
function metaCol(u = uid()) { return collection(db, 'users', u, 'articleMeta'); }
function metaRef(id, u = uid()) { return doc(db, 'users', u, 'articleMeta', id); }
function bodyRef(id, u = uid()) { return doc(db, 'users', u, 'articleBodies', id); }
function bankRef(id, u = uid()) { return doc(db, 'users', u, 'articleBanks', id); }
function progRef(id, u = uid()) { return doc(db, 'users', u, 'articleProgress', id); }
function sessionsCol(u = uid()) { return collection(db, 'users', u, 'practiceSessions'); }
function sessionRef(id, u = uid()) { return doc(db, 'users', u, 'practiceSessions', id); }

function getLastPracticedKey(u = uid()) {
  return `cloze_kb_last_art_${u}`;
}

function genId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ==================== 4. IndexedDB 本機全文搜尋快取 ====================
let idbPromise = null;

function openIdb() {
  if (!window.indexedDB) return Promise.resolve(null);
  if (!idbPromise) {
    idbPromise = new Promise((resolve) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }
  return idbPromise;
}

async function idbGetAllForUser(u = uid()) {
  const idb = await openIdb();
  if (!idb || !u) return [];
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).getAll();
    req.onsuccess = () => {
      const list = Array.isArray(req.result) ? req.result : [];
      resolve(list.filter((item) => item && item.uid === u));
    };
    req.onerror = () => resolve([]);
  });
}

async function idbGetOne(articleId, u = uid()) {
  const idb = await openIdb();
  if (!idb || !u || !articleId) return null;
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(`${u}_${articleId}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

function saveOfflineWorkspaceMeta(u = uid()) {
  if (!u) return;
  try {
    localStorage.setItem(`cloze_kb_offline_meta_${u}`, JSON.stringify({
      categoryNodes: state.categoryNodes,
      categoryRev: state.categoryRev,
      customCollections: state.customCollections,
      articles: state.articles,
      savedAt: Date.now(),
    }));
  } catch {}
}

function loadOfflineWorkspaceMeta(u = uid()) {
  if (!u) return null;
  try {
    const raw = localStorage.getItem(`cloze_kb_offline_meta_${u}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getPendingSyncQueue(u = uid()) {
  if (!u) return [];
  try {
    const raw = localStorage.getItem(`cloze_kb_pending_sync_${u}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setPendingSyncQueue(queue, u = uid()) {
  if (!u) return;
  try {
    if (queue.length === 0) localStorage.removeItem(`cloze_kb_pending_sync_${u}`);
    else localStorage.setItem(`cloze_kb_pending_sync_${u}`, JSON.stringify(queue));
  } catch {}
}

async function precacheReadyArticles(articles) {
  const ready = articles.filter((a) => a.status === 'ready').slice(0, 30);
  for (const art of ready) {
    try {
      const existing = await idbGetOne(art.id);
      if (existing && existing.content && existing.bank && existing.bankRev === art.bankRev && existing.progress) {
        continue;
      }
      const [bSnap, kSnap, pSnap] = await Promise.all([
        getDoc(bodyRef(art.id)),
        getDoc(bankRef(art.id)),
        getDoc(progRef(art.id)),
      ]);
      if (!bSnap.exists() || !kSnap.exists()) continue;
      await idbPut({
        key: `${uid()}_${art.id}`,
        uid: uid(),
        articleId: art.id,
        title: art.title,
        summary: art.summary || '',
        content: bSnap.data().content || '',
        bank: decodeBankPayload(kSnap.data().payload),
        bankRev: art.bankRev || 0,
        progress: pSnap.exists() ? decodeProgressPayload(pSnap.data().payload) : createEmptyProgress(),
        updatedAt: Date.now(),
      });
    } catch {
      break;
    }
  }
}

async function syncPendingOfflineResults() {
  const u = uid();
  if (!u || !navigator.onLine) return 0;
  const queue = getPendingSyncQueue(u);
  if (queue.length === 0) return 0;

  const remaining = [];
  let syncedCount = 0;

  for (const item of queue) {
    try {
      const sesId = item.sessionId.startsWith('offline_') ? genId('ses') : item.sessionId;
      await runTransaction(db, async (tx) => {
        const sRef = sessionRef(sesId);
        const mRef = metaRef(item.articleId);
        const kRef = bankRef(item.articleId);
        const prRef = progRef(item.articleId);

        const [sSnap, mSnap, kSnap, prSnap] = await Promise.all([
          tx.get(sRef), tx.get(mRef), tx.get(kRef), tx.get(prRef),
        ]);
        if (!mSnap.exists() || mSnap.data().status === 'deleting') return;

        const snapshot = JSON.parse(item.questionSnapshot);
        const graded = gradePracticeSession(snapshot, item.draftAnswers, item.timingSlots);
        const bank = kSnap.exists() ? decodeBankPayload(kSnap.data().payload) : createEmptyBank();
        const curProg = prSnap.exists() ? decodeProgressPayload(prSnap.data().payload) : createEmptyProgress();
        const settled = settlePracticeResult(bank, curProg, mSnap.data(), graded, item.todayDay);
        const progPayload = encodeProgressPayload(settled.progress);
        const now = item.completedAt || Date.now();

        if (prSnap.exists()) tx.update(prRef, { payload: progPayload, updatedAt: now });
        else tx.set(prRef, { payload: progPayload, updatedAt: now });
        tx.update(mRef, { ...settled.metaPatch, updatedAt: now });

        if (!sSnap.exists()) {
          tx.set(sRef, {
            articleId: item.articleId,
            articleTitle: mSnap.data().title || '',
            scopeType: item.scopeType || 'all',
            scopeCategoryId: item.scopeCategoryId || null,
            status: 'completed',
            revision: 1,
            questionSnapshot: item.questionSnapshot,
            draftAnswers: item.draftAnswers,
            resultSnapshot: JSON.stringify(graded),
            completedAt: now,
            createdAt: now,
            updatedAt: now,
          });
        } else if (sSnap.data().status === 'in_progress') {
          tx.update(sRef, {
            status: 'completed',
            revision: (sSnap.data().revision || 0) + 1,
            draftAnswers: item.draftAnswers,
            resultSnapshot: JSON.stringify(graded),
            completedAt: now,
            updatedAt: now,
          });
        }
      });
      syncedCount += 1;
    } catch {
      remaining.push(item);
    }
  }

  setPendingSyncQueue(remaining, u);
  if (syncedCount > 0) {
    showToast(`已自動同步 ${syncedCount} 筆離線完成的練習紀錄！`, 'success', 4500);
    setSyncStatus('ok', '已同步');
  }
  return syncedCount;
}

async function idbPut(entry) {
  const idb = await openIdb();
  if (!idb) return;
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function idbDeleteArticle(articleId, u = uid()) {
  const idb = await openIdb();
  if (!idb || !u) return;
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(`${u}:${articleId}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function idbClearUser(u = uid()) {
  const idb = await openIdb();
  if (!idb || !u) return;
  const rows = await idbGetAllForUser(u);
  if (rows.length === 0) return;
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    for (const r of rows) store.delete(r.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function refreshIdbCacheInfo() {
  const label = $('idb-cache-info');
  if (!label || !uid()) return;
  const rows = await idbGetAllForUser();
  const totalBytes = rows.reduce((sum, r) => sum + (r.byteSize || 0) + utf8ByteLength(r.bankPayload || ''), 0);
  const kb = (totalBytes / 1000).toFixed(1);
  label.textContent = `目前本機已快取 ${rows.length} 篇文章（約 ${kb} KB）。清除後下次搜尋全文再重新下載。`;
}

// ==================== 5. 檢視切換與導覽 ====================
function switchView(viewName) {
  if (state.activeView === 'practice' && viewName !== 'practice') {
    pausePracticeTimer();
  }
  state.activeView = viewName;
  const viewIds = [
    'dashboard', 'library', 'bank', 'practice-entry',
    'practice', 'result', 'errors', 'settings',
  ];
  for (const v of viewIds) {
    const node = $(`view-${v}`);
    if (node) node.classList.toggle('hidden', v !== viewName);
  }
  const activeNav = (viewName === 'bank')
    ? 'library'
    : (viewName === 'practice' || viewName === 'result')
      ? 'practice-entry'
      : viewName;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === activeNav);
  });

  if (viewName === 'dashboard') renderDashboard();
  else if (viewName === 'library') { renderCategoryTree(); renderCollectionList(); renderArticleList(); }
  else if (viewName === 'bank') { checkAiServiceStatus(); }
  else if (viewName === 'practice-entry') renderPracticeEntry();
  else if (viewName === 'practice') { resumePracticeTimer(); updateAnswerBarPadding(); }
  else if (viewName === 'errors') loadAndRenderErrors();
  else if (viewName === 'settings') { checkAiServiceStatus(); refreshIdbCacheInfo(); }

  window.scrollTo({ top: 0, behavior: 'auto' });
}

// ==================== 6. 資料載入與殘留清理 ====================
async function loadWorkspace() {
  setLoading(true, '正在同步雲端知識庫...');
  try {
    if (!navigator.onLine) throw new Error('OFFLINE');
    setSyncStatus('warn', '同步中');
    await syncPendingOfflineResults();

    // 1. 平行載入分類樹與使用者設定（含自訂分類）
    const [treeSnap, settingsSnap] = await Promise.all([
      getDoc(catTreeRef()),
      getDoc(settingsRef()),
    ]);
    if (treeSnap.exists()) {
      const data = treeSnap.data();
      state.categoryNodes = (data.nodes && typeof data.nodes === 'object') ? data.nodes : {};
      state.categoryRev = Number.isInteger(data.rev) ? data.rev : 0;
    } else {
      state.categoryNodes = {};
      state.categoryRev = 0;
    }
    if (settingsSnap.exists()) {
      const sData = settingsSnap.data();
      state.customCollections = (sData.customCollections && typeof sData.customCollections === 'object')
        ? sData.customCollections
        : {};
    } else {
      state.customCollections = {};
    }

    // 2. 載入輕量文章主表
    const metaSnap = await getDocs(metaCol());
    const activeArticles = [];
    const deletingIds = [];
    metaSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d.status === 'deleting') {
        deletingIds.push(docSnap.id);
      } else {
        activeArticles.push({ id: docSnap.id, ...d });
      }
    });
    activeArticles.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    state.articles = activeArticles;
    saveOfflineWorkspaceMeta();

    // 3. 檢查是否有未完成的練習草稿
    const qInProg = query(sessionsCol(), where('status', '==', 'in_progress'));
    const sSnap = await getDocs(qInProg);
    const inProgs = [];
    sSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (activeArticles.some((a) => a.id === d.articleId)) {
        inProgs.push({ id: docSnap.id, ...d });
      }
    });
    inProgs.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    state.inProgressSession = inProgs[0] || null;

    // 4. 讀取上次練習文章 ID（本機記憶）
    try {
      state.lastPracticedArticleId = localStorage.getItem(getLastPracticedKey()) || null;
    } catch {
      state.lastPracticedArticleId = null;
    }

    setSyncStatus('ok', '已同步');

    if (deletingIds.length > 0) {
      resumeDeletingArticles(deletingIds).catch(() => {});
    }

    // 背景預先快取已建題庫文章供離線練習
    precacheReadyArticles(activeArticles).catch(() => {});

    renderDashboard();
    renderCategoryTree();
    renderCollectionList();
    renderArticleList();
    renderPracticeEntry();
  } catch (err) {
    const cached = loadOfflineWorkspaceMeta();
    if (cached && Array.isArray(cached.articles)) {
      state.categoryNodes = cached.categoryNodes || {};
      state.categoryRev = cached.categoryRev || 0;
      state.customCollections = cached.customCollections || {};
      state.articles = cached.articles;
      setSyncStatus('warn', '離線模式');
      showToast('目前已切換至離線模式，可正常瀏覽知識庫與進行離線練習。', 'warn', 4500);
      renderDashboard();
      renderCategoryTree();
      renderCollectionList();
      renderArticleList();
      renderPracticeEntry();
    } else {
      setSyncStatus('err', '同步失敗');
      showToast(`載入失敗：${formatErr(err)}`, 'error', 5000);
    }
  } finally {
    setLoading(false);
  }
}

async function resumeDeletingArticles(articleIds) {
  for (const id of articleIds) {
    try {
      await finishDeleteArticlePipeline(id);
    } catch {
      // 留待下次啟動重試
    }
  }
}

async function finishDeleteArticlePipeline(articleId) {
  // 階段 2：每批最多 400 筆刪除對應 practiceSessions
  const qSess = query(sessionsCol(), where('articleId', '==', articleId));
  const sessSnap = await getDocs(qSess);
  const refs = sessSnap.docs.map((d) => d.ref);
  for (let i = 0; i < refs.length; i += BATCH_DELETE_CHUNK) {
    const batch = writeBatch(db);
    for (const r of refs.slice(i, i + BATCH_DELETE_CHUNK)) {
      batch.delete(r);
    }
    await batch.commit();
  }

  // 階段 3：刪除題庫、進度、正文
  const subBatch = writeBatch(db);
  subBatch.delete(bankRef(articleId));
  subBatch.delete(progRef(articleId));
  subBatch.delete(bodyRef(articleId));
  await subBatch.commit();

  // 階段 4：最後才刪除文章主表
  await deleteDoc(metaRef(articleId));
  await idbDeleteArticle(articleId);
}

// ==================== 7. 儀表板渲染 ====================
function getCategoryPath(catId) {
  if (!catId) return '未分類';
  const parts = [];
  let curr = state.categoryNodes[catId];
  const seen = new Set();
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    parts.unshift(curr.name);
    curr = curr.parentId ? state.categoryNodes[curr.parentId] : null;
  }
  return parts.length > 0 ? parts.join(' / ') : '未分類';
}

function isArticleDue(art, todayDay) {
  if (art.status !== 'ready') return false;
  if ((art.practiceCount || 0) === 0) return true;
  if (art.nextArticleDueDay !== null && art.nextArticleDueDay !== undefined && art.nextArticleDueDay <= todayDay) {
    return true;
  }
  return (art.dueConceptCount || 0) > 0;
}

function renderDashboard() {
  const todayDay = getLocalStudyDay();
  const arts = state.articles;

  let totalPhrases = 0;
  let totalSessions = 0;
  let totalAnswers = 0;
  let totalCorrect = 0;
  let dueArticles = 0;
  let weakConcepts = 0;
  let totalResponseMs = 0;
  let fastCorrectTotal = 0;
  let slowCorrectTotal = 0;
  let slowingConcepts = 0;
  let todayPracticedArticles = 0;

  for (const a of arts) {
    totalPhrases += a.phraseCount || 0;
    totalSessions += a.practiceCount || 0;
    totalAnswers += a.totalAnswers || 0;
    totalCorrect += a.totalCorrect || 0;
    totalResponseMs += a.totalResponseMs || 0;
    fastCorrectTotal += a.fastCorrectTotal || 0;
    slowCorrectTotal += a.slowCorrectTotal || 0;
    slowingConcepts += a.slowingConceptCount || 0;
    if (a.lastPracticedDay === todayDay) todayPracticedArticles += 1;
    if (isArticleDue(a, todayDay)) dueArticles += 1;
    weakConcepts += a.weakConceptCount || 0;
  }

  $('kpi-articles').textContent = String(arts.length);
  $('kpi-phrases').textContent = String(totalPhrases);
  $('kpi-sessions').textContent = String(totalSessions);
  if ($('kpi-today-sessions')) {
    $('kpi-today-sessions').textContent = String(Math.max(state.todayCompletedCount || 0, todayPracticedArticles));
  }
  $('kpi-answers').textContent = String(totalAnswers);
  $('kpi-accuracy').textContent = totalAnswers > 0
    ? `${Math.round((totalCorrect / totalAnswers) * 100)}%`
    : '—';
  $('kpi-due-articles').textContent = String(dueArticles);
  $('kpi-weak-concepts').textContent = String(weakConcepts);
  if ($('kpi-avg-time')) {
    $('kpi-avg-time').textContent = totalAnswers > 0 && totalResponseMs > 0
      ? `${(totalResponseMs / totalAnswers / 1000).toFixed(1)} 秒`
      : '—';
  }
  if ($('kpi-fast-rate')) {
    $('kpi-fast-rate').textContent = totalCorrect > 0 && (fastCorrectTotal + slowCorrectTotal) > 0
      ? `${Math.min(100, Math.round((fastCorrectTotal / totalCorrect) * 100))}%`
      : '—';
  }
  if ($('kpi-slow-correct')) $('kpi-slow-correct').textContent = String(slowCorrectTotal);
  if ($('kpi-slowing-concepts')) $('kpi-slowing-concepts').textContent = String(slowingConcepts);

  const resumeBanner = $('resume-banner-dash');
  resumeBanner.classList.toggle('hidden', !state.inProgressSession);

  // 分類學習統計（含子分類彙整）
  const tbody = $('dashboard-cat-stats');
  clearNode(tbody);

  const rows = [];
  const flat = flattenCategoryTree(state.categoryNodes);
  for (const cat of flat) {
    const descIds = new Set(getDescendantCategoryIds(state.categoryNodes, cat.id));
    const bucket = arts.filter((a) => a.categoryId && descIds.has(a.categoryId));
    if (bucket.length === 0 && cat.depth > 0) continue;
    rows.push({ label: cat.path, bucket });
  }
  const uncatBucket = arts.filter((a) => !a.categoryId || !state.categoryNodes[a.categoryId]);
  if (uncatBucket.length > 0) {
    rows.push({ label: '未分類', bucket: uncatBucket });
  }
  const sortedCols = Object.values(state.customCollections || {})
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));
  for (const col of sortedCols) {
    const colBucket = getCollectionArticles(state.customCollections, col.id, arts);
    rows.push({ label: `[自訂] ${col.name}`, bucket: colBucket });
  }

  if (rows.length === 0) {
    tbody.appendChild(el('tr', {}, [
      el('td', { colSpan: '5', className: 'muted center', textContent: '尚無文章，點上方「＋ 新增文章」開始建立知識庫。' }),
    ]));
    return;
  }

  for (const row of rows) {
    const sessions = row.bucket.reduce((s, a) => s + (a.practiceCount || 0), 0);
    const ans = row.bucket.reduce((s, a) => s + (a.totalAnswers || 0), 0);
    const cor = row.bucket.reduce((s, a) => s + (a.totalCorrect || 0), 0);
    const due = row.bucket.filter((a) => isArticleDue(a, todayDay)).length;
    const acc = ans > 0 ? `${Math.round((cor / ans) * 100)}%` : '—';

    tbody.appendChild(el('tr', {}, [
      el('td', { textContent: row.label }),
      el('td', { textContent: String(row.bucket.length) }),
      el('td', { textContent: String(sessions) }),
      el('td', { textContent: acc }),
      el('td', { textContent: String(due) }),
    ]));
  }
}

// ==================== 8. 分類樹管理 ====================
function countArticlesInSubtree(catId) {
  if (catId === CAT_ALL) return state.articles.length;
  if (catId === CAT_UNCATEGORIZED) {
    return state.articles.filter((a) => !a.categoryId || !state.categoryNodes[a.categoryId]).length;
  }
  const desc = new Set(getDescendantCategoryIds(state.categoryNodes, catId));
  return state.articles.filter((a) => a.categoryId && desc.has(a.categoryId)).length;
}

function updateLibraryPanelFooter() {
  const btnCatPrac = $('btn-cat-practice-selected');
  const btnManageCol = $('btn-col-manage-articles');
  if (!btnCatPrac) return;

  const activeCol = state.selectedCollectionId ? state.customCollections[state.selectedCollectionId] : null;
  if (activeCol) {
    btnCatPrac.disabled = false;
    btnCatPrac.textContent = `練習自訂分類「${activeCol.name}」`;
    if (btnManageCol) btnManageCol.classList.remove('hidden');
    return;
  }

  if (btnManageCol) btnManageCol.classList.add('hidden');
  btnCatPrac.textContent = '練習此分類（含子分類）';
  const isRealCat = state.selectedCategoryId !== CAT_ALL && state.selectedCategoryId !== CAT_UNCATEGORIZED;
  btnCatPrac.disabled = !isRealCat;
}

function renderCategoryTree() {
  const container = $('category-tree-list');
  clearNode(container);

  const makeRow = (id, label, count, actions = []) => {
    const isActive = !state.selectedCollectionId && state.selectedCategoryId === id;
    const row = el('div', {
      className: `cat-row ${isActive ? 'active' : ''}`,
      onclick: () => {
        state.selectedCollectionId = null;
        state.selectedCategoryId = id;
        renderCategoryTree();
        renderCollectionList();
        renderArticleList();
      },
    }, [
      el('div', { className: 'cat-label-wrap' }, [
        el('span', { className: 'cat-name', textContent: label }),
        el('span', { className: 'cat-count', textContent: String(count) }),
      ]),
      actions.length > 0 ? el('div', { className: 'cat-actions' }, actions) : null,
    ]);
    return row;
  };

  container.appendChild(makeRow(CAT_ALL, '全知識庫', countArticlesInSubtree(CAT_ALL)));
  container.appendChild(makeRow(CAT_UNCATEGORIZED, '未分類', countArticlesInSubtree(CAT_UNCATEGORIZED)));

  const byParent = new Map();
  for (const n of Object.values(state.categoryNodes)) {
    const p = n.parentId && state.categoryNodes[n.parentId] ? n.parentId : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  const visited = new Set();
  const buildBranch = (parentId) => {
    const kids = byParent.get(parentId) || [];
    const frag = document.createDocumentFragment();
    for (const n of kids) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      const actionBtns = [
        el('button', {
          type: 'button',
          className: 'btn-icon',
          title: '新增子分類',
          textContent: '＋',
          onclick: (e) => { e.stopPropagation(); openAddCategoryModal(n.id); },
        }),
        el('button', {
          type: 'button',
          className: 'btn-icon',
          title: '編輯／移動分類',
          textContent: '✎',
          onclick: (e) => { e.stopPropagation(); openEditCategoryModal(n.id); },
        }),
        el('button', {
          type: 'button',
          className: 'btn-icon',
          title: '刪除分類',
          textContent: '🗑',
          onclick: (e) => { e.stopPropagation(); handleDeleteCategory(n.id); },
        }),
      ];
      frag.appendChild(makeRow(n.id, n.name, countArticlesInSubtree(n.id), actionBtns));
      const subKids = byParent.get(n.id);
      if (subKids && subKids.length > 0) {
        const subWrap = el('div', { className: 'cat-children' });
        subWrap.appendChild(buildBranch(n.id));
        frag.appendChild(subWrap);
      }
    }
    return frag;
  };
  container.appendChild(buildBranch(null));
  updateLibraryPanelFooter();
}

function buildCategorySelectOptions(selectEl, { includeRootLabel = null, excludeIds = new Set(), selectedId = null } = {}) {
  clearNode(selectEl);
  if (includeRootLabel !== null) {
    selectEl.appendChild(el('option', {
      value: '',
      textContent: includeRootLabel,
      selected: !selectedId,
    }));
  }
  const flat = flattenCategoryTree(state.categoryNodes);
  for (const c of flat) {
    if (excludeIds.has(c.id)) continue;
    const indent = '　'.repeat(c.depth);
    selectEl.appendChild(el('option', {
      value: c.id,
      textContent: `${indent}${c.name}`,
      selected: selectedId === c.id,
    }));
  }
}

async function mutateCategoryTree(mutator) {
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(catTreeRef());
    const currentNodes = snap.exists() && snap.data().nodes ? { ...snap.data().nodes } : {};
    const currentRev = snap.exists() && Number.isInteger(snap.data().rev) ? snap.data().rev : 0;
    const nextNodes = mutator(currentNodes);
    const nextRev = currentRev + 1;
    if (snap.exists()) {
      tx.update(catTreeRef(), { nodes: nextNodes, rev: nextRev, updatedAt: Date.now() });
    } else {
      tx.set(catTreeRef(), { nodes: nextNodes, rev: nextRev, updatedAt: Date.now() });
    }
    state.categoryNodes = nextNodes;
    state.categoryRev = nextRev;
  });
}

function openAddCategoryModal(parentId = null) {
  const input = el('input', { type: 'text', maxlength: '60', placeholder: '例如：細胞學' });
  const errEl = el('p', { className: 'error-text hidden' });
  const parentName = parentId && state.categoryNodes[parentId]
    ? `將於「${state.categoryNodes[parentId].name}」底下建立子分類`
    : '將建立頂層分類';

  const submit = async () => {
    errEl.classList.add('hidden');
    try {
      const cleanName = validateCategoryName(input.value);
      await mutateCategoryTree((nodes) => {
        if (parentId && !nodes[parentId]) throw new Error('指定的父分類已不存在。');
        if (hasSiblingDuplicateName(nodes, parentId, cleanName)) {
          throw new Error('同一層已存在相同名稱的分類。');
        }
        const id = genId('cat');
        nodes[id] = { id, name: cleanName, parentId: parentId || null };
        return nodes;
      });
      closeModal('modal-generic');
      renderCategoryTree();
      renderDashboard();
      renderPracticeEntry();
      showToast(`已建立分類「${cleanName}」`, 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  openGenericModal('新增分類', [
    el('p', { className: 'hint small', textContent: parentName }),
    el('label', { className: 'field' }, [el('span', { textContent: '分類名稱' }), input]),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '建立', onclick: submit }),
  ]);
  setTimeout(() => input.focus(), 40);
}

function openEditCategoryModal(catId) {
  const node = state.categoryNodes[catId];
  if (!node) return;
  const nameInput = el('input', { type: 'text', maxlength: '60', value: node.name });
  const parentSelect = el('select');
  const descIds = new Set(getDescendantCategoryIds(state.categoryNodes, catId));
  buildCategorySelectOptions(parentSelect, {
    includeRootLabel: '（設為頂層分類）',
    excludeIds: descIds,
    selectedId: node.parentId || null,
  });
  const errEl = el('p', { className: 'error-text hidden' });

  const submit = async () => {
    errEl.classList.add('hidden');
    try {
      const cleanName = validateCategoryName(nameInput.value);
      const newParentId = parentSelect.value || null;
      await mutateCategoryTree((nodes) => {
        if (!nodes[catId]) throw new Error('分類已不存在。');
        const tempNodes = { ...nodes, [catId]: { ...nodes[catId], name: cleanName } };
        if (hasSiblingDuplicateName(tempNodes, newParentId, cleanName, catId)) {
          throw new Error('目標位置底下已存在相同名稱的分類。');
        }
        validateCategoryMove(tempNodes, catId, newParentId);
        tempNodes[catId].parentId = newParentId;
        return tempNodes;
      });
      closeModal('modal-generic');
      renderCategoryTree();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast('分類已更新', 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  openGenericModal('編輯／移動分類', [
    el('label', { className: 'field' }, [el('span', { textContent: '分類名稱' }), nameInput]),
    el('label', { className: 'field' }, [el('span', { textContent: '所屬上層分類' }), parentSelect]),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '儲存變更', onclick: submit }),
  ]);
}

async function handleDeleteCategory(catId) {
  const node = state.categoryNodes[catId];
  if (!node) return;

  const hasChild = Object.values(state.categoryNodes).some((n) => n.parentId === catId);
  if (hasChild) {
    showToast('此分類底下仍有子分類，請先移動或刪除子分類。', 'warn', 4200);
    return;
  }

  // 雲端二次確認是否有殘留文章
  const directArticles = state.articles.filter((a) => a.categoryId === catId);
  const qArt = query(metaCol(), where('categoryId', '==', catId));
  let cloudActiveCount = directArticles.length;
  try {
    const snap = await getDocs(qArt);
    cloudActiveCount = snap.docs.filter((d) => d.data().status !== 'deleting').length;
  } catch {
    // 使用本機檢核結果
  }

  if (cloudActiveCount > 0) {
    const targetSelect = el('select');
    buildCategorySelectOptions(targetSelect, {
      includeRootLabel: '移至「未分類」',
      excludeIds: new Set([catId]),
      selectedId: null,
    });
    const doMoveAndDelete = async () => {
      try {
        setLoading(true, '正在搬移文章並刪除分類...');
        const newCatId = targetSelect.value || null;
        const snap = await getDocs(query(metaCol(), where('categoryId', '==', catId)));
        const activeDocs = snap.docs.filter((d) => d.data().status !== 'deleting');
        for (let i = 0; i < activeDocs.length; i += BATCH_DELETE_CHUNK) {
          const batch = writeBatch(db);
          for (const d of activeDocs.slice(i, i + BATCH_DELETE_CHUNK)) {
            batch.update(d.ref, { categoryId: newCatId, updatedAt: Date.now() });
          }
          await batch.commit();
        }
        await mutateCategoryTree((nodes) => {
          delete nodes[catId];
          return nodes;
        });
        for (const a of state.articles) {
          if (a.categoryId === catId) a.categoryId = newCatId;
        }
        if (state.selectedCategoryId === catId) state.selectedCategoryId = CAT_ALL;
        closeModal('modal-generic');
        renderCategoryTree();
        renderArticleList();
        renderDashboard();
        renderPracticeEntry();
        showToast('已完成搬移並刪除空分類', 'success');
      } catch (err) {
        showToast(`操作失敗：${formatErr(err)}`, 'error');
      } finally {
        setLoading(false);
      }
    };

    openGenericModal('分類內仍有文章', [
      el('p', {
        className: 'hint',
        textContent: `「${node.name}」內尚有 ${cloudActiveCount} 篇文章。請先選擇要將這些文章搬移至哪個分類，系統會搬移後再刪除此空分類。`,
      }),
      el('label', { className: 'field' }, [el('span', { textContent: '搬移目標' }), targetSelect]),
    ], [
      el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
      el('button', { type: 'button', className: 'btn btn-danger', textContent: '搬移並刪除分類', onclick: doMoveAndDelete }),
    ]);
    return;
  }

  const ok = await confirmDialog({
    title: '刪除空分類',
    message: `確定要刪除分類「${node.name}」嗎？`,
    confirmLabel: '刪除',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '刪除分類中...');
    await mutateCategoryTree((nodes) => {
      delete nodes[catId];
      return nodes;
    });
    if (state.selectedCategoryId === catId) state.selectedCategoryId = CAT_ALL;
    renderCategoryTree();
    renderArticleList();
    renderDashboard();
    renderPracticeEntry();
    showToast(`已刪除分類「${node.name}」`, 'success');
  } catch (err) {
    showToast(`刪除失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

// ==================== 8.5 自訂分類（跨分類合輯） ====================
async function mutateCustomCollections(mutator) {
  await runTransaction(db, async (tx) => {
    const ref = settingsRef();
    const snap = await tx.get(ref);
    const current = (snap.exists() && snap.data().customCollections && typeof snap.data().customCollections === 'object')
      ? JSON.parse(JSON.stringify(snap.data().customCollections))
      : {};
    const next = mutator(current);
    tx.set(ref, { customCollections: next, updatedAt: Date.now() }, { merge: true });
    state.customCollections = next;
  });
  saveOfflineWorkspaceMeta();
}

function renderCollectionList() {
  const container = $('collection-list');
  if (!container) return;
  clearNode(container);

  const list = Object.values(state.customCollections || {})
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));

  if (list.length === 0) {
    container.appendChild(el('div', {
      className: 'cat-empty-hint',
      textContent: '尚未建立自訂分類，點右上角「＋」新增。',
    }));
    updateLibraryPanelFooter();
    return;
  }

  for (const col of list) {
    const count = getCollectionArticles(state.customCollections, col.id, state.articles).length;
    const isActive = state.selectedCollectionId === col.id;
    const actions = [
      el('button', {
        type: 'button',
        className: 'btn-icon',
        title: '管理收錄文章',
        textContent: '＋',
        onclick: (e) => { e.stopPropagation(); openManageCollectionArticlesModal(col.id); },
      }),
      el('button', {
        type: 'button',
        className: 'btn-icon',
        title: '重新命名自訂分類',
        textContent: '✎',
        onclick: (e) => { e.stopPropagation(); openRenameCollectionModal(col.id); },
      }),
      el('button', {
        type: 'button',
        className: 'btn-icon',
        title: '刪除自訂分類（不刪文章）',
        textContent: '🗑',
        onclick: (e) => { e.stopPropagation(); handleDeleteCollection(col.id); },
      }),
    ];

    container.appendChild(el('div', {
      className: `cat-row ${isActive ? 'active' : ''}`,
      onclick: () => {
        state.selectedCollectionId = col.id;
        renderCategoryTree();
        renderCollectionList();
        renderArticleList();
      },
    }, [
      el('div', { className: 'cat-label-wrap' }, [
        el('span', { className: 'cat-name', textContent: `# ${col.name}` }),
        el('span', { className: 'cat-count', textContent: String(count) }),
      ]),
      el('div', { className: 'cat-actions' }, actions),
    ]));
  }
  updateLibraryPanelFooter();
}

function buildArticlePickerWidget(initialSelectedIds = []) {
  const selected = new Set(initialSelectedIds);
  const searchInput = el('input', {
    type: 'search',
    placeholder: '搜尋文章標題或原分類（例如：英文、高三、學測）...',
  });
  const countHint = el('p', { className: 'hint small' });
  const listWrap = el('div', { className: 'picker-list' });

  const updateCount = () => {
    countHint.textContent = `已勾選 ${selected.size} 篇文章（不影響原本所屬的樹狀分類）`;
  };

  const renderRows = () => {
    clearNode(listWrap);
    const q = searchInput.value.trim().toLowerCase();
    const sortedArts = [...state.articles].sort((a, b) => {
      const aSel = selected.has(a.id) ? 0 : 1;
      const bSel = selected.has(b.id) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    const matched = sortedArts.filter((a) => {
      if (!q) return true;
      const catPath = getCategoryPath(a.categoryId).toLowerCase();
      return (a.title || '').toLowerCase().includes(q) || catPath.includes(q);
    });

    if (matched.length === 0) {
      listWrap.appendChild(el('div', {
        className: 'cat-empty-hint',
        textContent: state.articles.length === 0 ? '知識庫目前尚無文章，之後可隨時再加入。' : '找不到符合關鍵字的文章。',
      }));
      return;
    }

    for (const art of matched) {
      const cb = el('input', { type: 'checkbox' });
      cb.checked = selected.has(art.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(art.id);
        else selected.delete(art.id);
        updateCount();
      });
      const catPath = getCategoryPath(art.categoryId);
      const statusText = art.status === 'ready' ? '可練習' : '待建題庫';
      listWrap.appendChild(el('label', { className: 'picker-row' }, [
        cb,
        el('div', { className: 'picker-row-info' }, [
          el('span', { className: 'picker-row-title', textContent: art.title }),
          el('span', { className: 'picker-row-sub', textContent: `原分類：${catPath}・${statusText}` }),
        ]),
      ]));
    }
  };

  searchInput.addEventListener('input', renderRows);
  updateCount();
  renderRows();

  return {
    node: el('div', { className: 'stack-xs' }, [searchInput, countHint, listWrap]),
    getSelectedIds: () => Array.from(selected),
  };
}

function openAddCollectionModal() {
  const input = el('input', { type: 'text', maxlength: '60', placeholder: '例如：英文、考前總複習、易錯必背' });
  const errEl = el('p', { className: 'error-text hidden' });
  const picker = buildArticlePickerWidget([]);

  const submit = async () => {
    errEl.classList.add('hidden');
    const check = validateCollectionName(input.value);
    if (!check.ok) {
      errEl.textContent = check.message;
      errEl.classList.remove('hidden');
      return;
    }
    try {
      let createdId = null;
      const pickedIds = picker.getSelectedIds();
      await mutateCustomCollections((cols) => {
        if (hasDuplicateCollectionName(cols, check.name)) {
          throw new Error('已存在相同名稱的自訂分類。');
        }
        createdId = genId('col');
        const now = Date.now();
        cols[createdId] = {
          id: createdId,
          name: check.name,
          articleIds: pickedIds,
          createdAt: now,
          updatedAt: now,
        };
        return cols;
      });
      state.selectedCollectionId = createdId;
      closeModal('modal-generic');
      renderCategoryTree();
      renderCollectionList();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast(`已建立自訂分類「${check.name}」（收錄 ${pickedIds.length} 篇）`, 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  openGenericModal('新增獨立自訂分類', [
    el('p', { className: 'hint small', textContent: '自訂分類可將不同原分類（如「高三 / 英文」與「學測 / 英文」）的文章收錄到一起，不影響原本分類。' }),
    el('label', { className: 'field' }, [el('span', { textContent: '自訂分類名稱' }), input]),
    el('div', { className: 'field' }, [el('span', { textContent: '立即收錄現有文章（選填，之後可隨時增減）' }), picker.node]),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '建立自訂分類', onclick: submit }),
  ]);
  setTimeout(() => input.focus(), 40);
}

function openRenameCollectionModal(colId) {
  const col = state.customCollections[colId];
  if (!col) return;
  const input = el('input', { type: 'text', maxlength: '60', value: col.name });
  const errEl = el('p', { className: 'error-text hidden' });

  const submit = async () => {
    errEl.classList.add('hidden');
    const check = validateCollectionName(input.value);
    if (!check.ok) {
      errEl.textContent = check.message;
      errEl.classList.remove('hidden');
      return;
    }
    try {
      await mutateCustomCollections((cols) => {
        if (!cols[colId]) throw new Error('此自訂分類已不存在。');
        if (hasDuplicateCollectionName(cols, check.name, colId)) {
          throw new Error('已存在相同名稱的自訂分類。');
        }
        cols[colId] = { ...cols[colId], name: check.name, updatedAt: Date.now() };
        return cols;
      });
      closeModal('modal-generic');
      renderCollectionList();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast(`已更名為「${check.name}」`, 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  openGenericModal('重新命名自訂分類', [
    el('label', { className: 'field' }, [el('span', { textContent: '自訂分類名稱' }), input]),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '儲存', onclick: submit }),
  ]);
  setTimeout(() => input.focus(), 40);
}

async function handleDeleteCollection(colId) {
  const col = state.customCollections[colId];
  if (!col) return;
  const ok = await confirmDialog({
    title: '刪除自訂分類',
    message: `確定要刪除自訂分類「${col.name}」嗎？此操作只會移除此自訂分組，不會刪除任何文章、原分類或學習紀錄。`,
    confirmLabel: '刪除自訂分類',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '正在刪除自訂分類...');
    await mutateCustomCollections((cols) => {
      delete cols[colId];
      return cols;
    });
    if (state.selectedCollectionId === colId) {
      state.selectedCollectionId = null;
    }
    renderCategoryTree();
    renderCollectionList();
    renderArticleList();
    renderDashboard();
    renderPracticeEntry();
    showToast(`已刪除自訂分類「${col.name}」（原文章皆保留）`, 'success');
  } catch (err) {
    showToast(`刪除失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

function openManageCollectionArticlesModal(colId) {
  const col = state.customCollections[colId];
  if (!col) return;
  const existingIds = new Set(state.articles.map((a) => a.id));
  const currentValidIds = (col.articleIds || []).filter((id) => existingIds.has(id));
  const picker = buildArticlePickerWidget(currentValidIds);
  const errEl = el('p', { className: 'error-text hidden' });

  const submit = async () => {
    errEl.classList.add('hidden');
    const nextIds = picker.getSelectedIds();
    try {
      await mutateCustomCollections((cols) => {
        if (!cols[colId]) throw new Error('此自訂分類已不存在。');
        cols[colId] = { ...cols[colId], articleIds: nextIds, updatedAt: Date.now() };
        return cols;
      });
      closeModal('modal-generic');
      renderCollectionList();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast(`已更新「${col.name}」收錄文章（共 ${nextIds.length} 篇）`, 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  openGenericModal(`管理自訂分類「${col.name}」文章`, [
    picker.node,
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '儲存變更', onclick: submit }),
  ]);
}

function openAssignArticleCollectionsModal(art) {
  const selectedColIds = new Set(
    getCollectionsForArticle(state.customCollections, art.id).map((c) => c.id),
  );
  const listWrap = el('div', { className: 'picker-list' });
  const quickInput = el('input', { type: 'text', maxlength: '60', placeholder: '直接建立新自訂分類（例如：英文）' });
  const errEl = el('p', { className: 'error-text hidden' });

  const renderCheckboxes = () => {
    clearNode(listWrap);
    const cols = Object.values(state.customCollections || {})
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));
    if (cols.length === 0) {
      listWrap.appendChild(el('div', {
        className: 'cat-empty-hint',
        textContent: '尚未有任何自訂分類，可於下方直接輸入名稱建立並加入。',
      }));
      return;
    }
    for (const col of cols) {
      const cb = el('input', { type: 'checkbox' });
      cb.checked = selectedColIds.has(col.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedColIds.add(col.id);
        else selectedColIds.delete(col.id);
      });
      const count = getCollectionArticles(state.customCollections, col.id, state.articles).length;
      listWrap.appendChild(el('label', { className: 'picker-row' }, [
        cb,
        el('div', { className: 'picker-row-info' }, [
          el('span', { className: 'picker-row-title', textContent: `# ${col.name}` }),
          el('span', { className: 'picker-row-sub', textContent: `目前收錄 ${count} 篇文章` }),
        ]),
      ]));
    }
  };

  const handleQuickCreate = async () => {
    errEl.classList.add('hidden');
    const check = validateCollectionName(quickInput.value);
    if (!check.ok) {
      errEl.textContent = check.message;
      errEl.classList.remove('hidden');
      return;
    }
    try {
      let newId = null;
      await mutateCustomCollections((cols) => {
        if (hasDuplicateCollectionName(cols, check.name)) {
          throw new Error('已存在相同名稱的自訂分類。');
        }
        newId = genId('col');
        const now = Date.now();
        cols[newId] = {
          id: newId,
          name: check.name,
          articleIds: [art.id],
          createdAt: now,
          updatedAt: now,
        };
        return cols;
      });
      selectedColIds.add(newId);
      quickInput.value = '';
      renderCheckboxes();
      renderCollectionList();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast(`已建立並加入「${check.name}」`, 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  const submit = async () => {
    errEl.classList.add('hidden');
    try {
      await mutateCustomCollections((cols) => {
        const now = Date.now();
        for (const col of Object.values(cols)) {
          if (!col) continue;
          const prev = Array.isArray(col.articleIds) ? col.articleIds : [];
          const has = prev.includes(art.id);
          const want = selectedColIds.has(col.id);
          if (want && !has) {
            cols[col.id] = { ...col, articleIds: [...prev, art.id], updatedAt: now };
          } else if (!want && has) {
            cols[col.id] = { ...col, articleIds: prev.filter((id) => id !== art.id), updatedAt: now };
          }
        }
        return cols;
      });
      closeModal('modal-generic');
      renderCollectionList();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast('已更新此文章的自訂分類設定', 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    }
  };

  renderCheckboxes();

  openGenericModal(`設定「${art.title}」的自訂分類`, [
    el('p', { className: 'hint small', textContent: `原分類：${getCategoryPath(art.categoryId)}（勾選自訂分類不會改變原本分類）` }),
    listWrap,
    el('div', { className: 'quick-create-row' }, [
      quickInput,
      el('button', { type: 'button', className: 'btn btn-sm btn-outline', textContent: '建立並勾選', onclick: handleQuickCreate }),
    ]),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '儲存', onclick: submit }),
  ]);
}

// ==================== 9. 文章列表、搜尋與匯入建立 ====================
function getScopedArticles() {
  if (state.selectedCollectionId && state.customCollections[state.selectedCollectionId]) {
    return getCollectionArticles(state.customCollections, state.selectedCollectionId, state.articles);
  }
  const sel = state.selectedCategoryId;
  if (sel === CAT_ALL) return state.articles;
  if (sel === CAT_UNCATEGORIZED) {
    return state.articles.filter((a) => !a.categoryId || !state.categoryNodes[a.categoryId]);
  }
  const desc = new Set(getDescendantCategoryIds(state.categoryNodes, sel));
  return state.articles.filter((a) => a.categoryId && desc.has(a.categoryId));
}

function renderArticleList() {
  const listEl = $('article-list');
  clearNode(listEl);

  const activeCol = state.selectedCollectionId ? state.customCollections[state.selectedCollectionId] : null;
  const scopeLabel = activeCol
    ? `自訂分類：# ${activeCol.name}`
    : state.selectedCategoryId === CAT_ALL
      ? '全知識庫'
      : state.selectedCategoryId === CAT_UNCATEGORIZED
        ? '未分類'
        : getCategoryPath(state.selectedCategoryId);
  $('lib-scope-label').textContent = state.deepSearchHits
    ? `${scopeLabel}（全文與題庫搜尋結果：「${state.deepSearchActiveQuery}」）`
    : scopeLabel;

  const q = state.searchQuery.trim().toLowerCase();
  const statusFilter = state.searchStatus;
  const todayDay = getLocalStudyDay();

  const filtered = getScopedArticles().filter((a) => {
    if (statusFilter === 'due') {
      if (a.status !== 'ready' || !isArticleDue(a, todayDay)) return false;
    } else if (statusFilter !== 'all' && a.status !== statusFilter) {
      return false;
    }
    if (!q) return true;
    if (state.deepSearchHits && state.deepSearchActiveQuery === state.searchQuery.trim()) {
      return state.deepSearchHits.has(a.id);
    }
    return (a.title || '').toLowerCase().includes(q)
      || (a.summary || '').toLowerCase().includes(q);
  });

  filtered.sort((a, b) => {
    if (state.sortBy === 'familiarity_asc') {
      return (a.familiarity || 0) - (b.familiarity || 0);
    }
    if (state.sortBy === 'last_practiced') {
      return (b.lastPracticedDay ?? -1) - (a.lastPracticedDay ?? -1);
    }
    if (state.sortBy === 'due_first') {
      const aDue = isArticleDue(a, todayDay) ? 0 : 1;
      const bDue = isArticleDue(b, todayDay) ? 0 : 1;
      if (aDue !== bDue) return aDue - bDue;
      return (a.familiarity || 0) - (b.familiarity || 0);
    }
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  if (filtered.length === 0) {
    const emptyChildren = [
      el('p', {
        textContent: activeCol
          ? `自訂分類「${activeCol.name}」目前沒有符合條件的文章。`
          : state.articles.length === 0
            ? '目前還沒有任何文章，點擊右上角「＋ 新增文章」開始建立。'
            : '此範圍內沒有符合條件的文章。',
      }),
    ];
    if (activeCol) {
      emptyChildren.push(el('button', {
        type: 'button',
        className: 'btn btn-sm btn-primary mt-sm',
        textContent: '＋ 挑選文章加入此自訂分類',
        onclick: () => openManageCollectionArticlesModal(activeCol.id),
      }));
    }
    listEl.appendChild(el('div', { className: 'empty-state' }, emptyChildren));
    return;
  }

  for (const art of filtered) {
    const badges = [
      art.status === 'ready'
        ? el('span', { className: 'badge badge-ready', textContent: '可練習' })
        : el('span', { className: 'badge badge-needs', textContent: '待建題庫' }),
    ];
    if (art.status === 'ready' && isArticleDue(art, todayDay)) {
      badges.push(el('span', { className: 'badge badge-due', textContent: '待複習' }));
    }
    if ((art.weakConceptCount || 0) > 0) {
      badges.push(el('span', { className: 'badge badge-weak', textContent: `待補強 ${art.weakConceptCount}` }));
    }
    const artCols = getCollectionsForArticle(state.customCollections, art.id);
    for (const c of artCols) {
      badges.push(el('button', {
        type: 'button',
        className: 'badge badge-collection',
        title: `檢視自訂分類「${c.name}」`,
        textContent: `# ${c.name}`,
        onclick: () => {
          state.selectedCollectionId = c.id;
          renderCategoryTree();
          renderCollectionList();
          renderArticleList();
        },
      }));
    }

    const catText = getCategoryPath(art.categoryId);
    const accText = (art.totalAnswers || 0) > 0
      ? `${Math.round(((art.totalCorrect || 0) / art.totalAnswers) * 100)}%`
      : '—';
    const avgSec = art.avgResponseMs > 0 ? `${(art.avgResponseMs / 1000).toFixed(1)}s` : '—';
    const lastDayText = art.lastPracticedDay !== undefined && art.lastPracticedDay !== null
      ? formatStudyDay(art.lastPracticedDay)
      : '尚未練習';

    const card = el('article', { className: 'article-item' }, [
      el('div', { className: 'article-item-head' }, [
        el('div', { className: 'article-item-title', textContent: art.title }),
        el('div', { className: 'article-item-badges' }, badges),
      ]),
      el('p', { className: 'article-item-summary', textContent: art.summary || '' }),
      el('div', { className: 'article-item-meta' }, [
        el('span', { textContent: `分類：${catText}` }),
        el('span', { textContent: `題庫：${art.phraseCount || 0} 組 / ${art.occurrenceCount || 0} 位置` }),
        el('span', { textContent: `熟悉度：${art.familiarity || 0}%（正確率 ${accText}）` }),
        el('span', { textContent: `最近練習：${lastDayText}・均時 ${avgSec}` }),
      ]),
      el('div', { className: 'article-item-actions' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-primary',
          textContent: art.status === 'ready' ? '練習此篇' : '去建立題庫',
          onclick: () => (art.status === 'ready'
            ? startPractice({ scopeType: 'article', articleId: art.id })
            : openBankView(art.id)),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-outline',
          textContent: '管理題庫',
          onclick: () => openBankView(art.id),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-outline',
          textContent: '自訂分類',
          onclick: () => openAssignArticleCollectionsModal(art),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-outline',
          textContent: '重新命名／移動',
          onclick: () => openEditArticleMetaModal(art),
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-danger-outline',
          textContent: '刪除',
          onclick: () => handleDeleteArticle(art),
        }),
      ]),
    ]);
    listEl.appendChild(card);
  }
}

async function handleDeepSearch() {
  const kw = state.searchQuery.trim();
  if (!kw) {
    showToast('請先輸入關鍵字再搜尋全文與題庫。', 'warn');
    return;
  }

  const scoped = getScopedArticles();
  if (scoped.length === 0) {
    showToast('目前範圍沒有文章可搜尋。', 'warn');
    return;
  }

  const cachedRows = await idbGetAllForUser();
  const cacheMap = new Map(cachedRows.map((r) => [r.articleId, r]));

  const needBody = [];
  const needBankOnly = [];
  let estBytes = 0;

  for (const art of scoped) {
    const c = cacheMap.get(art.id);
    if (!c || typeof c.content !== 'string') {
      needBody.push(art);
      estBytes += (art.byteSize || 0) + 1500;
    } else if ((c.bankRev ?? -1) !== (art.bankRev ?? 0)) {
      needBankOnly.push({ art, content: c.content });
      estBytes += 1500;
    }
  }

  if (needBody.length > 0 || needBankOnly.length > 0) {
    const ok = await confirmDialog({
      title: '確認下載全文快取',
      message: `需從雲端補充下載 ${needBody.length} 篇正文與 ${needBankOnly.length} 份最新題庫（預估約 ${(estBytes / 1000).toFixed(1)} KB）。正文建檔後不可變，下載後會快取於本機供日後秒查。`,
      confirmLabel: '開始下載並搜尋',
    });
    if (!ok) return;
  }

  try {
    setLoading(true, '正在更新本機快取並搜尋全文...');
    for (const art of needBody) {
      const [bSnap, kSnap] = await Promise.all([getDoc(bodyRef(art.id)), getDoc(bankRef(art.id))]);
      const content = bSnap.exists() ? (bSnap.data().content || '') : '';
      const bankPayload = kSnap.exists() ? (kSnap.data().payload || '') : '';
      const entry = {
        key: `${uid()}:${art.id}`,
        uid: uid(),
        articleId: art.id,
        content,
        bankPayload,
        bankRev: art.bankRev ?? 0,
        byteSize: utf8ByteLength(content),
        cachedAt: Date.now(),
      };
      await idbPut(entry);
      cacheMap.set(art.id, entry);
    }

    for (const { art, content } of needBankOnly) {
      const kSnap = await getDoc(bankRef(art.id));
      const bankPayload = kSnap.exists() ? (kSnap.data().payload || '') : '';
      const entry = {
        key: `${uid()}:${art.id}`,
        uid: uid(),
        articleId: art.id,
        content,
        bankPayload,
        bankRev: art.bankRev ?? 0,
        byteSize: utf8ByteLength(content),
        cachedAt: Date.now(),
      };
      await idbPut(entry);
      cacheMap.set(art.id, entry);
    }

    const kwLower = kw.toLowerCase();
    const hits = new Set();
    for (const art of scoped) {
      if ((art.title || '').toLowerCase().includes(kwLower) || (art.summary || '').toLowerCase().includes(kwLower)) {
        hits.add(art.id);
        continue;
      }
      const c = cacheMap.get(art.id);
      if (!c) continue;
      if ((c.content || '').toLowerCase().includes(kwLower)) {
        hits.add(art.id);
        continue;
      }
      if (c.bankPayload) {
        try {
          const bank = decodeBankPayload(c.bankPayload);
          if (bank.phrases.some((p) => p.text.toLowerCase().includes(kwLower))) {
            hits.add(art.id);
          }
        } catch {
          // 忽略損壞快取
        }
      }
    }

    state.deepSearchHits = hits;
    state.deepSearchActiveQuery = kw;
    renderArticleList();
    showToast(`全文搜尋完成，共找到 ${hits.size} 篇文章`, 'success');
  } catch (err) {
    showToast(`全文搜尋失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

function openImportModal() {
  state.importSourceType = 'paste';
  $('import-title').value = '';
  $('import-content').value = '';
  $('import-file-input').value = '';
  $('import-source-badge').textContent = '來源：貼上文字';
  $('import-error').classList.add('hidden');
  const preCat = (state.selectedCategoryId !== CAT_ALL && state.selectedCategoryId !== CAT_UNCATEGORIZED)
    ? state.selectedCategoryId
    : null;
  buildCategorySelectOptions($('import-category'), {
    includeRootLabel: '（未分類）',
    selectedId: preCat,
  });
  updateImportCounters();
  $('modal-article-import').classList.remove('hidden');
}

function updateImportCounters() {
  const raw = $('import-content').value;
  const norm = normalizeContent(raw);
  const { byteSize, cjkCount, wordCount } = countTextStats(norm);
  $('import-count-ref').textContent = `CJK ${cjkCount} 字・空白分隔 ${wordCount} 詞（正規化後計算）`;
  $('import-byte-text').textContent = `${byteSize.toLocaleString()} / ${LIMITS.BODY_BYTES.toLocaleString()} B`;
  setProgressBar($('import-byte-bar'), byteSize, LIMITS.BODY_BYTES);
  const errEl = $('import-error');
  if (byteSize > LIMITS.BODY_BYTES) {
    errEl.textContent = `已超過單篇正文上限 11,000 bytes（目前 ${byteSize.toLocaleString()} B），請先刪減內容後再建立。`;
    errEl.classList.remove('hidden');
    $('btn-import-submit').disabled = true;
  } else {
    errEl.classList.add('hidden');
    $('btn-import-submit').disabled = false;
  }
}

async function handleImportFileSelect(file) {
  if (!file) return;
  $('import-error').classList.add('hidden');
  try {
    setLoading(true, '正在解析檔案文字...');
    const res = await extractTextFromFile(file);
    $('import-content').value = res.text;
    state.importSourceType = res.sourceType;
    $('import-source-badge').textContent = `來源：${res.sourceType.toUpperCase()}（${file.name}）`;
    if (!$('import-title').value.trim()) {
      const baseName = file.name.replace(/\.[^.]+$/, '');
      $('import-title').value = truncateUtf8(baseName, LIMITS.TITLE_BYTES, '');
    }
    updateImportCounters();
    if (res.note) showToast(res.note, 'info', 4500);
  } catch (err) {
    $('import-error').textContent = formatErr(err);
    $('import-error').classList.remove('hidden');
  } finally {
    setLoading(false);
    $('import-file-input').value = '';
  }
}

async function handleSaveNewArticle() {
  const errEl = $('import-error');
  errEl.classList.add('hidden');

  const title = $('import-title').value.trim();
  if (!title) {
    errEl.textContent = '請輸入文章標題。';
    errEl.classList.remove('hidden');
    return;
  }
  if (utf8ByteLength(title) > LIMITS.TITLE_BYTES) {
    errEl.textContent = '標題過長（上限 180 bytes，約 60 個中文字）。';
    errEl.classList.remove('hidden');
    return;
  }

  const content = normalizeContent($('import-content').value);
  if (!content) {
    errEl.textContent = '文章正文不可為空白。';
    errEl.classList.remove('hidden');
    return;
  }
  const { byteSize, cjkCount, wordCount } = countTextStats(content);
  if (byteSize > LIMITS.BODY_BYTES) {
    errEl.textContent = `已超過單篇正文上限 11,000 bytes（目前 ${byteSize.toLocaleString()} B）。`;
    errEl.classList.remove('hidden');
    return;
  }

  const categoryId = $('import-category').value || null;
  const summary = makeSummary(content, LIMITS.SUMMARY_BYTES);
  const articleId = genId('art');
  const now = Date.now();

  const metaDoc = {
    title,
    summary,
    categoryId,
    sourceType: state.importSourceType || 'paste',
    byteSize,
    cjkCount,
    wordCount,
    status: 'needs_candidates',
    phraseCount: 0,
    occurrenceCount: 0,
    bankRev: 0,
    practiceCount: 0,
    totalAnswers: 0,
    totalCorrect: 0,
    familiarity: 0,
    intervalStep: 0,
    lastPracticedDay: null,
    lastAccuracy: null,
    nextArticleDueDay: null,
    earliestConceptDueDay: null,
    dueConceptCount: 0,
    weakConceptCount: 0,
    historyWrongCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  try {
    setLoading(true, '正在凍結正文並建立文章...');
    // 步驟 1：先建立 articleMeta + articleBodies（滿足 firestore.rules 的 articleIsActive 檢查）
    const batch1 = writeBatch(db);
    batch1.set(metaRef(articleId), metaDoc);
    batch1.set(bodyRef(articleId), { content, byteSize });
    await batch1.commit();

    // 步驟 2：建立初始空題庫與空進度文件
    const batch2 = writeBatch(db);
    batch2.set(bankRef(articleId), {
      payload: encodeBankPayload(createEmptyBank()),
      bankRev: 0,
      updatedAt: now,
    });
    batch2.set(progRef(articleId), {
      payload: encodeProgressPayload(createEmptyProgress()),
      updatedAt: now,
    });
    await batch2.commit();

    state.articles.unshift({ id: articleId, ...metaDoc });
    closeModal('modal-article-import');
    renderCategoryTree();
    renderArticleList();
    renderDashboard();
    renderPracticeEntry();
    showToast('文章已建立並凍結原文，接著請建立空格候選字句。', 'success');
    await openBankView(articleId);
  } catch (err) {
    errEl.textContent = `建立失敗：${formatErr(err)}`;
    errEl.classList.remove('hidden');
  } finally {
    setLoading(false);
  }
}

function openEditArticleMetaModal(art) {
  const titleInput = el('input', { type: 'text', maxlength: '180', value: art.title });
  const catSelect = el('select');
  buildCategorySelectOptions(catSelect, {
    includeRootLabel: '（未分類）',
    selectedId: art.categoryId || null,
  });
  const errEl = el('p', { className: 'error-text hidden' });

  const submit = async () => {
    errEl.classList.add('hidden');
    const newTitle = titleInput.value.trim();
    if (!newTitle) {
      errEl.textContent = '標題不可空白。';
      errEl.classList.remove('hidden');
      return;
    }
    if (utf8ByteLength(newTitle) > LIMITS.TITLE_BYTES) {
      errEl.textContent = '標題過長（上限 180 bytes）。';
      errEl.classList.remove('hidden');
      return;
    }
    const newCatId = catSelect.value || null;
    try {
      setLoading(true, '儲存中...');
      await updateDoc(metaRef(art.id), {
        title: newTitle,
        categoryId: newCatId,
        updatedAt: Date.now(),
      });
      art.title = newTitle;
      art.categoryId = newCatId;
      closeModal('modal-generic');
      renderCategoryTree();
      renderArticleList();
      renderDashboard();
      renderPracticeEntry();
      showToast('文章資訊已更新', 'success');
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    } finally {
      setLoading(false);
    }
  };

  openGenericModal('重新命名／移動文章', [
    el('label', { className: 'field' }, [el('span', { textContent: '文章標題' }), titleInput]),
    el('label', { className: 'field' }, [el('span', { textContent: '所屬分類' }), catSelect]),
    el('p', { className: 'hint small', textContent: '說明：原始正文建檔後不可修改，如正文有誤請刪除此篇後重新建立。' }),
    errEl,
  ], [
    el('button', { type: 'button', className: 'btn btn-outline', textContent: '取消', onclick: () => closeModal('modal-generic') }),
    el('button', { type: 'button', className: 'btn btn-primary', textContent: '儲存', onclick: submit }),
  ]);
}

async function handleDeleteArticle(art) {
  const ok = await confirmDialog({
    title: '永久刪除文章',
    message: `確定刪除「${art.title}」嗎？此動作會連同清除該篇題庫、學習進度與所有歷史練習紀錄，且無法復原。`,
    confirmLabel: '確認刪除',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '正在安全清除文章與相關紀錄...');
    // 階段 1：先標記 deleting（終態鎖）
    await updateDoc(metaRef(art.id), { status: 'deleting', updatedAt: Date.now() });
    state.articles = state.articles.filter((a) => a.id !== art.id);
    if (state.inProgressSession && state.inProgressSession.articleId === art.id) {
      state.inProgressSession = null;
    }
    if (state.lastPracticedArticleId === art.id) {
      state.lastPracticedArticleId = null;
      try { localStorage.removeItem(getLastPracticedKey()); } catch {}
    }

    // 階段 2–4：依序清除子資料與文章主表
    await finishDeleteArticlePipeline(art.id);

    renderCategoryTree();
    renderCollectionList();
    renderArticleList();
    renderDashboard();
    renderPracticeEntry();
    showToast(`已刪除「${art.title}」及相關紀錄`, 'success');
  } catch (err) {
    showToast(`刪除過程發生錯誤（下次登入會自動續清殘留）：${formatErr(err)}`, 'error', 5000);
  } finally {
    setLoading(false);
  }
}

// ==================== 10. 候選題庫管理與 AI 整合 ====================
async function openBankView(articleId) {
  const art = state.articles.find((a) => a.id === articleId);
  if (!art) return;

  try {
    setLoading(true, '載入文章與候選題庫...');
    const [bSnap, kSnap, pSnap] = await Promise.all([
      getDoc(bodyRef(articleId)),
      getDoc(bankRef(articleId)),
      getDoc(progRef(articleId)),
    ]);
    if (!bSnap.exists()) {
      showToast('找不到文章正文。', 'error');
      return;
    }
    const content = bSnap.data().content || '';
    const bankData = kSnap.exists() ? decodeBankPayload(kSnap.data().payload) : createEmptyBank();
    const bankRev = kSnap.exists() && Number.isInteger(kSnap.data().bankRev) ? kSnap.data().bankRev : (art.bankRev || 0);
    const progData = pSnap.exists() ? decodeProgressPayload(pSnap.data().payload) : createEmptyProgress();

    state.bank = {
      articleId,
      content,
      data: bankData,
      progress: progData,
      bankRev,
      selectedPhraseId: null,
    };

    $('ai-json-input').value = '';
    $('manual-phrase-input').value = '';
    $('bank-report-box').classList.add('hidden');
    clearNode($('bank-report-box'));

    switchView('bank');
    renderBankView();
  } catch (err) {
    showToast(`載入題庫失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

function renderBankView() {
  const art = state.articles.find((a) => a.id === state.bank.articleId);
  if (!art) return;

  $('bank-article-title').textContent = art.title;
  $('bank-article-meta').textContent = `分類：${getCategoryPath(art.categoryId)}・CJK ${art.cjkCount || 0} 字・空白分隔 ${art.wordCount || 0} 詞・${art.byteSize || 0} B`;
  const hasOccs = state.bank.data.occurrences.length > 0;
  $('btn-bank-practice').disabled = !hasOccs;
  $('btn-bank-practice').classList.remove('hidden');

  // 容量預檢條
  const bankBytes = utf8ByteLength(encodeBankPayload(state.bank.data));
  const worstProgBytes = estimateWorstCaseProgressBytes(state.bank.data);
  $('bank-cap-text').textContent = `${bankBytes.toLocaleString()} / ${LIMITS.BANK_PAYLOAD_BYTES.toLocaleString()} B`;
  setProgressBar($('bank-cap-bar'), bankBytes, LIMITS.BANK_PAYLOAD_BYTES);
  $('progress-cap-text').textContent = `${worstProgBytes.toLocaleString()} / ${LIMITS.PROGRESS_PAYLOAD_BYTES.toLocaleString()} B`;
  setProgressBar($('progress-cap-bar'), worstProgBytes, LIMITS.PROGRESS_PAYLOAD_BYTES);

  // 原文預覽標亮（支援表格、公式與特殊字元）
  const preview = $('bank-content-preview');
  clearNode(preview);
  const content = state.bank.content;
  const occs = [...state.bank.data.occurrences].sort((a, b) => a.start - b.start);
  renderRichContent(preview, content, occs, (o) => {
    const isSel = state.bank.selectedPhraseId === o.phraseId;
    const mark = el('mark', {
      className: `occ-mark ${isSel ? 'occ-highlight' : ''}`,
      title: '點擊檢視此候選字句',
      onclick: () => {
        state.bank.selectedPhraseId = (state.bank.selectedPhraseId === o.phraseId) ? null : o.phraseId;
        renderBankView();
      },
    });
    appendFormattedText(mark, content.slice(o.start, o.end));
    return mark;
  });

  // 候選字句清單
  const phrases = state.bank.data.phrases;
  $('bank-phrase-summary').textContent = `${phrases.length} 組 / ${occs.length} 位置`;
  const listEl = $('bank-phrase-list');
  clearNode(listEl);

  if (phrases.length === 0) {
    listEl.appendChild(el('div', {
      className: 'empty-state',
      textContent: '尚未建立候選字句。可使用上方 AI 分析或手動新增。',
    }));
    return;
  }

  const occCountMap = new Map();
  for (const o of occs) occCountMap.set(o.phraseId, (occCountMap.get(o.phraseId) || 0) + 1);

  for (const p of phrases) {
    const count = occCountMap.get(p.id) || 0;
    const cProg = state.bank.progress.concepts[p.id];
    const isSel = state.bank.selectedPhraseId === p.id;
    const metaNodes = [
      el('span', { className: `badge ${p.source === 'ai' ? 'badge-ai' : 'badge-manual'}`, textContent: p.source === 'ai' ? 'AI' : '手動' }),
      el('span', { className: 'badge', textContent: getPhraseKindLabel(p.kind) }),
      el('span', { textContent: `${count} 個位置` }),
    ];
    if (cProg && (cProg.correct + cProg.wrong) > 0) {
      metaNodes.push(el('span', { textContent: `熟悉 ${cProg.familiarity}%` }));
      metaNodes.push(el('span', { textContent: `錯 ${cProg.wrong} 次` }));
    }

    listEl.appendChild(el('div', {
      className: `phrase-item ${isSel ? 'active' : ''}`,
      onclick: () => {
        state.bank.selectedPhraseId = (state.bank.selectedPhraseId === p.id) ? null : p.id;
        renderBankView();
      },
    }, [
      el('div', { className: 'phrase-head' }, [
        el('span', { className: 'phrase-text', textContent: p.text }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-danger-outline',
          textContent: '刪除整組',
          onclick: (e) => { e.stopPropagation(); handleDeletePhrase(p); },
        }),
      ]),
      el('div', { className: 'phrase-meta' }, metaNodes),
    ]));
  }
}

function showBankReport(lines) {
  const box = $('bank-report-box');
  box.textContent = lines.join('\n');
  box.classList.remove('hidden');
}

async function runBankTransaction(articleId, computeNextFn) {
  const todayDay = getLocalStudyDay();
  let resultMeta = null;

  await runTransaction(db, async (tx) => {
    const mSnap = await tx.get(metaRef(articleId));
    if (!mSnap.exists() || mSnap.data().status === 'deleting') {
      throw new Error('此文章已不存在或正在刪除中。');
    }
    const kSnap = await tx.get(bankRef(articleId));
    const pSnap = await tx.get(progRef(articleId));

    const currentBank = kSnap.exists() ? decodeBankPayload(kSnap.data().payload) : createEmptyBank();
    const currentRev = kSnap.exists() && Number.isInteger(kSnap.data().bankRev) ? kSnap.data().bankRev : 0;
    const currentProg = pSnap.exists() ? decodeProgressPayload(pSnap.data().payload) : createEmptyProgress();

    const outcome = computeNextFn(currentBank, currentProg);
    if (!outcome || outcome.abort) {
      resultMeta = outcome;
      return;
    }

    const nextBankPayload = encodeBankPayload(outcome.bank);
    if (utf8ByteLength(nextBankPayload) > LIMITS.BANK_PAYLOAD_BYTES) {
      throw new Error(`題庫容量超過 ${LIMITS.BANK_PAYLOAD_BYTES.toLocaleString()} bytes 上限。`);
    }
    const nextProgPayload = outcome.progress ? encodeProgressPayload(outcome.progress) : null;
    if (nextProgPayload && utf8ByteLength(nextProgPayload) > LIMITS.PROGRESS_PAYLOAD_BYTES) {
      throw new Error(`進度容量超過 ${LIMITS.PROGRESS_PAYLOAD_BYTES.toLocaleString()} bytes 上限。`);
    }

    const nextRev = kSnap.exists() ? currentRev + 1 : 0;
    const now = Date.now();
    if (kSnap.exists()) {
      tx.update(bankRef(articleId), { payload: nextBankPayload, bankRev: nextRev, updatedAt: now });
    } else {
      tx.set(bankRef(articleId), { payload: nextBankPayload, bankRev: 0, updatedAt: now });
    }

    if (nextProgPayload !== null) {
      if (pSnap.exists()) {
        tx.update(progRef(articleId), { payload: nextProgPayload, updatedAt: now });
      } else {
        tx.set(progRef(articleId), { payload: nextProgPayload, updatedAt: now });
      }
    }

    const usedProg = outcome.progress || currentProg;
    const cSummary = computeConceptSummary(outcome.bank, usedProg, todayDay);
    const metaPatch = {
      phraseCount: outcome.bank.phrases.length,
      occurrenceCount: outcome.bank.occurrences.length,
      status: outcome.bank.occurrences.length >= 1 ? 'ready' : 'needs_candidates',
      bankRev: nextRev,
      updatedAt: now,
      ...cSummary,
    };
    tx.update(metaRef(articleId), metaPatch);

    resultMeta = {
      ...outcome,
      nextRev,
      metaPatch,
      progressAfter: usedProg,
    };
  });

  if (resultMeta && !resultMeta.abort) {
    state.bank.data = resultMeta.bank;
    state.bank.progress = resultMeta.progressAfter;
    state.bank.bankRev = resultMeta.nextRev;
    const art = state.articles.find((a) => a.id === articleId);
    if (art) Object.assign(art, resultMeta.metaPatch);
  }
  return resultMeta;
}

async function handleManualAddPhrase() {
  const input = $('manual-phrase-input');
  const raw = input.value;
  if (!raw.trim()) {
    showToast('請輸入要加入的候選字句。', 'warn');
    return;
  }

  try {
    setLoading(true, '正在驗證原文並更新題庫...');
    const res = await runBankTransaction(state.bank.articleId, (curBank) => {
      const addRes = addPhraseToBank(state.bank.content, curBank, raw, 'manual', 'concept');
      if (!addRes.ok) return { abort: true, ...addRes };
      return addRes;
    });
    if (res.abort) {
      showBankReport([`未新增：${res.message}`]);
      showToast(res.message, 'warn', 4200);
      return;
    }
    input.value = '';
    const lines = [`已新增「${raw.trim()}」共 ${res.addedCount} 個位置。`];
    if (res.skippedOverlaps > 0) {
      lines.push(`略過 ${res.skippedOverlaps} 個與既有字句重疊的位置（${res.conflictNames.join('、')}）。`);
    }
    if (res.selfOverlapSkipped > 0) {
      lines.push(`略過 ${res.selfOverlapSkipped} 個自我重疊的位置。`);
    }
    showBankReport(lines);
    renderBankView();
    showToast(`已新增 ${res.addedCount} 個位置`, 'success');
  } catch (err) {
    showToast(`新增失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

async function handleDeletePhrase(phrase) {
  const ok = await confirmDialog({
    title: '刪除候選字句',
    message: `確定整組刪除「${phrase.text}」嗎？該字句的所有出現位置與目前熟悉度進度會一併清除，但既有歷史練習快照仍會保留。`,
    confirmLabel: '刪除整組',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '正在刪除候選字句...');
    const res = await runBankTransaction(state.bank.articleId, (curBank, curProg) => {
      return removePhraseFromBank(curBank, curProg, phrase.id);
    });
    if (state.bank.selectedPhraseId === phrase.id) state.bank.selectedPhraseId = null;
    showBankReport([`已刪除「${phrase.text}」共 ${res.removedOccCount} 個位置（若想讓既有短詞補回原本被擋住的獨立位置，可點擊「重新補齊所有可用位置」）。`]);
    renderBankView();
    showToast('已整組刪除候選字句', 'success');
  } catch (err) {
    showToast(`刪除失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

async function handleRefillOccurrences() {
  try {
    setLoading(true, '正在掃描並補齊可用位置...');
    const res = await runBankTransaction(state.bank.articleId, (curBank) => {
      return refillAllBankOccurrences(state.bank.content, curBank);
    });
    const lines = [];
    if (res.filled.length === 0 && res.capBlocked.length === 0) {
      lines.push('目前沒有可補齊的空餘位置。');
    } else {
      for (const f of res.filled) lines.push(`已補齊「${f.text}」：+${f.addedCount} 個位置`);
      if (res.capBlocked.length > 0) {
        lines.push(`因容量上限未補完：${res.capBlocked.join('、')}`);
      }
    }
    showBankReport(lines);
    renderBankView();
    showToast(res.filled.length > 0 ? '已補齊可用位置' : '沒有新的可用位置', 'info');
  } catch (err) {
    showToast(`補齊失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

async function handleCopyAiPrompt() {
  const art = state.articles.find((a) => a.id === state.bank.articleId);
  if (!art) return;
  const prompt = buildAiAnalysisPrompt(art.title, state.bank.content);
  try {
    await navigator.clipboard.writeText(prompt);
    showToast('已複製 AI 分析 Prompt！貼到任意 AI 工具取得 JSON 後貼回下方即可。', 'success', 4500);
  } catch {
    openGenericModal('複製 AI 分析 Prompt', [
      el('p', { className: 'hint small', textContent: '瀏覽器未允許自動複製，請手動全選複製下方文字：' }),
      el('textarea', { rows: '12', readonly: true }, [prompt]),
    ], [
      el('button', { type: 'button', className: 'btn btn-primary', textContent: '關閉', onclick: () => closeModal('modal-generic') }),
    ]);
  }
}

async function handleImportAiJson() {
  const raw = $('ai-json-input').value;
  let candidates;
  try {
    candidates = parseAiCandidatesJson(raw);
  } catch (err) {
    showToast(formatErr(err), 'error', 4200);
    return;
  }

  try {
    setLoading(true, '正在驗證原文索引並去重疊匯入...');
    const res = await runBankTransaction(state.bank.articleId, (curBank) => {
      return importAiCandidatesToBank(state.bank.content, curBank, candidates);
    });
    const lines = [`AI 解析 ${candidates.length} 組：已納入 ${res.added.length} 組，略過 ${res.skipped.length} 組。`];
    for (const a of res.added) {
      const ov = a.skippedOverlaps > 0 ? `（略過 ${a.skippedOverlaps} 個重疊位置）` : '';
      lines.push(`✓ ${a.text}：${a.count} 位置${ov}`);
    }
    for (const s of res.skipped) {
      lines.push(`✕ ${s.text}：${s.message}`);
    }
    showBankReport(lines);
    renderBankView();
    showToast(`成功匯入 ${res.added.length} 組候選字句`, res.added.length > 0 ? 'success' : 'warn');
  } catch (err) {
    showToast(`匯入失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

function updateAiStatusUI() {
  const s = state.aiService;
  const setPill = (id, mode, text) => {
    const node = $(id);
    if (!node) return;
    node.className = `status-pill ${mode === 'ok' ? 'status-ok' : mode === 'warn' ? 'status-warn' : 'status-err'}`;
    node.textContent = text;
  };

  if (!s.checked) {
    setPill('ai-status-conn', 'warn', '檢查中');
    setPill('ai-status-article', 'warn', '檢查中');
    setPill('ai-status-candidate', 'warn', '檢查中');
    setPill('bank-ai-status', 'warn', '檢查中');
    if ($('ai-status-msg')) $('ai-status-msg').textContent = '正在連線至安全 AI 後端檢查狀態...';
    return;
  }

  if (s.busy) {
    setPill('ai-status-conn', 'warn', '處理中');
    setPill('bank-ai-status', 'warn', '分析中');
    if ($('ai-status-msg')) $('ai-status-msg').textContent = '正在處理文章分析請求...';
    return;
  }

  if (s.available) {
    setPill('ai-status-conn', 'ok', '正常連線');
    setPill('ai-status-article', 'ok', '可使用');
    setPill('ai-status-candidate', 'ok', '可使用');
    setPill('bank-ai-status', 'ok', 'AI 已連線');
    if ($('ai-status-msg')) $('ai-status-msg').textContent = 'AI 後端服務運作正常，無須手動設定金鑰。';
  } else {
    setPill('ai-status-conn', 'err', '暫無法使用');
    setPill('ai-status-article', 'err', '暫不可用');
    setPill('ai-status-candidate', 'err', '暫不可用');
    setPill('bank-ai-status', 'warn', '改用備援');
    if ($('ai-status-msg')) {
      $('ai-status-msg').textContent = s.lastError || 'AI 後端服務目前暫時無法使用，您仍可正常使用知識庫、練習與 Prompt 貼回匯入。';
    }
  }
}

async function checkAiServiceStatus() {
  updateAiStatusUI();
  try {
    const resp = await fetch(`${AI_BACKEND_URL}/api/ai/status`, { method: 'GET' });
    const data = await resp.json();
    state.aiService.checked = true;
    state.aiService.available = Boolean(resp.ok && data.available);
    state.aiService.lastError = state.aiService.available
      ? ''
      : '後端 AI 服務尚未啟用或暫時離線（不影響既有文章與題庫）。';
  } catch {
    state.aiService.checked = true;
    state.aiService.available = false;
    state.aiService.lastError = '無法連線至 AI 後端服務，請稍後重試。';
  }
  updateAiStatusUI();
}

async function handleRunAutoAi() {
  if (state.aiService.busy) {
    showToast('AI 正在分析中，請稍候...', 'info');
    return;
  }
  const art = state.articles.find((a) => a.id === state.bank.articleId);
  if (!art || !state.user) return;
  const prompt = buildAiAnalysisPrompt(art.title, state.bank.content);

  state.aiService.busy = true;
  updateAiStatusUI();
  try {
    setLoading(true, '正在透過安全後端分析文章重點...');
    const idToken = await state.user.getIdToken();
    const resp = await fetch(`${AI_BACKEND_URL}/api/ai/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        title: art.title,
        content: state.bank.content,
        prompt,
      }),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.message || `AI 服務暫時無法回應（HTTP ${resp.status}）`);
    }

    const outText = data.rawText || '';
    if (!outText) throw new Error('AI 未回傳可用內容。');
    $('ai-json-input').value = outText;
    state.aiService.available = true;
    state.aiService.lastError = '';
    showToast('AI 分析完成！請確認下方 JSON 後按「驗證原文並匯入題庫」。', 'success', 5000);
  } catch (err) {
    state.aiService.lastError = err.message || 'AI 服務暫時無法回應';
    showToast(`${state.aiService.lastError}（您仍可使用「複製 Prompt」或手動新增候選字句）`, 'error', 6000);
  } finally {
    state.aiService.busy = false;
    updateAiStatusUI();
    setLoading(false);
  }
}

// ==================== 11. 練習入口與組題 ====================
function renderPracticeEntry() {
  const catSel = $('entry-category-select');
  buildCategorySelectOptions(catSel, { includeRootLabel: null });
  if (catSel.options.length === 0) {
    catSel.appendChild(el('option', { value: '', textContent: '（尚無分類）' }));
    $('btn-entry-category').disabled = true;
  } else {
    $('btn-entry-category').disabled = false;
  }

  const colSel = $('entry-collection-select');
  if (colSel) {
    clearNode(colSel);
    const cols = Object.values(state.customCollections || {})
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));
    if (cols.length === 0) {
      colSel.appendChild(el('option', { value: '', textContent: '（尚無自訂分類）' }));
      $('btn-entry-collection').disabled = true;
    } else {
      $('btn-entry-collection').disabled = false;
      for (const col of cols) {
        const inCol = getCollectionArticles(state.customCollections, col.id, state.articles);
        const readyCount = inCol.filter((a) => a.status === 'ready').length;
        colSel.appendChild(el('option', {
          value: col.id,
          textContent: `# ${col.name}（可練習 ${readyCount} / 共 ${inCol.length} 篇）`,
        }));
      }
    }
  }

  const artSel = $('entry-article-select');
  clearNode(artSel);
  const readyArts = state.articles.filter((a) => a.status === 'ready');
  if (readyArts.length === 0) {
    artSel.appendChild(el('option', { value: '', textContent: '（尚無可練習文章）' }));
    $('btn-entry-article').disabled = true;
  } else {
    $('btn-entry-article').disabled = false;
    for (const a of readyArts) {
      artSel.appendChild(el('option', {
        value: a.id,
        textContent: `${a.title}（${a.occurrenceCount || 0} 位置）`,
      }));
    }
  }
}

async function startPractice({ scopeType, categoryId = null, articleId = null }) {
  const todayDay = getLocalStudyDay();
  let chosen = null;

  if (scopeType === 'article') {
    const art = state.articles.find((a) => a.id === articleId);
    if (!art) {
      showToast('找不到指定的文章。', 'error');
      return;
    }
    if (art.status !== 'ready') {
      showToast('此文章尚未建立候選題庫，先帶你前往題庫管理。', 'warn');
      openBankView(art.id);
      return;
    }
    chosen = art;
  } else {
    let pool = state.articles.filter((a) => a.status === 'ready');
    let scopeAllCount = pool.length;
    if (scopeType === 'category') {
      const desc = new Set(getDescendantCategoryIds(state.categoryNodes, categoryId));
      const inCatAll = state.articles.filter((a) => a.categoryId && desc.has(a.categoryId));
      pool = inCatAll.filter((a) => a.status === 'ready');
      scopeAllCount = inCatAll.length;
      if (pool.length === 0) {
        if (scopeAllCount > 0) {
          showToast('此分類內的文章都還沒有建立候選題庫，請先為文章補建題庫。', 'warn', 4500);
        } else {
          showToast('此分類及子分類底下目前沒有文章。', 'warn');
        }
        return;
      }
    } else if (scopeType === 'collection') {
      const col = state.customCollections[categoryId];
      if (!col) {
        showToast('找不到指定的自訂分類。', 'error');
        return;
      }
      const inColAll = getCollectionArticles(state.customCollections, categoryId, state.articles);
      pool = inColAll.filter((a) => a.status === 'ready');
      scopeAllCount = inColAll.length;
      if (pool.length === 0) {
        if (scopeAllCount > 0) {
          showToast(`自訂分類「${col.name}」內的文章都尚未建立候選題庫，請先建立題庫。`, 'warn', 4500);
        } else {
          showToast(`自訂分類「${col.name}」目前尚未收錄任何文章，請先加入文章。`, 'warn', 4500);
        }
        return;
      }
    } else if (pool.length === 0) {
      showToast('知識庫中尚無可練習的文章，請先新增文章並建立題庫。', 'warn');
      return;
    }
    chosen = selectArticle(pool, todayDay, state.lastPracticedArticleId);
  }

  try {
    setLoading(true, '正在依遺忘曲線組題...');
    let content = '';
    let bank = null;
    let progress = null;
    let isOfflineSession = !navigator.onLine;

    if (!isOfflineSession) {
      try {
        const [bSnap, kSnap, pSnap] = await Promise.all([
          getDoc(bodyRef(chosen.id)),
          getDoc(bankRef(chosen.id)),
          getDoc(progRef(chosen.id)),
        ]);
        if (!bSnap.exists() || !kSnap.exists()) {
          showToast('找不到文章正文或題庫資料。', 'error');
          return;
        }
        content = bSnap.data().content || '';
        bank = decodeBankPayload(kSnap.data().payload);
        progress = pSnap.exists() ? decodeProgressPayload(pSnap.data().payload) : createEmptyProgress();
        idbPut({
          key: `${uid()}_${chosen.id}`,
          uid: uid(),
          articleId: chosen.id,
          title: chosen.title,
          summary: chosen.summary || '',
          content,
          bank,
          bankRev: chosen.bankRev || 0,
          progress,
          updatedAt: Date.now(),
        }).catch(() => {});
      } catch (netErr) {
        isOfflineSession = true;
      }
    }

    if (isOfflineSession) {
      const cached = await idbGetOne(chosen.id);
      if (!cached || !cached.content || !cached.bank) {
        showToast('目前離線，且此篇文章尚未快取至本機，請先在有網路時開啟過一次。', 'error', 5000);
        return;
      }
      content = cached.content;
      bank = cached.bank;
      progress = cached.progress || createEmptyProgress();
    }

    if (bank.occurrences.length === 0) {
      showToast('此文章目前沒有可用的候選位置，請先補建題庫。', 'warn');
      openBankView(chosen.id);
      return;
    }

    const snapshot = buildPracticeSnapshot(content, bank, progress, todayDay, LIMITS.MAX_BLANKS_PER_SESSION);
    const snapshotJson = JSON.stringify(snapshot);
    if (utf8ByteLength(snapshotJson) > LIMITS.SESSION_SNAPSHOT_BYTES) {
      showToast('題目快照超出單份練習上限，請縮短部分過長的候選字句。', 'error');
      return;
    }

    const now = Date.now();
    let sessionId = genId('ses');
    if (!isOfflineSession) {
      try {
        await setDoc(sessionRef(sessionId), {
          articleId: chosen.id,
          articleTitle: chosen.title,
          scopeType,
          scopeCategoryId: categoryId || null,
          status: 'in_progress',
          revision: 0,
          questionSnapshot: snapshotJson,
          draftAnswers: {},
          createdAt: now,
          updatedAt: now,
        });
      } catch {
        isOfflineSession = true;
      }
    }

    if (isOfflineSession) {
      sessionId = `offline_${sessionId}`;
      showToast('離線練習模式：作答完成後將暫存於本機，連線後自動同步。', 'info', 4500);
    }

    state.inProgressSession = {
      id: sessionId,
      articleId: chosen.id,
      articleTitle: chosen.title,
      scopeType,
      scopeCategoryId: categoryId || null,
      status: 'in_progress',
      revision: 0,
      questionSnapshot: snapshotJson,
      draftAnswers: {},
      updatedAt: now,
    };

    enterPracticeUI(state.inProgressSession, content, snapshot);
  } catch (err) {
    showToast(`建立練習失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

async function resumeInProgressSession() {
  const s = state.inProgressSession;
  if (!s) return;
  try {
    setLoading(true, '正在恢復上次練習草稿...');
    const [sesSnap, bSnap] = await Promise.all([
      getDoc(sessionRef(s.id)),
      getDoc(bodyRef(s.articleId)),
    ]);
    if (!sesSnap.exists() || sesSnap.data().status !== 'in_progress') {
      state.inProgressSession = null;
      renderDashboard();
      showToast('該份草稿已在其他裝置完成或已不存在。', 'info');
      return;
    }
    if (!bSnap.exists()) {
      showToast('對應的文章正文已不存在。', 'error');
      return;
    }
    const fresh = { id: sesSnap.id, ...sesSnap.data() };
    state.inProgressSession = fresh;
    const snapshot = JSON.parse(fresh.questionSnapshot);
    enterPracticeUI(fresh, bSnap.data().content || '', snapshot);
  } catch (err) {
    showToast(`恢復草稿失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

async function discardInProgressSession() {
  const s = state.inProgressSession;
  if (!s) return;
  const ok = await confirmDialog({
    title: '放棄未完成的草稿',
    message: `確定放棄「${s.articleTitle || '未命名文章'}」的進行中練習草稿嗎？不會影響任何熟悉度統計。`,
    confirmLabel: '放棄草稿',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '處理中...');
    // 以 status='completed' 加上 abandoned 標記封存，完全符合現行 firestore.rules
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(sessionRef(s.id));
      if (!snap.exists() || snap.data().status !== 'in_progress') return;
      const rev = (snap.data().revision || 0) + 1;
      tx.update(sessionRef(s.id), {
        status: 'completed',
        revision: rev,
        resultSnapshot: JSON.stringify({ abandoned: true }),
        updatedAt: Date.now(),
      });
    });
    state.inProgressSession = null;
    renderDashboard();
    showToast('已放棄草稿', 'info');
  } catch (err) {
    showToast(`操作失敗：${formatErr(err)}`, 'error');
  } finally {
    setLoading(false);
  }
}

function updateAnswerBarPadding() {
  const bar = document.querySelector('#view-practice .sticky-answer-bar');
  const view = $('view-practice');
  if (!bar || !view) return;
  const h = bar.offsetHeight || 180;
  view.style.setProperty('--answer-bar-pad', `${h + 28}px`);
}

function getCurrentActiveMs() {
  const t = state.practice.timing;
  if (!t) return 0;
  if (t.paused || t.lastTickAt === null) return t.activeMs;
  const delta = Math.max(0, Date.now() - t.lastTickAt);
  // 排除單次長時間休眠（例如電腦休眠超過 90 秒）
  return t.activeMs + Math.min(delta, 90000);
}

function pausePracticeTimer() {
  const t = state.practice.timing;
  if (!t || t.paused) return;
  t.activeMs = getCurrentActiveMs();
  t.lastTickAt = null;
  t.paused = true;
}

function resumePracticeTimer() {
  const t = state.practice.timing;
  if (!t || !state.practice.sessionId || state.activeView !== 'practice' || document.hidden) return;
  if (!t.paused && t.lastTickAt !== null) return;
  t.lastTickAt = Date.now();
  t.paused = false;
  const activeNow = t.activeMs;
  for (const q of (state.practice.snapshot?.questions || [])) {
    const k = String(q.slotIndex);
    if (!t.slots[k]) {
      t.slots[k] = {
        presentedAtMs: activeNow,
        firstFilledMs: null,
        lastChangedMs: null,
        accumulatedMs: 0,
        changeCount: 0,
      };
    }
  }
}

function recordSlotFillTiming(slotIndex) {
  const t = state.practice.timing;
  if (!t) return;
  const activeNow = getCurrentActiveMs();
  t.activeMs = activeNow;
  if (!t.paused) t.lastTickAt = Date.now();

  const k = String(slotIndex);
  const slot = t.slots[k] || {
    presentedAtMs: activeNow,
    firstFilledMs: null,
    lastChangedMs: null,
    accumulatedMs: 0,
    changeCount: 0,
  };

  if (slot.firstFilledMs === null) {
    slot.firstFilledMs = activeNow;
    slot.lastChangedMs = activeNow;
    slot.accumulatedMs = Math.max(400, activeNow - (slot.presentedAtMs ?? activeNow));
  } else {
    slot.changeCount = (slot.changeCount || 0) + 1;
    const sinceLast = Math.max(0, activeNow - (slot.lastChangedMs ?? activeNow));
    slot.lastChangedMs = activeNow;
    // 更換答案時保留初次提取時間，僅以小幅上限累加調整，避免反覆點擊失真
    slot.accumulatedMs = Math.min(120000, (slot.accumulatedMs || 0) + Math.min(sinceLast, 8000));
  }
  t.slots[k] = slot;
}

function saveLocalDraftFallback(sessionId, draftAnswers, timing) {
  if (!sessionId) return;
  try {
    localStorage.setItem(`cloze_kb_draft_${sessionId}`, JSON.stringify({
      draftAnswers,
      timing: { activeMs: getCurrentActiveMs(), slots: timing?.slots || {} },
      savedAt: Date.now(),
    }));
  } catch {}
}

function loadLocalDraftFallback(sessionId) {
  if (!sessionId) return null;
  try {
    const raw = localStorage.getItem(`cloze_kb_draft_${sessionId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearLocalDraftFallback(sessionId) {
  if (!sessionId) return;
  try { localStorage.removeItem(`cloze_kb_draft_${sessionId}`); } catch {}
}

function enterPracticeUI(sessionDoc, content, snapshot) {
  if (state.practice.saveTimer) {
    clearTimeout(state.practice.saveTimer);
    state.practice.saveTimer = null;
  }

  const localFallback = loadLocalDraftFallback(sessionDoc.id);
  const cloudTiming = sessionDoc.draftTiming || null;
  const useLocal = localFallback && (!sessionDoc.updatedAt || localFallback.savedAt > sessionDoc.updatedAt);

  const initialAnswers = useLocal
    ? { ...(localFallback.draftAnswers || {}) }
    : { ...(sessionDoc.draftAnswers || {}) };
  const initialTiming = useLocal
    ? localFallback.timing
    : (cloudTiming || { activeMs: 0, slots: {} });

  const slotsInit = {};
  const baseActive = Number(initialTiming?.activeMs || 0);
  for (const q of (snapshot?.questions || [])) {
    const k = String(q.slotIndex);
    const prevSlot = initialTiming?.slots?.[k];
    slotsInit[k] = prevSlot
      ? { ...prevSlot }
      : {
          presentedAtMs: baseActive,
          firstFilledMs: null,
          lastChangedMs: null,
          accumulatedMs: 0,
          changeCount: 0,
        };
  }

  state.practice = {
    sessionId: sessionDoc.id,
    articleId: sessionDoc.articleId,
    articleTitle: sessionDoc.articleTitle || (state.articles.find((a) => a.id === sessionDoc.articleId)?.title || '練習'),
    scopeType: sessionDoc.scopeType || 'all',
    scopeCategoryId: sessionDoc.scopeCategoryId || null,
    revision: Number.isInteger(sessionDoc.revision) ? sessionDoc.revision : 0,
    content,
    snapshot,
    draftAnswers: initialAnswers,
    timing: {
      activeMs: baseActive,
      lastTickAt: null,
      paused: true,
      slots: slotsInit,
    },
    slotNodes: new Map(),
    chipNodes: new Map(),
    domBuiltKey: null,
    viewMode: 'focus',
    activeSlotIndex: 0,
    selectedChipId: null,
    selectedSlotIndex: null,
    saveTimer: null,
    saveChain: Promise.resolve(),
    isSubmitting: false,
    conflictHalted: false,
    justDragged: false,
    lastResult: null,
  };
  document.querySelectorAll('[data-practice-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.practiceView === 'focus');
  });
  $('practice-draft-state').textContent = useLocal ? '已恢復本地作答草稿' : '草稿已同步';
  switchView('practice');
  renderPracticeView(true);
  resumePracticeTimer();
  requestAnimationFrame(updateAnswerBarPadding);
}

// ==================== 12. 拖曳填空渲染、雙向點選與草稿續存 ====================
function getOptionById(tokenId) {
  return (state.practice.snapshot?.options || []).find((o) => o.optionTokenId === tokenId) || null;
}

function findSlotHoldingToken(tokenId) {
  for (const [k, v] of Object.entries(state.practice.draftAnswers)) {
    if (v === tokenId) return Number(k);
  }
  return null;
}

function computeSlotMinWidthPx(expectedText) {
  const chars = Array.from(String(expectedText || '')).length;
  return Math.max(96, Math.min(220, chars * 15 + 24));
}

function buildPracticeDOM() {
  const p = state.practice;
  if (!p.snapshot) return;
  const qs = p.snapshot.questions || [];
  const body = $('practice-body');
  clearNode(body);
  p.slotNodes = new Map();

  renderRichContent(
    body,
    p.content,
    qs,
    (q) => {
      const slotNode = el('span', {
        className: 'cloze-slot',
        tabIndex: 0,
        role: 'button',
        dataset: { slotIndex: String(q.slotIndex) },
      });
      slotNode.style.setProperty('--slot-min-w', `${computeSlotMinWidthPx(q.expectedText)}px`);

      slotNode.addEventListener('click', () => handleSlotClick(q.slotIndex));
      slotNode.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleSlotClick(q.slotIndex);
        } else if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          removeTokenFromSlot(q.slotIndex);
        }
      });
      slotNode.addEventListener('pointerdown', (e) => {
        const curToken = state.practice.draftAnswers[String(q.slotIndex)] || null;
        if (!curToken) return;
        const opt = getOptionById(curToken);
        if (opt) beginPointerDrag(e, { type: 'slot', slotIndex: q.slotIndex, tokenId: curToken, text: opt.text });
      });

      p.slotNodes.set(q.slotIndex, slotNode);
      return slotNode;
    },
    { focusQuestions: qs, viewMode: p.viewMode }
  );

  // 建立底部答案區晶片（僅重建一次，支援公式與特殊字元）
  const bankEl = $('answer-bank');
  clearNode(bankEl);
  p.chipNodes = new Map();
  const opts = p.snapshot.options || [];

  for (const opt of opts) {
    const chip = el('button', {
      type: 'button',
      className: 'answer-chip',
      dataset: { tokenId: opt.optionTokenId },
    });
    appendFormattedText(chip, opt.text);
    chip.addEventListener('click', () => handleChipClick(opt.optionTokenId));
    chip.addEventListener('pointerdown', (e) => beginPointerDrag(e, { type: 'chip', tokenId: opt.optionTokenId, text: opt.text }));
    p.chipNodes.set(opt.optionTokenId, chip);
    bankEl.appendChild(chip);
  }

  const doneHint = el('span', {
    id: 'answer-bank-done-hint',
    className: 'muted small hidden',
    textContent: '所有答案已填入，確認後可點擊「提交答案」。',
  });
  bankEl.appendChild(doneHint);
  p.domBuiltKey = `${p.sessionId}:${p.viewMode}`;
}

function renderPracticeView(forceRebuild = false) {
  const p = state.practice;
  if (!p.snapshot) return;
  const targetKey = `${p.sessionId}:${p.viewMode}`;
  if (forceRebuild || p.domBuiltKey !== targetKey || p.slotNodes.size === 0) {
    buildPracticeDOM();
  }

  const qs = p.snapshot.questions || [];
  const total = qs.length;
  const filled = qs.filter((q) => Boolean(p.draftAnswers[String(q.slotIndex)])).length;

  $('practice-article-title').textContent = p.articleTitle;
  $('practice-filled-count').textContent = String(filled);
  $('practice-total-count').textContent = String(total);
  $('btn-practice-submit').disabled = filled < total || p.isSubmitting || p.conflictHalted;

  // 局部更新每個空格狀態（不重建文章 DOM，徹底消除畫面抖動）
  for (const q of qs) {
    const slotNode = p.slotNodes.get(q.slotIndex);
    if (!slotNode) continue;
    const tokenId = p.draftAnswers[String(q.slotIndex)] || null;
    const opt = tokenId ? getOptionById(tokenId) : null;

    slotNode.classList.toggle('is-filled', Boolean(opt));
    slotNode.classList.toggle('is-active', p.activeSlotIndex === q.slotIndex);
    slotNode.classList.toggle('is-selected-slot', p.selectedSlotIndex === q.slotIndex);
    slotNode.setAttribute(
      'aria-label',
      opt ? `空格 ${q.slotIndex + 1}，已填 ${opt.text}` : `空格 ${q.slotIndex + 1}，未填`,
    );

    const expectedText = opt ? opt.text : String(q.slotIndex + 1);
    const childClass = opt ? 'cloze-slot-text' : 'cloze-num';
    const curChild = slotNode.firstElementChild;
    if (!curChild || curChild.className !== childClass || curChild.dataset.raw !== expectedText) {
      clearNode(slotNode);
      const inner = el('span', { className: childClass, dataset: { raw: expectedText } });
      if (opt) appendFormattedText(inner, expectedText);
      else inner.textContent = expectedText;
      slotNode.appendChild(inner);
    }
  }

  // 局部更新答案區晶片
  const usedTokens = new Set(Object.values(p.draftAnswers).filter(Boolean));
  let remainingCount = 0;
  for (const opt of (p.snapshot.options || [])) {
    const chip = p.chipNodes.get(opt.optionTokenId);
    if (!chip) continue;
    const isUsed = usedTokens.has(opt.optionTokenId);
    if (!isUsed) remainingCount += 1;
    chip.classList.toggle('is-used', isUsed);
    chip.classList.toggle('is-selected', p.selectedChipId === opt.optionTokenId);
  }

  const doneHint = $('answer-bank-done-hint');
  if (doneHint) {
    doneHint.classList.toggle('hidden', !(remainingCount === 0 && total > 0));
  }
  updateAnswerBarPadding();
}

function assignChipToSlot(tokenId, targetSlotIndex) {
  const p = state.practice;
  const targetKey = String(targetSlotIndex);
  const srcSlot = findSlotHoldingToken(tokenId);
  const prevTargetToken = p.draftAnswers[targetKey] || null;

  if (srcSlot !== null) {
    if (srcSlot === targetSlotIndex) return;
    if (prevTargetToken) {
      p.draftAnswers[String(srcSlot)] = prevTargetToken;
      recordSlotFillTiming(srcSlot);
    } else {
      delete p.draftAnswers[String(srcSlot)];
    }
  }
  p.draftAnswers[targetKey] = tokenId;
  recordSlotFillTiming(targetSlotIndex);
  p.activeSlotIndex = targetSlotIndex;
  p.selectedChipId = null;
  p.selectedSlotIndex = null;
  saveLocalDraftFallback(p.sessionId, p.draftAnswers, p.timing);
  scheduleDraftSave();
  renderPracticeView();
}

function removeTokenFromSlot(slotIndex) {
  const key = String(slotIndex);
  if (!state.practice.draftAnswers[key]) return;
  delete state.practice.draftAnswers[key];
  state.practice.selectedSlotIndex = null;
  state.practice.selectedChipId = null;
  saveLocalDraftFallback(state.practice.sessionId, state.practice.draftAnswers, state.practice.timing);
  scheduleDraftSave();
  renderPracticeView();
}

function handleChipClick(tokenId) {
  if (state.practice.justDragged) return;
  const p = state.practice;
  if (p.selectedSlotIndex !== null) {
    assignChipToSlot(tokenId, p.selectedSlotIndex);
    return;
  }
  p.selectedChipId = (p.selectedChipId === tokenId) ? null : tokenId;
  renderPracticeView();
}

function handleSlotClick(slotIndex) {
  if (state.practice.justDragged) return;
  const p = state.practice;
  p.activeSlotIndex = slotIndex;

  if (p.selectedChipId) {
    assignChipToSlot(p.selectedChipId, slotIndex);
    return;
  }

  const slotToken = p.draftAnswers[String(slotIndex)] || null;
  if (p.selectedSlotIndex !== null) {
    if (p.selectedSlotIndex === slotIndex) {
      // 再點一次已選取的已填空格 → 退回答案區
      if (slotToken) removeTokenFromSlot(slotIndex);
      else {
        p.selectedSlotIndex = null;
        renderPracticeView();
      }
      return;
    }
    const srcToken = p.draftAnswers[String(p.selectedSlotIndex)] || null;
    if (srcToken) {
      assignChipToSlot(srcToken, slotIndex);
      return;
    }
  }

  p.selectedSlotIndex = slotIndex;
  renderPracticeView();
}

function findNearestSlot(clientX, clientY, tolerancePx = 30) {
  const under = document.elementsFromPoint(clientX, clientY);
  const direct = under.find((n) => n.classList && n.classList.contains('cloze-slot'));
  if (direct) return direct;

  let bestNode = null;
  let bestDist = Infinity;
  for (const node of state.practice.slotNodes.values()) {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
    const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
    const dist = Math.hypot(dx, dy);
    if (dist <= tolerancePx && dist < bestDist) {
      bestDist = dist;
      bestNode = node;
    }
  }
  return bestNode;
}

function isNearAnswerBar(clientX, clientY, tolerancePx = 24) {
  const bar = document.querySelector('#view-practice .sticky-answer-bar');
  if (!bar) return false;
  const rect = bar.getBoundingClientRect();
  return clientX >= rect.left - tolerancePx
    && clientX <= rect.right + tolerancePx
    && clientY >= rect.top - tolerancePx
    && clientY <= rect.bottom + tolerancePx;
}

function beginPointerDrag(e, payload) {
  if (e.button !== undefined && e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let ghost = null;
  let currentDropEl = null;

  const clearDropHighlight = () => {
    if (currentDropEl) {
      currentDropEl.classList.remove('is-drop-target');
      currentDropEl = null;
    }
  };

  const onMove = (ev) => {
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (!dragging && Math.hypot(dx, dy) < 6) return;

    if (!dragging) {
      dragging = true;
      ghost = el('div', { className: 'drag-ghost', textContent: payload.text });
      document.body.appendChild(ghost);
      if (e.currentTarget && e.currentTarget.classList) {
        e.currentTarget.classList.add('is-dragging');
      }
    }

    ev.preventDefault();
    ghost.style.left = `${ev.clientX}px`;
    ghost.style.top = `${ev.clientY}px`;

    clearDropHighlight();
    const slotHit = findNearestSlot(ev.clientX, ev.clientY, 30);
    if (slotHit) {
      slotHit.classList.add('is-drop-target');
      currentDropEl = slotHit;
    } else if (payload.type === 'slot' && isNearAnswerBar(ev.clientX, ev.clientY, 24)) {
      const ab = $('answer-bank');
      ab.classList.add('is-drop-target');
      currentDropEl = ab;
    }
  };

  const onUp = (ev) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);

    if (ghost) ghost.remove();
    document.querySelectorAll('.is-dragging').forEach((n) => n.classList.remove('is-dragging'));
    clearDropHighlight();

    if (!dragging) return;

    state.practice.justDragged = true;
    setTimeout(() => { state.practice.justDragged = false; }, 80);

    const slotHit = findNearestSlot(ev.clientX, ev.clientY, 30);
    if (slotHit && slotHit.dataset.slotIndex !== undefined) {
      assignChipToSlot(payload.tokenId, Number(slotHit.dataset.slotIndex));
      return;
    }
    if (payload.type === 'slot' && isNearAnswerBar(ev.clientX, ev.clientY, 24)) {
      removeTokenFromSlot(payload.slotIndex);
    }
  };

  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function jumpToRelativeSlot(delta) {
  const qs = state.practice.snapshot?.questions || [];
  if (qs.length === 0) return;
  const nextIdx = (state.practice.activeSlotIndex + delta + qs.length) % qs.length;
  state.practice.activeSlotIndex = nextIdx;
  renderPracticeView();
  const target = document.querySelector(`.cloze-slot[data-slot-index="${nextIdx}"]`);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function scheduleDraftSave() {
  if (!state.practice.sessionId || state.practice.conflictHalted) return;
  $('practice-draft-state').textContent = '尚未同步...';
  if (state.practice.saveTimer) clearTimeout(state.practice.saveTimer);
  state.practice.saveTimer = setTimeout(() => {
    state.practice.saveTimer = null;
    queueDraftSave();
  }, 550);
}

function queueDraftSave() {
  if (!state.practice.sessionId || state.practice.conflictHalted || state.practice.isSubmitting) return;
  const targetSessionId = state.practice.sessionId;
  const snapshotDraft = { ...state.practice.draftAnswers };
  const snapshotTiming = {
    activeMs: getCurrentActiveMs(),
    slots: JSON.parse(JSON.stringify(state.practice.timing?.slots || {})),
  };
  const localRev = state.practice.revision;

  state.practice.saveChain = state.practice.saveChain.then(async () => {
    if (state.practice.sessionId !== targetSessionId || state.practice.conflictHalted || state.practice.isSubmitting) {
      return;
    }
    try {
      await runTransaction(db, async (tx) => {
        const ref = sessionRef(targetSessionId);
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          state.practice.conflictHalted = true;
          throw new Error('SESSION_MISSING');
        }
        const data = snap.data();
        if (data.status !== 'in_progress') {
          state.practice.conflictHalted = true;
          throw new Error('SESSION_COMPLETED');
        }
        if ((data.revision || 0) > localRev) {
          state.practice.conflictHalted = true;
          state.practice.draftAnswers = { ...(data.draftAnswers || {}) };
          if (data.draftTiming) {
            state.practice.timing.activeMs = Number(data.draftTiming.activeMs || 0);
            state.practice.timing.slots = { ...(data.draftTiming.slots || {}) };
          }
          state.practice.revision = data.revision;
          throw new Error('SESSION_CONFLICT');
        }
        const nextRev = (data.revision || 0) + 1;
        tx.update(ref, {
          draftAnswers: snapshotDraft,
          draftTiming: snapshotTiming,
          revision: nextRev,
          updatedAt: Date.now(),
        });
        state.practice.revision = nextRev;
      });
      if (state.practice.sessionId === targetSessionId) {
        $('practice-draft-state').textContent = '草稿已同步';
      }
    } catch (err) {
      if (err.message === 'SESSION_COMPLETED') {
        showToast('此份練習已在另一台裝置提交，已停止覆蓋草稿。', 'warn', 5000);
        $('practice-draft-state').textContent = '已在其他裝置完成';
      } else if (err.message === 'SESSION_CONFLICT') {
        showToast('偵測到其他裝置更新了較新的作答草稿，已載入最新版本。', 'warn', 5000);
        state.practice.conflictHalted = false;
        $('practice-draft-state').textContent = '已載入雲端較新草稿';
        renderPracticeView();
      } else if (err.message === 'SESSION_MISSING') {
        showToast('此練習已不存在。', 'error');
        $('practice-draft-state').textContent = '草稿遺失';
      } else {
        $('practice-draft-state').textContent = '暫未同步（已保留本地作答）';
      }
    }
  });
}

// ==================== 13. 提交批改與結果呈現 ====================
async function handleSubmitPractice() {
  const p = state.practice;
  if (!p.snapshot || p.isSubmitting) return;

  const qs = p.snapshot.questions || [];
  if (qs.some((q) => !p.draftAnswers[String(q.slotIndex)])) {
    showToast('還有未填滿的空格喔！', 'warn');
    return;
  }

  if (p.saveTimer) {
    clearTimeout(p.saveTimer);
    p.saveTimer = null;
  }

  pausePracticeTimer();
  p.isSubmitting = true;
  renderPracticeView();

  const todayDay = getLocalStudyDay();
  const draftToSubmit = { ...p.draftAnswers };
  const timingToSubmit = JSON.parse(JSON.stringify(p.timing?.slots || {}));

  try {
    setLoading(true, '正在批改並更新遺忘曲線...');
    await p.saveChain;

    let finalGraded = null;
    let finalMetaPatch = null;
    let finalBank = null;
    let finalProgress = null;
    let alreadyCompleted = false;

    if (p.sessionId.startsWith('offline_') || !navigator.onLine) {
      throw new Error('OFFLINE_SUBMIT');
    }

    await runTransaction(db, async (tx) => {
      const sRef = sessionRef(p.sessionId);
      const mRef = metaRef(p.articleId);
      const kRef = bankRef(p.articleId);
      const prRef = progRef(p.articleId);

      const [sSnap, mSnap, kSnap, prSnap] = await Promise.all([
        tx.get(sRef),
        tx.get(mRef),
        tx.get(kRef),
        tx.get(prRef),
      ]);

      if (!sSnap.exists()) throw new Error('找不到此練習紀錄。');
      const sData = sSnap.data();

      if (sData.status === 'completed') {
        alreadyCompleted = true;
        if (sData.resultSnapshot) {
          const parsed = JSON.parse(sData.resultSnapshot);
          if (!parsed.abandoned) finalGraded = parsed;
        }
        return;
      }

      if (!mSnap.exists() || mSnap.data().status === 'deleting') {
        throw new Error('所屬文章已不存在或正在刪除。');
      }

      const snapshot = JSON.parse(sData.questionSnapshot);
      finalGraded = gradePracticeSession(snapshot, draftToSubmit, timingToSubmit);
      finalBank = kSnap.exists() ? decodeBankPayload(kSnap.data().payload) : createEmptyBank();
      const curProg = prSnap.exists() ? decodeProgressPayload(prSnap.data().payload) : createEmptyProgress();

      const settled = settlePracticeResult(finalBank, curProg, mSnap.data(), finalGraded, todayDay);
      finalProgress = settled.progress;
      finalMetaPatch = settled.metaPatch;

      const progPayload = encodeProgressPayload(finalProgress);
      if (utf8ByteLength(progPayload) > LIMITS.PROGRESS_PAYLOAD_BYTES) {
        throw new Error(`進度文件超出 ${LIMITS.PROGRESS_PAYLOAD_BYTES.toLocaleString()} bytes 上限，請刪除部分題庫字句後再試。`);
      }

      const now = Date.now();
      if (prSnap.exists()) {
        tx.update(prRef, { payload: progPayload, updatedAt: now });
      } else {
        tx.set(prRef, { payload: progPayload, updatedAt: now });
      }
      tx.update(mRef, { ...finalMetaPatch, updatedAt: now });
      tx.update(sRef, {
        status: 'completed',
        revision: (sData.revision || 0) + 1,
        draftAnswers: draftToSubmit,
        resultSnapshot: JSON.stringify(finalGraded),
        completedAt: now,
        updatedAt: now,
      });
    });

    clearLocalDraftFallback(p.sessionId);
    if (!alreadyCompleted) {
      state.todayCompletedCount = (state.todayCompletedCount || 0) + 1;
    }

    if (finalMetaPatch) {
      const art = state.articles.find((a) => a.id === p.articleId);
      if (art) Object.assign(art, finalMetaPatch);
      saveOfflineWorkspaceMeta();
    }

    state.inProgressSession = null;
    state.lastPracticedArticleId = p.articleId;
    try { localStorage.setItem(getLastPracticedKey(), p.articleId); } catch {}

    if (alreadyCompleted && !finalGraded) {
      showToast('此份練習先前已結束或放棄。', 'info');
      switchView('dashboard');
      return;
    }

    if (alreadyCompleted) {
      showToast('此練習已在另一裝置提交，直接顯示批改結果。', 'info');
    }

    renderResultView(finalGraded, p.content, finalProgress, p.articleId, p.scopeType, p.scopeCategoryId);
    switchView('result');
  } catch (err) {
    const isOfflineErr = err?.message === 'OFFLINE_SUBMIT'
      || !navigator.onLine
      || err?.code === 'unavailable'
      || /offline|network/i.test(err?.message || '');

    if (isOfflineErr) {
      try {
        const cached = await idbGetOne(p.articleId);
        const bank = cached?.bank || createEmptyBank();
        const curProg = cached?.progress || createEmptyProgress();
        const art = state.articles.find((a) => a.id === p.articleId) || { id: p.articleId };

        const offlineGraded = gradePracticeSession(p.snapshot, draftToSubmit, timingToSubmit);
        const settled = settlePracticeResult(bank, curProg, art, offlineGraded, todayDay);

        Object.assign(art, settled.metaPatch);
        saveOfflineWorkspaceMeta();
        if (cached) {
          cached.progress = settled.progress;
          cached.updatedAt = Date.now();
          await idbPut(cached);
        }

        const queue = getPendingSyncQueue();
        queue.push({
          sessionId: p.sessionId,
          articleId: p.articleId,
          scopeType: p.scopeType,
          scopeCategoryId: p.scopeCategoryId,
          questionSnapshot: JSON.stringify(p.snapshot),
          draftAnswers: draftToSubmit,
          timingSlots: timingToSubmit,
          todayDay,
          completedAt: Date.now(),
        });
        setPendingSyncQueue(queue);

        clearLocalDraftFallback(p.sessionId);
        state.todayCompletedCount = (state.todayCompletedCount || 0) + 1;
        state.inProgressSession = null;
        state.lastPracticedArticleId = p.articleId;
        setSyncStatus('warn', `待同步 (${queue.length})`);
        showToast('離線批改完成！紀錄已暫存於本機，恢復網路後將自動同步。', 'info', 5000);

        renderResultView(offlineGraded, p.content, settled.progress, p.articleId, p.scopeType, p.scopeCategoryId);
        switchView('result');
        return;
      } catch (offlineHandleErr) {
        console.error(offlineHandleErr);
      }
    }

    p.isSubmitting = false;
    resumePracticeTimer();
    renderPracticeView();
    showToast(`提交尚未同步，本地作答已保留，請勿關閉頁面：${formatErr(err)}`, 'error', 6000);
  } finally {
    setLoading(false);
  }
}

function renderResultView(graded, content, progress, articleId, scopeType, scopeCategoryId) {
  const banner = $('result-banner');
  const isPerfect = graded.wrong === 0;
  banner.classList.toggle('is-perfect', isPerfect);
  banner.classList.toggle('has-errors', !isPerfect);

  $('result-headline').textContent = isPerfect
    ? `完美完成！${graded.correct} / ${graded.total}（100%）`
    : `完成訂正：${graded.correct} / ${graded.total}（${graded.accuracyPct}%）`;
  const avgSecText = graded.avgResponseMs > 0
    ? `（平均每題 ${(graded.avgResponseMs / 1000).toFixed(1)} 秒）`
    : '';
  $('result-subtext').textContent = isPerfect
    ? `所有空格皆答對${avgSecText}，系統已結合反應時間延長本次知識點的複習間隔。`
    : `共有 ${graded.wrong} 題答錯${avgSecText}，已提高這些知識點在未來練習的抽選優先度。`;

  const retryBtn = $('btn-result-retry');
  const nextBtn = $('btn-result-next');
  retryBtn.onclick = () => startPractice({ scopeType: 'article', articleId });
  nextBtn.textContent = scopeType === 'article' ? '隨機下一篇' : '進入下一篇';
  nextBtn.onclick = () => {
    if (scopeType === 'category' && scopeCategoryId) {
      startPractice({ scopeType: 'category', categoryId: scopeCategoryId });
    } else if (scopeType === 'collection' && scopeCategoryId) {
      startPractice({ scopeType: 'collection', categoryId: scopeCategoryId });
    } else {
      startPractice({ scopeType: 'all' });
    }
  };

  // 完整文章保留，空格處以顏色＋文字／圖示雙重標示（支援表格與公式）
  const bodyEl = $('result-body');
  clearNode(bodyEl);
  const items = [...graded.items].sort((a, b) => a.start - b.start);

  renderRichContent(bodyEl, content, items, (item) => {
    if (item.isCorrect) {
      const expSpan = el('span');
      appendFormattedText(expSpan, item.expectedText);
      return el('span', { className: 'graded-mark graded-correct' }, [
        expSpan,
        el('span', { className: 'graded-tag', textContent: ' ✓' }),
      ]);
    }
    const userSpan = el('span', { className: 'graded-user-ans' });
    appendFormattedText(userSpan, item.chosenText || '（未填）');
    const corrSpan = el('span', { className: 'graded-correction' });
    appendFormattedText(corrSpan, item.expectedText);
    return el('span', { className: 'graded-mark graded-wrong' }, [
      userSpan,
      el('span', { className: 'graded-tag', textContent: ' ✕ 正確：' }),
      corrSpan,
    ]);
  });

  // 錯誤知識點展開詳情
  const wrongCard = $('result-wrong-card');
  const wrongList = $('result-wrong-list');
  clearNode(wrongList);
  if (graded.wrongItems.length === 0) {
    wrongCard.classList.add('hidden');
  } else {
    wrongCard.classList.remove('hidden');
    for (const w of graded.wrongItems) {
      const cProg = progress?.concepts?.[w.phraseId];
      const ctxStart = Math.max(0, w.start - 50);
      const ctxEnd = Math.min(content.length, w.end + 50);
      const snippet = `${ctxStart > 0 ? '…' : ''}${content.slice(ctxStart, ctxEnd)}${ctxEnd < content.length ? '…' : ''}`;

      wrongList.appendChild(el('details', { className: 'wrong-item', open: true }, [
        el('summary', {}, [
          el('span', { textContent: `✕ ${w.expectedText}` }),
          el('span', { className: 'muted small', textContent: `你的答案：${w.chosenText || '（未填）'}` }),
        ]),
        el('div', { className: 'wrong-details' }, [
          el('div', {}, [el('strong', { textContent: '所在原句：' })]),
          el('div', { className: 'wrong-sentence', textContent: w.sentence || snippet }),
          el('div', {}, [el('strong', { textContent: '上下文節錄：' })]),
          el('div', { className: 'wrong-sentence', textContent: snippet }),
          el('div', { className: 'wrong-meta' }, [
            el('span', { textContent: `累積答錯：${cProg ? cProg.wrong : 1} 次` }),
            el('span', { textContent: `下次複習日：${cProg ? formatStudyDay(cProg.dueDay) : '明天'}` }),
          ]),
        ]),
      ]));
    }
  }
}

// ==================== 14. 錯題紀錄視圖 ====================
async function loadAndRenderErrors() {
  const listEl = $('errors-list');
  clearNode(listEl);
  listEl.appendChild(el('p', { className: 'muted small', textContent: '載入錯題紀錄中...' }));

  const tab = state.errorTab;
  const targets = state.articles.filter((a) => (
    tab === 'weak' ? (a.weakConceptCount || 0) > 0 : (a.historyWrongCount || 0) > 0
  ));

  if (targets.length === 0) {
    clearNode(listEl);
    listEl.appendChild(el('div', {
      className: 'empty-state',
      textContent: tab === 'weak' ? '目前沒有待補強的錯題概念，表現很好！' : '目前還沒有歷史答錯紀錄。',
    }));
    return;
  }

  try {
    const entries = [];
    for (const art of targets) {
      const [kSnap, pSnap] = await Promise.all([getDoc(bankRef(art.id)), getDoc(progRef(art.id))]);
      if (!kSnap.exists() || !pSnap.exists()) continue;
      const bank = decodeBankPayload(kSnap.data().payload);
      const prog = decodeProgressPayload(pSnap.data().payload);
      const pMap = new Map(bank.phrases.map((p) => [p.id, p]));

      for (const [idStr, c] of Object.entries(prog.concepts)) {
        const phrase = pMap.get(Number(idStr));
        if (!phrase) continue;
        if (tab === 'weak' && c.lastResult !== 0) continue;
        if (tab === 'history' && (c.wrong || 0) === 0) continue;
        entries.push({
          articleId: art.id,
          articleTitle: art.title,
          categoryPath: getCategoryPath(art.categoryId),
          text: phrase.text,
          wrong: c.wrong || 0,
          correct: c.correct || 0,
          familiarity: c.familiarity || 0,
          lastDay: c.lastDay,
          dueDay: c.dueDay,
          lastResult: c.lastResult,
        });
      }
    }

    entries.sort((a, b) => (a.dueDay ?? 99999) - (b.dueDay ?? 99999) || b.wrong - a.wrong);
    clearNode(listEl);

    if (entries.length === 0) {
      listEl.appendChild(el('div', { className: 'empty-state', textContent: '目前無符合條件的錯題概念。' }));
      return;
    }

    for (const e of entries) {
      listEl.appendChild(el('div', { className: 'error-item' }, [
        el('div', { className: 'error-item-head' }, [
          el('strong', { textContent: e.text }),
          el('div', { className: 'btn-row' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-primary',
              textContent: '練習該篇',
              onclick: () => startPractice({ scopeType: 'article', articleId: e.articleId }),
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-outline',
              textContent: '檢視題庫',
              onclick: () => openBankView(e.articleId),
            }),
          ]),
        ]),
        el('div', { className: 'error-item-meta' }, [
          el('span', { textContent: `文章：${e.articleTitle}` }),
          el('span', { textContent: `分類：${e.categoryPath}` }),
          el('span', { textContent: `錯 ${e.wrong} 次 / 對 ${e.correct} 次` }),
          el('span', { textContent: `熟悉度：${e.familiarity}%` }),
          el('span', { textContent: `上次練習：${formatStudyDay(e.lastDay)}` }),
          el('span', { textContent: `下次複習：${formatStudyDay(e.dueDay)}` }),
        ]),
      ]));
    }
  } catch (err) {
    clearNode(listEl);
    listEl.appendChild(el('div', { className: 'error-text', textContent: `載入失敗：${formatErr(err)}` }));
  }
}

// ==================== 15. 設定與維護 ====================
function loadByokForm() {
  const cfg = getByokConfig();
  $('byok-provider').value = cfg?.provider || 'gemini';
  $('byok-endpoint').value = cfg?.endpoint || '';
  $('byok-model').value = cfg?.model || '';
  $('byok-key').value = cfg?.key || '';
}

async function handlePruneSessions(days) {
  const ok = await confirmDialog({
    title: `清理 ${days} 天前舊練習紀錄`,
    message: `將嘗試刪除超過 ${days} 天前的已完成練習快照，不會影響目前文章與熟悉度統計。確定繼續嗎？`,
    confirmLabel: '開始清理',
    danger: true,
  });
  if (!ok) return;

  try {
    setLoading(true, '正在清理舊練習快照...');
    const cutoff = Date.now() - days * 86400000;
    const snap = await getDocs(query(sessionsCol(), where('status', '==', 'completed')));
    const targets = snap.docs
      .filter((d) => {
        const ts = d.data().completedAt || d.data().updatedAt || 0;
        return ts > 0 && ts < cutoff;
      })
      .map((d) => d.ref);

    if (targets.length === 0) {
      showToast(`沒有超過 ${days} 天前的已完成紀錄。`, 'info');
      return;
    }

    for (let i = 0; i < targets.length; i += BATCH_DELETE_CHUNK) {
      const batch = writeBatch(db);
      for (const r of targets.slice(i, i + BATCH_DELETE_CHUNK)) batch.delete(r);
      await batch.commit();
    }
    showToast(`已清理 ${targets.length} 筆舊練習紀錄。`, 'success');
  } catch (err) {
    showToast(`清理失敗：${formatErr(err)}（若為權限不足，請參考說明微調 firestore.rules 的 practiceSessions delete 規則）`, 'error', 6000);
  } finally {
    setLoading(false);
  }
}

// ==================== 16. 帳號登出狀態重設 ====================
function clearRuntimeState() {
  if (state.practice.saveTimer) {
    clearTimeout(state.practice.saveTimer);
    state.practice.saveTimer = null;
  }
  state.user = null;
  state.categoryNodes = {};
  state.categoryRev = 0;
  state.customCollections = {};
  state.articles = [];
  state.selectedCategoryId = CAT_ALL;
  state.selectedCollectionId = null;
  state.searchQuery = '';
  state.searchStatus = 'all';
  state.deepSearchHits = null;
  state.deepSearchActiveQuery = '';
  state.inProgressSession = null;
  state.lastPracticedArticleId = null;
  state.bank = { articleId: null, content: '', data: createEmptyBank(), progress: createEmptyProgress(), bankRev: 0, selectedPhraseId: null };
  state.practice.snapshot = null;
  state.practice.sessionId = null;
  state.practice.draftAnswers = {};
  $('lib-search-input').value = '';
  clearNode($('article-list'));
  clearNode($('category-tree-list'));
  clearNode($('collection-list'));
  clearNode($('practice-body'));
  clearNode($('answer-bank'));
  clearNode($('result-body'));
  clearNode($('errors-list'));
}

// ==================== 17. 事件綁定與啟動 ====================
function bindEvents() {
  // Auth 分頁
  document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authTab = btn.dataset.authTab;
      document.querySelectorAll('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      $('btn-auth-submit').textContent = state.authTab === 'login' ? '登入' : '建立帳號';
      $('auth-error').classList.add('hidden');
    });
  });

  $('form-auth').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('auth-error');
    errEl.classList.add('hidden');
    if (!auth) {
      errEl.textContent = '請先在 app.js 填入你的 FIREBASE_CONFIG 設定值。';
      errEl.classList.remove('hidden');
      return;
    }
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    try {
      setLoading(true, state.authTab === 'login' ? '登入中...' : '建立帳號中...');
      if (state.authTab === 'login') {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      errEl.textContent = formatErr(err);
      errEl.classList.remove('hidden');
    } finally {
      setLoading(false);
    }
  });

  $('btn-auth-reset').addEventListener('click', async () => {
    const email = $('auth-email').value.trim();
    if (!email) {
      showToast('請先在上方輸入你的電子郵件，再點忘記密碼。', 'warn');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      showToast('已寄出密碼重設信，請查看信箱。', 'success');
    } catch (err) {
      showToast(formatErr(err), 'error');
    }
  });

  $('btn-auth-google').addEventListener('click', async () => {
    if (!auth) {
      showToast('請先填入 FIREBASE_CONFIG。', 'error');
      return;
    }
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
      $('auth-error').textContent = formatErr(err);
      $('auth-error').classList.remove('hidden');
    }
  });

  $('btn-logout').addEventListener('click', async () => {
    if (state.practice.saveTimer) {
      clearTimeout(state.practice.saveTimer);
      state.practice.saveTimer = null;
    }
    await signOut(auth);
  });

  // 導覽
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.nav));
  });

  // Modal 關閉鈕
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  // Dashboard
  $('btn-dash-new-article').addEventListener('click', openImportModal);
  $('btn-dash-start-random').addEventListener('click', () => startPractice({ scopeType: 'all' }));
  $('btn-resume-session').addEventListener('click', resumeInProgressSession);
  $('btn-discard-session').addEventListener('click', discardInProgressSession);

  // Library
  $('btn-lib-new-article').addEventListener('click', openImportModal);
  $('btn-cat-add-root').addEventListener('click', () => openAddCategoryModal(null));
  if ($('btn-col-add')) {
    $('btn-col-add').addEventListener('click', openAddCollectionModal);
  }
  if ($('btn-col-manage-articles')) {
    $('btn-col-manage-articles').addEventListener('click', () => {
      if (state.selectedCollectionId) openManageCollectionArticlesModal(state.selectedCollectionId);
    });
  }
  $('btn-cat-practice-selected').addEventListener('click', () => {
    if (state.selectedCollectionId && state.customCollections[state.selectedCollectionId]) {
      startPractice({ scopeType: 'collection', categoryId: state.selectedCollectionId });
      return;
    }
    if (state.selectedCategoryId !== CAT_ALL && state.selectedCategoryId !== CAT_UNCATEGORIZED) {
      startPractice({ scopeType: 'category', categoryId: state.selectedCategoryId });
    }
  });
  $('lib-search-input').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    if (state.searchQuery.trim() !== state.deepSearchActiveQuery) {
      state.deepSearchHits = null;
      state.deepSearchActiveQuery = '';
    }
    renderArticleList();
  });
  $('btn-lib-deep-search').addEventListener('click', handleDeepSearch);
  $('lib-status-filter').addEventListener('change', (e) => {
    state.searchStatus = e.target.value;
    renderArticleList();
  });
  if ($('lib-sort-select')) {
    $('lib-sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderArticleList();
    });
  }

  // Import Modal
  $('import-file-input').addEventListener('change', (e) => handleImportFileSelect(e.target.files?.[0]));
  $('import-content').addEventListener('input', updateImportCounters);
  $('import-content').addEventListener('paste', (e) => {
    const pasted = e.clipboardData?.getData('text/plain');
    if (!pasted || !pasted.includes('\t')) return;
    const lines = pasted.replace(/\r\n?/g, '\n').split('\n');
    const tabLines = lines.filter((l) => l.includes('\t'));
    if (tabLines.length >= 2) {
      e.preventDefault();
      const converted = lines.map((line, idx) => {
        if (!line.includes('\t')) return line;
        const cols = line.split('\t').map((c) => c.trim());
        const mdRow = `| ${cols.join(' | ')} |`;
        if (idx === 0) {
          const sep = `| ${cols.map(() => '---').join(' | ')} |`;
          return `${mdRow}\n${sep}`;
        }
        return mdRow;
      }).join('\n');
      const ta = $('import-content');
      const s = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, s) + converted + ta.value.slice(end);
      updateImportCounters();
      showToast('已自動將貼上的表格轉換為 Markdown 表格格式', 'info');
    }
  });
  $('btn-import-unwrap').addEventListener('click', () => {
    $('import-content').value = unwrapHardLineBreaks($('import-content').value);
    updateImportCounters();
  });
  $('btn-import-dehyphen').addEventListener('click', () => {
    $('import-content').value = dehyphenateEnglish($('import-content').value);
    updateImportCounters();
  });
  if ($('btn-import-to-table')) {
    $('btn-import-to-table').addEventListener('click', () => {
      const ta = $('import-content');
      const selStart = ta.selectionStart ?? 0;
      const selEnd = ta.selectionEnd ?? 0;
      const hasSelection = selEnd > selStart;
      const targetText = hasSelection ? ta.value.slice(selStart, selEnd) : ta.value;
      const lines = targetText.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        showToast('請先貼上或反白選取至少兩行要轉成表格的文字。', 'warn');
        return;
      }
      const colsStr = window.prompt('請輸入表格有幾欄（例如 4）：', '4');
      const cols = Number(colsStr);
      if (!Number.isInteger(cols) || cols < 2 || cols > 20) {
        showToast('欄數必須為 2 到 20 的整數。', 'warn');
        return;
      }
      const mdRows = [];
      for (let i = 0; i < lines.length; i += cols) {
        const chunk = lines.slice(i, i + cols);
        while (chunk.length < cols) chunk.push('');
        mdRows.push(`| ${chunk.join(' | ')} |`);
        if (i === 0) {
          mdRows.push(`| ${chunk.map(() => '---').join(' | ')} |`);
        }
      }
      const result = mdRows.join('\n');
      if (hasSelection) {
        ta.value = ta.value.slice(0, selStart) + result + ta.value.slice(selEnd);
      } else {
        ta.value = result;
      }
      updateImportCounters();
      showToast('已轉換為 Markdown 表格！', 'success');
    });
  }
  $('btn-import-submit').addEventListener('click', handleSaveNewArticle);

  // Bank View
  $('btn-bank-back').addEventListener('click', () => switchView('library'));
  $('btn-bank-practice').addEventListener('click', () => {
    showToast('已完成文章與題庫建立！', 'success');
    switchView('library');
  });
  $('btn-ai-copy-prompt').addEventListener('click', handleCopyAiPrompt);
  $('btn-ai-byok-run').addEventListener('click', handleRunAutoAi);
  $('btn-ai-import-json').addEventListener('click', handleImportAiJson);
  $('btn-manual-phrase-add').addEventListener('click', handleManualAddPhrase);
  $('manual-phrase-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleManualAddPhrase(); }
  });
  $('btn-bank-refill-occ').addEventListener('click', handleRefillOccurrences);

  // Practice Entry
  $('btn-entry-all').addEventListener('click', () => startPractice({ scopeType: 'all' }));
  $('btn-entry-category').addEventListener('click', () => {
    const cid = $('entry-category-select').value;
    if (cid) startPractice({ scopeType: 'category', categoryId: cid });
  });
  if ($('btn-entry-collection')) {
    $('btn-entry-collection').addEventListener('click', () => {
      const colId = $('entry-collection-select').value;
      if (colId) startPractice({ scopeType: 'collection', categoryId: colId });
    });
  }
  $('btn-entry-article').addEventListener('click', () => {
    const aid = $('entry-article-select').value;
    if (aid) startPractice({ scopeType: 'article', articleId: aid });
  });

  // Practice View
  document.querySelectorAll('[data-practice-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.practice.viewMode = btn.dataset.practiceView;
      document.querySelectorAll('[data-practice-view]').forEach((b) => b.classList.toggle('active', b === btn));
      renderPracticeView(true);
    });
  });
  $('btn-practice-prev').addEventListener('click', () => jumpToRelativeSlot(-1));
  $('btn-practice-next').addEventListener('click', () => jumpToRelativeSlot(1));
  $('btn-practice-exit').addEventListener('click', () => {
    pausePracticeTimer();
    if (state.practice.saveTimer) {
      clearTimeout(state.practice.saveTimer);
      state.practice.saveTimer = null;
      queueDraftSave();
    }
    switchView('dashboard');
  });
  $('btn-practice-submit').addEventListener('click', handleSubmitPractice);

  // 監聽分頁切換與視窗焦點，暫停／恢復作答計時
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pausePracticeTimer();
    else if (state.activeView === 'practice') resumePracticeTimer();
  });
  window.addEventListener('blur', () => pausePracticeTimer());
  window.addEventListener('focus', () => {
    if (state.activeView === 'practice' && !document.hidden) resumePracticeTimer();
  });

  // 動態同步固定底部答案列高度，確保永不遮擋文章最後幾行
  const barEl = document.querySelector('#view-practice .sticky-answer-bar');
  if (barEl && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => updateAnswerBarPadding());
    ro.observe(barEl);
  }

  // Errors View
  document.querySelectorAll('[data-error-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.errorTab = btn.dataset.errorTab;
      document.querySelectorAll('[data-error-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      loadAndRenderErrors();
    });
  });

  // Settings View (AI 服務狀態與維護)
  if ($('btn-ai-check')) {
    $('btn-ai-check').addEventListener('click', () => checkAiServiceStatus());
  }
  $('btn-clear-idb').addEventListener('click', async () => {
    await idbClearUser();
    state.deepSearchHits = null;
    state.deepSearchActiveQuery = '';
    await refreshIdbCacheInfo();
    showToast('已清除本機全文搜尋快取。', 'success');
  });
  $('btn-prune-30').addEventListener('click', () => handlePruneSessions(30));
  $('btn-prune-90').addEventListener('click', () => handlePruneSessions(90));
}

function init() {
  bindEvents();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  window.addEventListener('online', () => {
    if (state.user) syncPendingOfflineResults().catch(() => {});
  });
  window.addEventListener('offline', () => {
    setSyncStatus('warn', '離線模式');
    showToast('已進入離線模式，已快取的文章仍可正常練習與作答。', 'info');
  });

  if (!CONFIG_READY) {
    $('auth-error').textContent = '尚未填入 FIREBASE_CONFIG：請開啟 app.js，將專案設定貼到檔案最上方後重新部署。';
    $('auth-error').classList.remove('hidden');
    return;
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      clearRuntimeState();
      $('app-shell').classList.add('hidden');
      $('view-auth').classList.remove('hidden');
      return;
    }
    state.user = user;
    $('user-email-label').textContent = user.email || '';
    $('view-auth').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    switchView('dashboard');
    await loadWorkspace();
  });
}

init();
