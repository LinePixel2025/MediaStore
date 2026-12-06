'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_BASE = 'https://api.openai.com/v1';
const TIMEOUT_MS = 45000;
const MOCK = process.env.AI_MOCK === '1';

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('已暂停'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('已暂停'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function normalizeBaseUrl(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { ok: false, error: '请填写接口地址' };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: '接口地址格式不正确' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: '接口地址需以 http:// 或 https:// 开头' };
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (url.protocol === 'http:' && !local) {
    return { ok: false, error: '非本机地址必须使用 https' };
  }
  url.search = '';
  url.hash = '';
  let pathname = url.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/chat\/completions$/, '');
  if (!pathname) pathname = '/v1';
  url.pathname = pathname;
  return { ok: true, baseUrl: url.toString().replace(/\/+$/, '') };
}

function isConfigured(cfg) {
  if (MOCK) return true;
  if (!cfg) return false;
  if (!normalizeBaseUrl(cfg.baseUrl).ok) return false;
  return !!(String(cfg.model || '').trim() && String(cfg.apiKey || '').trim());
}

function maskKey(key) {
  const text = String(key == null ? '' : key);
  if (!text) return '';
  if (text.length <= 8) return '••••';
  return text.slice(0, 3) + '…' + text.slice(-4);
}

function cleanName(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .replace(/^#+/, '')
    .replace(/[,，、;；:："“”'‘’[\]【】]/g, '')
    .replace(/\s+/g, '')
    .slice(0, 24);
}

function buildPrompt(vocab) {
  const list = (vocab || [])
    .slice(0, 32)
    .map((name) => String(name))
    .filter(Boolean)
    .join('、');
  const tail = '只输出 JSON，不要解释：{"tags":[],"suggest":[]}';
  if (!list) {
    return '现在还没有标签。给这张照片起最多 3 个新标签（2-6 个汉字，概括主题或场景）。' + tail;
  }
  return (
    '现有标签：' + list + '\n' +
    '给这张照片：1) 从现有标签里挑最多 3 个最贴切的填入 tags；2) 都不适合时，给最多 2 个新标签（2-6 个汉字）填入 suggest。' +
    tail
  );
}

function extractJson(text) {
  let source = String(text == null ? '' : text).trim();
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const inner = fenced[1].trim();
    const obj = firstJsonObject(inner);
    if (obj) return obj;
  }
  return firstJsonObject(source);
}

function firstJsonObject(source) {
  const candidates = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
      if (depth === 0 && start >= 0) {
        candidates.push(source.slice(start, i + 1));
        start = -1;
      }
    }
  }
  let fallback = null;
  for (const chunk of candidates) {
    try {
      const obj = JSON.parse(chunk);
      if (obj && typeof obj === 'object') {
        if ('tags' in obj || 'suggest' in obj || 'labels' in obj) return obj;
        if (!fallback) fallback = obj;
      }
    } catch {
      /* 思考过程中的碎括号，跳过 */
    }
  }
  return fallback;
}

function sanitize(parsed, vocab) {
  const map = new Map();
  for (const name of vocab || []) map.set(String(name).toLowerCase(), String(name));
  const tags = [];
  const suggest = [];
  const seenTags = new Set();
  const seenSuggest = new Set();

  const pushTag = (raw) => {
    const cleaned = cleanName(raw);
    if (!cleaned) return false;
    const canonical = map.get(cleaned.toLowerCase());
    if (canonical && !seenTags.has(canonical) && tags.length < 4) {
      tags.push(canonical);
      seenTags.add(canonical);
      return true;
    }
    return false;
  };

  const pushSuggest = (raw) => {
    const cleaned = cleanName(raw);
    if (!cleaned || cleaned.length > 12) return;
    const canonical = map.get(cleaned.toLowerCase());
    if (canonical) {
      if (!seenTags.has(canonical) && tags.length < 4) {
        tags.push(canonical);
        seenTags.add(canonical);
      }
      return;
    }
    if (seenSuggest.has(cleaned) || seenTags.has(cleaned)) return;
    if (suggest.length >= 3) return;
    suggest.push(cleaned);
    seenSuggest.add(cleaned);
  };

  const rawTags = Array.isArray(parsed.tags) ? parsed.tags : Array.isArray(parsed.labels) ? parsed.labels : [];
  const rawSuggest = Array.isArray(parsed.suggest)
    ? parsed.suggest
    : Array.isArray(parsed.suggestions)
      ? parsed.suggestions
      : [];
  for (const raw of rawTags) {
    if (!pushTag(raw)) pushSuggest(raw);
  }
  for (const raw of rawSuggest) pushSuggest(raw);
  return { tags, suggest };
}

