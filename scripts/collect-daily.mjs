import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { fileURLToPath } from 'url';
import { collectNewsSnapshot } from '../server/data.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const intelDir = path.join(root, 'docs', 'intel');
const indexPath = path.join(intelDir, 'index.json');
const latestPath = path.join(intelDir, 'latest.json');
const MYMEMORY_BUDGET = Number(process.env.TRANSLATION_CHAR_BUDGET || 15000);
const MAX_LATEST_ARTICLES = 500;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36';

fs.mkdirSync(intelDir, { recursive: true });

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requestText(url, options = {}, redirects = 0) {
  const { timeout = 16000, headers = {}, method = 'GET', body = null } = options;
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimeout);
      callback(value);
    };
    const hardTimeout = setTimeout(() => {
      request.destroy(new Error('请求超时'));
      finish(reject, new Error('请求超时'));
    }, timeout);
    const request = client.request(
      url,
      {
        method,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: '*/*',
          ...headers
        }
      },
      (response) => {
        if (
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location &&
          redirects < 3
        ) {
          response.resume();
          requestText(
            new URL(response.headers.location, url).toString(),
            options,
            redirects + 1
          ).then((value) => finish(resolve, value), (error) => finish(reject, error));
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          finish(reject, new Error(`HTTP ${response.statusCode}`));
          return;
        }
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          finish(resolve, Buffer.concat(chunks).toString('utf8'))
        );
        response.on('error', (error) => finish(reject, error));
      }
    );
    request.on('error', (error) => finish(reject, error));
    if (body) request.write(body);
    request.end();
  });
}

function decodeEntities(text = '') {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function canonicalKey(article) {
  return (
    (article.url || '').split('?')[0].replace(/\/$/, '') ||
    (article.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  );
}

function chinaDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function readJson(filename, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    return fallback;
  }
}

function writeJson(filename, payload) {
  fs.writeFileSync(filename, `${JSON.stringify(payload, null, 2)}\n`);
}

async function translateGoogle(text) {
  const url =
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' +
    encodeURIComponent(text);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await requestText(url, { timeout: 4500 });
      const parsed = JSON.parse(raw);
      const translated = parsed?.[0]?.map((segment) => segment?.[0] || '').join('').trim();
      if (translated) return translated;
      throw new Error('翻译结果为空');
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(350);
    }
  }
  throw lastError;
}

async function translateMyMemory(text) {
  const url =
    'https://api.mymemory.translated.net/get?q=' +
    encodeURIComponent(text) +
    '&langpair=en%7Czh-CN';
  const raw = await requestText(url, { timeout: 9000 });
  const parsed = JSON.parse(raw);
  if (parsed.responseStatus !== 200) {
    throw new Error(parsed.responseDetails || `MyMemory ${parsed.responseStatus}`);
  }
  const translated = decodeEntities(parsed.responseData?.translatedText || '').trim();
  if (!translated || /^MYMEMORY WARNING:/i.test(translated)) {
    const error = new Error(translated || 'MyMemory 翻译结果为空');
    error.quota = /quota/i.test(translated);
    throw error;
  }
  return {
    translated,
    quotaFinished: Boolean(parsed.quotaFinished)
  };
}

function cleanText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function applyTranslation(article, titleZh, summaryZh, provider) {
  const title = cleanText(titleZh);
  const summary = cleanText(summaryZh);
  if (title) article.titleZh = title;
  if (summary) article.summaryZh = summary;
  article.translationProvider = provider;
  article.translatedAt = new Date().toISOString();
  article.translationStatus =
    article.titleZh && (!article.summary || article.summaryZh) ? 'complete' : 'partial';
}

