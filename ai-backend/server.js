import express from 'express';
import crypto from 'crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

if (getApps().length === 0) {
  initializeApp({ projectId: 'cloze-kb' });
}

const app = express();
app.use(express.json({ limit: '100kb' }));

const ALLOWED_ORIGINS = new Set([
  'https://luhluh87878.github.io',
]);

app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  if (
    ALLOWED_ORIGINS.has(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

// Simple per-user sliding window rate limiter (max 10 requests / 60s)
const rateMap = new Map();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;

// In-flight deduplication map
const inflightMap = new Map();

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'AUTH_REQUIRED', message: '請先登入後再使用 AI 分析服務。' });
  }
  try {
    const decoded = await getAuth().verifyIdToken(header.slice(7));
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'AUTH_INVALID', message: '登入憑證已過期，請重新登入。' });
  }
}

function checkRateLimit(uid) {
  const now = Date.now();
  const timestamps = (rateMap.get(uid) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX) {
    rateMap.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  rateMap.set(uid, timestamps);
  return true;
}

async function callGeminiWithRetry(prompt, apiKey, retries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
          }),
        }
      );

      if (response.status === 429 || response.status >= 500) {
        lastErr = new Error(`UPSTREAM_${response.status}`);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
          continue;
        }
      }
      if (!response.ok) {
        throw new Error(`UPSTREAM_${response.status}`);
      }
      const data = await response.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('AI_UNAVAILABLE');
}

app.get('/api/ai/status', (_req, res) => {
  const configured = Boolean(process.env.GEMINI_API_KEY);
  res.json({
    ok: true,
    available: configured,
    features: {
      articleAnalysis: configured,
      candidateExtraction: configured,
    },
  });
});

app.post('/api/ai/analyze', requireAuth, async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'AI_NOT_CONFIGURED',
      message: 'AI 服務尚未啟用，請稍後再試或使用免金鑰 Prompt 匯入。',
    });
  }

  const uid = req.user.uid;
  if (!checkRateLimit(uid)) {
    return res.status(429).json({
      error: 'RATE_LIMITED',
      message: '請求過於頻繁，請稍候片刻再試。',
    });
  }

  const { title, content, prompt } = req.body || {};
  if (!content || typeof content !== 'string' || content.trim().length < 10) {
    return res.status(400).json({ error: 'INVALID_CONTENT', message: '文章內容過短，無法分析。' });
  }

  const hash = crypto.createHash('sha256').update(`${uid}:${title || ''}:${content}`).digest('hex');
  if (inflightMap.has(hash)) {
    try {
      const result = await inflightMap.get(hash);
      return res.json(result);
    } catch {
      return res.status(502).json({ error: 'AI_FAILED', message: 'AI 服務暫時無法回應，請稍後重試。' });
    }
  }

  const analysisPrompt = typeof prompt === 'string' && prompt.trim().length > 20
    ? prompt
    : `請閱讀文章並回傳 JSON 陣列（欄位 text, type, importance）：\n標題：${title || ''}\n內容：\n${content}`;

  const taskPromise = (async () => {
    const rawText = await callGeminiWithRetry(analysisPrompt, apiKey);
    return { rawText };
  })();

  inflightMap.set(hash, taskPromise);
  try {
    const result = await taskPromise;
    return res.json(result);
  } catch {
    return res.status(502).json({
      error: 'AI_FAILED',
      message: 'AI 服務暫時無法回應，請稍後再試。',
    });
  } finally {
    inflightMap.delete(hash);
  }
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Cloze KB AI backend listening on http://localhost:${port}`);
});