function contentText(data) {
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => typeof part === 'string' || !part || !/thinking|reasoning/i.test(String(part.type || '')))
      .map((part) => (typeof part === 'string' ? part : (part && (part.text || part.content)) || ''))
      .join('');
  }
  return '';
}

function errorText(out) {
  const data = out && out.data;
  if (data && data.error) {
    if (typeof data.error === 'string') return data.error;
    if (data.error.message) return String(data.error.message);
  }
  if (data && data.message) return String(data.message);
  return String((out && out.text) || '').slice(0, 300);
}

function shortText(text) {
  const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return value.length > 120 ? value.slice(0, 117) + '…' : value;
}

async function requestChat(cfg, body, signal) {
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + String(cfg.apiKey || ''),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      text,
      retryAfter: Number(res.headers.get('retry-after')) || 0,
    };
  } catch (err) {
    if (signal && signal.aborted) return { ok: false, status: 0, aborted: true, message: '已暂停' };
    if (timedOut) return { ok: false, status: 0, timeout: true, message: '接口请求超时' };
    return { ok: false, status: 0, message: (err && err.message) || '网络请求失败' };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function classify(out) {
  if (out.aborted) return { ok: false, kind: 'aborted', message: '已暂停' };
  if (out.timeout) return { ok: false, kind: 'timeout', message: '接口请求超时' };
  const status = out.status || 0;
  const message = errorText(out);
  if (status === 401 || status === 403) return { ok: false, kind: 'auth', message: 'API Key 无效或没有权限' };
  if (status === 404) return { ok: false, kind: 'model', message: '模型或接口地址不存在' };
  if (status === 413) return { ok: false, kind: 'image', message: '图片过大，接口拒绝处理' };
  if (status === 429) return { ok: false, kind: 'rate', message: '接口限流，请稍后再试' };
  if (status >= 500) return { ok: false, kind: 'server', message: '接口暂时不可用' };
  if (status === 400) {
    if (/image|vision|multimodal|content|不支持|图片/i.test(message)) {
      return {
        ok: false,
        kind: 'unsupported',
        message:
          '当前模型不支持图片输入。DeepSeek 请改用视觉模型 deepseek-flash / deepseek-v4.1-flash；其它接口请选 glm-4v-flash / qwen-vl-plus / gpt-4o-mini 等视觉模型。' +
          (message ? '（' + shortText(message) + '）' : ''),
      };
    }
    return { ok: false, kind: 'image', message: '接口拒绝了请求：' + shortText(message) };
  }
  return { ok: false, kind: 'network', message: shortText(message) || '网络请求失败' };
}

const CAPABILITY_CACHE_LIMIT = 20;
const capabilityCache = new Map();

function rememberCapability(key, opts) {
  capabilityCache.delete(key);
  capabilityCache.set(key, { ...opts });
  while (capabilityCache.size > CAPABILITY_CACHE_LIMIT) {
    capabilityCache.delete(capabilityCache.keys().next().value);
  }
}

async function analyzeImage({ cfg, imageBase64, vocab = [], signal }) {
  if (MOCK) {
    try {
      await sleep(200, signal);
    } catch {
      return { ok: false, kind: 'aborted', message: '已暂停' };
    }
    const tags = (vocab || []).slice(0, 2);
    const suggest = ['测试标签', '旅行', '生活']
      .filter((name) => !tags.includes(name) && !(vocab || []).includes(name))
      .slice(0, 2);
    return { ok: true, tags, suggest, usage: { total_tokens: 30 }, model: 'mock' };
  }

  const norm = normalizeBaseUrl(cfg && cfg.baseUrl);
  if (!norm.ok) return { ok: false, kind: 'config', message: norm.error };
  const model = String((cfg && cfg.model) || '').trim();
  if (!model) return { ok: false, kind: 'config', message: '请填写模型名称' };
  if (!cfg.apiKey) return { ok: false, kind: 'config', message: '请填写 API Key' };

  const prompt = buildPrompt(vocab);
  const cacheKey = norm.baseUrl + '|' + model;
  const learned = capabilityCache.get(cacheKey);
  const opts = learned ? { ...learned } : { detail: true, temperature: true, maxField: 'max_tokens' };
  const call = () => {
    const body = {
      model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: opts.detail
                ? { url: 'data:image/jpeg;base64,' + imageBase64, detail: 'low' }
                : { url: 'data:image/jpeg;base64,' + imageBase64 },
            },
          ],
        },
      ],
    };
    body[opts.maxField] = 1024;
    if (opts.temperature) body.temperature = 0;
    return requestChat({ baseUrl: norm.baseUrl, apiKey: cfg.apiKey }, body, signal);
  };

  let out = await call();
  for (let i = 0; i < 3 && !out.ok && out.status === 400; i++) {
    const msg = errorText(out);
    if (opts.detail && /detail/i.test(msg)) opts.detail = false;
    else if (opts.temperature && /temperature/i.test(msg)) opts.temperature = false;
    else if (opts.maxField === 'max_tokens' && /max_tokens|max_completion/i.test(msg)) opts.maxField = 'max_completion_tokens';
    else break;
    out = await call();
  }
  if (out.ok) rememberCapability(cacheKey, opts);

  let attempt = 0;
  while (!out.ok && !out.aborted && attempt < 2) {
    const kind = classify(out).kind;
    if (kind !== 'rate' && kind !== 'server' && kind !== 'network' && kind !== 'timeout') break;
    const wait = out.retryAfter ? Math.min(60000, out.retryAfter * 1000) : attempt === 0 ? 2000 : 6000;
    try {
      await sleep(wait, signal);
    } catch {
      return { ok: false, kind: 'aborted', message: '已暂停' };
    }
    out = await call();
    attempt++;
  }

  if (out.aborted) return { ok: false, kind: 'aborted', message: '已暂停' };
  if (!out.ok) return classify(out);

  if (out.data && out.data.error) {
    const msg = errorText(out);
    if (/key|token|auth|permission|unauthorized/i.test(msg)) return { ok: false, kind: 'auth', message: 'API Key 无效或没有权限' };
    if (/model|not found|不存在/i.test(msg)) return { ok: false, kind: 'model', message: '模型或接口地址不存在：' + shortText(msg) };
    return { ok: false, kind: 'unsupported', message: '接口返回错误：' + shortText(msg) };
  }

  const text = contentText(out.data);
  const parsed = extractJson(text);
  if (!parsed) {
    const prose = String(text || '');
    if (
      /无法(查看|看到|识别|处理|分析)|不能(查看|看到|识别|处理|分析)|看不到|不支持.{0,8}(图片|图像|视觉)|没有.{0,8}(视觉|图片|图像)|纯文本|语言模型|unable to (see|view|process|analyze)|cannot (see|view|process|analyze)|can't (see|view|process)|text-only|no vision/i.test(
        prose
      )
    ) {
      return {
        ok: false,
        kind: 'unsupported',
        message:
          '当前模型不支持图片输入。DeepSeek 请改用视觉模型 deepseek-flash / deepseek-v4.1-flash；其它接口请选 glm-4v-flash / qwen-vl-plus / gpt-4o-mini 等视觉模型。',
      };
    }
    return { ok: false, kind: 'badjson', message: '模型没有返回可用的标签结果' };
  }
  const { tags, suggest } = sanitize(parsed, vocab);
  return { ok: true, tags, suggest, usage: (out.data && out.data.usage) || null, model };
}