async function translateGoogleBatch(articles) {
  let completed = 0;
  for (const article of articles) {
    if (article.titleZh && (!article.summary || article.summaryZh)) {
      article.translationStatus = 'complete';
      continue;
    }
    const title = cleanText(article.title);
    const summary = cleanText(article.summary).slice(0, 720);
    const combined = summary ? `${title}\n\n${summary}` : title;
    try {
      const translated = await translateGoogle(combined);
      const parts = translated.split(/\n+/).map(cleanText).filter(Boolean);
      const titleZh = parts[0] || article.titleZh || '';
      const summaryZh = parts.length > 1 ? parts.slice(1).join(' ') : article.summaryZh || '';
      applyTranslation(article, titleZh, summaryZh, 'Google Translate');
      completed += 1;
    } catch (error) {
      if (completed === 0) throw error;
      article.translationStatus = article.titleZh ? 'partial' : 'pending';
    }
  }
  return completed;
}

async function translateMyMemoryBatch(articles, budget) {
  let remaining = budget;
  let completed = 0;
  let quotaFinished = false;
  let consecutiveFailures = 0;

  for (const article of articles) {
    if (quotaFinished || remaining <= 0) break;
    if (article.titleZh || !cleanText(article.title)) continue;
    const text = cleanText(article.title).slice(0, 240);
    if (text.length > remaining) break;
    try {
      remaining -= text.length;
      const result = await translateMyMemory(text);
      applyTranslation(article, result.translated, article.summaryZh || '', 'MyMemory');
      completed += 1;
      consecutiveFailures = 0;
      quotaFinished = result.quotaFinished;
    } catch (error) {
      if (error.quota) quotaFinished = true;
      else {
        consecutiveFailures += 1;
        console.warn('[translate:title]', error.message);
        if (consecutiveFailures >= 2) break;
      }
    }
  }
  consecutiveFailures = 0;

  for (const article of articles) {
    if (quotaFinished || remaining <= 0) break;
    if (article.summaryZh || !cleanText(article.summary)) continue;
    const text = cleanText(article.summary).slice(0, 260);
    if (text.length > remaining) break;
    try {
      remaining -= text.length;
      const result = await translateMyMemory(text);
      applyTranslation(article, article.titleZh || '', result.translated, 'MyMemory');
      completed += 1;
      consecutiveFailures = 0;
      quotaFinished = result.quotaFinished;
    } catch (error) {
      if (error.quota) quotaFinished = true;
      else {
        consecutiveFailures += 1;
        console.warn('[translate:summary]', error.message);
        if (consecutiveFailures >= 2) break;
      }
    }
  }

  return {
    completed,
    usedCharacters: budget - remaining,
    quotaFinished
  };
}

async function translateArticles(articles) {
  const fresh = [...articles].sort(
    (a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0)
  );
  let googleAvailable = false;
  try {
    const probe = await translateGoogle('Market intelligence update');
    googleAvailable = /市场|情报|更新/.test(probe) || probe.length > 0;
    console.log('[translate] Google channel available');
  } catch (error) {
    console.warn('[translate] Google unavailable, using MyMemory quota fallback');
  }

  if (googleAvailable) {
    const translated = await translateGoogleBatch(fresh).catch((error) => {
      console.warn('[translate:google]', error.message);
      return 0;
    });
    if (translated > 0) {
      return {
        provider: 'Google Translate',
        completed: translated,
        usedCharacters: null,
        quotaFinished: false
      };
    }
  }

  const result = await translateMyMemoryBatch(fresh, MYMEMORY_BUDGET);
  return {
    provider: 'MyMemory',
    ...result
  };
}

function articleStats(articles) {
  return {
    articleCount: articles.length,
    translatedTitles: articles.filter((article) => Boolean(article.titleZh)).length,
    translatedSummaries: articles.filter(
      (article) => !article.summary || Boolean(article.summaryZh)
    ).length,
    pendingTranslations: articles.filter(
      (article) => !article.titleZh || (article.summary && !article.summaryZh)
    ).length
  };
}

async function main() {
  const startedAt = new Date();
  const date = chinaDate(startedAt);
  const dailyPath = path.join(intelDir, `${date}.json`);
  const previousDaily = readJson(dailyPath, {
    date,
    collectedAt: startedAt.toISOString(),
    articles: []
  });
  const index = readJson(indexPath, {
    timezone: 'Asia/Shanghai',
    schedule: '15 0 * * *',
    scheduleLabel: '每天 08:15（北京时间）',
    days: []
  });

  const freshArticles =
    process.env.SKIP_COLLECT === '1' ? [] : await collectNewsSnapshot();
  if (!freshArticles.length && !(previousDaily.articles || []).length) {
    throw new Error('未采集到任何资讯');
  }

  const merged = new Map();
  for (const article of previousDaily.articles || []) {
    merged.set(canonicalKey(article), article);
  }
  for (const article of freshArticles) {
    const key = canonicalKey(article);
    const previous = merged.get(key) || {};
    merged.set(key, {
      ...previous,
      ...article,
      titleZh: previous.titleZh || article.titleZh || '',
      summaryZh: previous.summaryZh || article.summaryZh || '',
      translationProvider:
        previous.translationProvider || article.translationProvider || null,
      translatedAt: previous.translatedAt || article.translatedAt || null
    });
  }
  const todayArticles = Array.from(merged.values()).sort(
    (a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)
  );

  const translation = await translateArticles(todayArticles);
  const dailyPayload = {
    date,
    collectedAt: previousDaily.collectedAt || startedAt.toISOString(),
    updatedAt: new Date().toISOString(),
    translation,
    stats: articleStats(todayArticles),
    articles: todayArticles
  };
  writeJson(dailyPath, dailyPayload);

  const existingDay = (index.days || []).find((day) => day.date === date);
  const dayEntry = {
    date,
    file: `${date}.json`,
    updatedAt: dailyPayload.updatedAt,
    collectedAt: dailyPayload.collectedAt,
    ...dailyPayload.stats
  };
  const days = [
    ...(index.days || []).filter((day) => day.date !== date),
    existingDay ? { ...existingDay, ...dayEntry } : dayEntry
  ].sort((a, b) => b.date.localeCompare(a.date));

  const allArticles = new Map();
  for (const day of days) {
    const payload =
      day.date === date ? dailyPayload : readJson(path.join(intelDir, day.file), null);
    if (!payload) continue;
    for (const article of payload.articles || []) {
      const key = canonicalKey(article);
      const existing = allArticles.get(key);
      if (!existing) {
        allArticles.set(key, article);
      } else {
        allArticles.set(key, {
          ...existing,
          ...article,
          titleZh: existing.titleZh || article.titleZh || '',
          summaryZh: existing.summaryZh || article.summaryZh || '',
          translationProvider:
            existing.translationProvider || article.translationProvider || null,
          translatedAt: existing.translatedAt || article.translatedAt || null
        });
      }
    }
  }
  const latestArticles = Array.from(allArticles.values())
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, MAX_LATEST_ARTICLES);
  const latestPayload = {
    updatedAt: new Date().toISOString(),
    latestDate: date,
    scheduleLabel: index.scheduleLabel,
    stats: articleStats(latestArticles),
    articles: latestArticles
  };
  writeJson(latestPath, latestPayload);

  const nextIndex = {
    updatedAt: new Date().toISOString(),
    latestDate: date,
    timezone: index.timezone || 'Asia/Shanghai',
    schedule: index.schedule || '15 0 * * *',
    scheduleLabel: index.scheduleLabel || '每天 08:15（北京时间）',
    totalDays: days.length,
    totalArchivedArticles: latestArticles.length,
    latestStats: latestPayload.stats,
    days
  };
  writeJson(indexPath, nextIndex);

  console.log(
    JSON.stringify({
      date,
      collected: freshArticles.length,
      todayTotal: todayArticles.length,
      latestTotal: latestArticles.length,
      translation,
      stats: dailyPayload.stats
    })
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