async function testConnection(cfg) {
  if (MOCK) {
    await sleep(120);
    return { ok: true, latencyMs: 120, message: '模拟连接正常' };
  }
  const norm = normalizeBaseUrl(cfg && cfg.baseUrl);
  if (!norm.ok) return { ok: false, message: norm.error };
  if (!String((cfg && cfg.model) || '').trim()) return { ok: false, message: '请填写模型名称' };
  if (!cfg.apiKey) return { ok: false, message: '请填写 API Key' };

  const started = Date.now();
  const out = await requestChat(
    { baseUrl: norm.baseUrl, apiKey: cfg.apiKey },
    {
      model: String(cfg.model).trim(),
      messages: [{ role: 'user', content: '回复 OK' }],
      max_tokens: 8,
      temperature: 0,
    },
    null
  );
  const latencyMs = Date.now() - started;
  if (!out.ok) {
    const info = classify(out);
    return { ok: false, latencyMs, message: info.message };
  }
  return { ok: true, latencyMs, message: '连接正常' };
}

function cacheFile(cacheDir, hash) {
  return path.join(cacheDir, hash.slice(0, 2), hash + '.json');
}

function readCache(cacheDir, hash) {
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile(cacheDir, hash), 'utf8'));
    if (!data || !Array.isArray(data.tags)) return null;
    return data;
  } catch {
    return null;
  }
}

async function writeCache(cacheDir, hash, payload) {
  try {
    const dest = cacheFile(cacheDir, hash);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(payload));
    await fs.promises.rename(tmp, dest);
  } catch {
    /* 缓存失败不影响结果落库 */
  }
}

module.exports = {
  DEFAULT_BASE,
  isMock: MOCK,
  normalizeBaseUrl,
  isConfigured,
  maskKey,
  buildPrompt,
  analyzeImage,
  testConnection,
  readCache,
  writeCache,
  sleep,
};