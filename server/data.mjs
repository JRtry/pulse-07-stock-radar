import https from 'https';
import http from 'http';
import { TextDecoder } from 'util';
import {
  analyzePrivateAsset,
  analyzePublicAsset,
  buildOverview
} from './analysis.mjs';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const CNBC_KEY = '31a35d40a9a64ab3';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const ASSET_DEFINITIONS = [
  {
    id: 'micron',
    name: '美光科技',
    englishName: 'Micron Technology',
    ticker: 'MU',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: 'AI 内存',
    listed: true,
    quoteCode: 'usMU',
    historyCode: 'usMU.OQ',
    currency: 'USD',
    accent: '#8DE3C5',
    newsQuery: 'Micron Technology stock',
    aliases: ['micron', '\\bmu\\b']
  },
  {
    id: 'sandisk',
    name: '闪迪',
    englishName: 'SanDisk',
    ticker: 'SNDK',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: 'NAND 存储',
    listed: true,
    quoteCode: 'usSNDK',
    historyCode: 'usSNDK.OQ',
    currency: 'USD',
    accent: '#F2B77A',
    newsQuery: 'SanDisk SNDK stock',
    aliases: ['sandisk', 'san disk', '\\bsndk\\b']
  },
  {
    id: 'nvidia',
    name: '英伟达',
    englishName: 'NVIDIA',
    ticker: 'NVDA',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: 'AI 算力',
    listed: true,
    quoteCode: 'usNVDA',
    historyCode: 'usNVDA.OQ',
    currency: 'USD',
    accent: '#78DA82',
    newsQuery: 'NVIDIA stock',
    aliases: ['nvidia', '\\bnvda\\b']
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    englishName: 'Anthropic',
    ticker: 'ANT',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: '前沿模型',
    listed: true,
    quoteCode: 'usANT',
    historyCode: 'usANT.OQ',
    currency: 'USD',
    accent: '#D6A7FF',
    newsQuery: 'Anthropic stock',
    aliases: ['anthropic', 'claude', '\\bant\\b']
  },
  {
    id: 'skhynix',
    name: 'SK 海力士',
    englishName: 'SK hynix',
    ticker: '000660.KS',
    market: 'KOSPI',
    marketLabel: '韩股',
    theme: 'HBM 存储',
    listed: true,
    quoteCode: 'kr000660',
    currency: 'KRW',
    accent: '#7DB8FF',
    newsQuery: 'SK Hynix',
    aliases: ['sk hynix', 'sk hynix', 'hynix', '000660']
  },
  {
    id: 'spacex',
    name: 'SpaceX',
    englishName: 'Space Exploration Technologies',
    ticker: 'SPCX',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: '商业航天',
    listed: true,
    quoteCode: 'usSPCX',
    historyCode: 'usSPCX.OQ',
    currency: 'USD',
    accent: '#FF9F78',
    newsQuery: 'SpaceX stock',
    aliases: ['spacex', 'starlink', 'starship', '\\bspcx\\b']
  },
  {
    id: 'tesla',
    name: '特斯拉',
    englishName: 'Tesla',
    ticker: 'TSLA',
    market: 'NASDAQ',
    marketLabel: '美股',
    theme: '智能电动',
    listed: true,
    quoteCode: 'usTSLA',
    historyCode: 'usTSLA.OQ',
    currency: 'USD',
    accent: '#FF7B7E',
    newsQuery: 'Tesla stock',
    aliases: ['tesla', '\\btsla\\b']
  }
];

const POSITIVE_RULES = [
  { pattern: /\b(beat|beats|exceeded|tops? estimates?)\b/i, weight: 1.3, label: '业绩超预期' },
  { pattern: /\b(raise[sd]?|boosts?|hikes?) (its )?(guidance|forecast|outlook)\b/i, weight: 1.35, label: '上调指引' },
  { pattern: /\b(surge[sd]?|soar(s|ed)?|jump(s|ed)?|rall(y|ies|ied)|gain(s|ed)?|advance[sd]?)\b/i, weight: 0.85, label: '股价走强' },
  { pattern: /\b(upgrade[sd]?|outperform|buy rating|price target raised)\b/i, weight: 1.15, label: '机构上调评级' },
  { pattern: /\b(record (revenue|sales|profit|high|order)|all-time high)\b/i, weight: 1.15, label: '创纪录表现' },
  { pattern: /\b(strong|robust|surging|accelerat\w*) (demand|growth|orders?|sales|revenue|profit)\b/i, weight: 1.15, label: '需求/增长强劲' },
  { pattern: /\b(partnership|partner(s|ed)?|collaborat\w*|contract|deal|order|supply agreement)\b/i, weight: 0.75, label: '合作/订单进展' },
  { pattern: /\b(approval|approved|clearance|breakthrough|wins?|winning|expand(s|ed|ion)?|launch(es|ed)?)\b/i, weight: 0.8, label: '业务扩张或突破' },
  { pattern: /\b(profit|profitable|margin expansion|free cash flow)\b/i, weight: 0.7, label: '盈利改善' },
  { pattern: /\b(buyback|dividend|invest(s|ment|ing)?|funding|valuation rises)\b/i, weight: 0.55, label: '资本面积极' },
  { pattern: /\b(optimis\w*|confidence|upside|bullish|opportunit\w*)\b/i, weight: 0.55, label: '市场情绪积极' }
];

const NEGATIVE_RULES = [
  { pattern: /\b(miss(es|ed)?|falls? short|below estimates?|weak (results|sales|guidance))\b/i, weight: 1.25, label: '业绩不及预期' },
  { pattern: /\b(cut(s)?|lower(s|ed)?|slash(es|ed)?) (its )?(guidance|forecast|outlook|target)\b/i, weight: 1.35, label: '下调指引或目标价' },
  { pattern: /\b(plunge[sd]?|tumble[sd]?|slide[sd]?|slump(s|ed)?|selloff|sell-off|drop(s|ped)?|fall(s|ing)?|decline[sd]?|sink(s|ing)?)\b/i, weight: 0.85, label: '股价承压' },
  { pattern: /\b(downgrade[sd]?|underperform|sell rating|price target cut)\b/i, weight: 1.15, label: '机构下调评级' },
  { pattern: /\b(lawsuit|sues?|sued|probe|investigat\w*|antitrust|charges?|charged|fine[sd]?|penalt\w*)\b/i, weight: 1.05, label: '监管或法律风险' },
  { pattern: /\b(ban(s|ned)?|restrict\w*|export control|blacklist|blocked|injunction)\b/i, weight: 1.05, label: '限制/禁令风险' },
  { pattern: /\b(concern(s|ed)?|warning|risk(s)?|uncertain\w*|pressure[sd]?|headwind[s]?)\b/i, weight: 0.65, label: '不确定性升温' },
  { pattern: /\b(delay(s|ed)?|postpone[sd]?|halt(s|ed)?|slowdown|shortage|weak demand)\b/i, weight: 1.0, label: '延迟或需求走弱' },
  { pattern: /\b(loss(es)?|layoff[s]?|recall[s]?|shutdown|bankrupt\w*)\b/i, weight: 1.1, label: '经营或盈利压力' },
  { pattern: /\b(bearish|downside|pessimis\w*|sell\w* off|bubble|overvalued|disappoint\w*)\b/i, weight: 0.7, label: '市场情绪转弱' }
];

const memoryCache = new Map();

const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry(task, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await sleep(450 * (attempt + 1));
    }
  }
  throw lastError;
}

function requestBuffer(url, options = {}, redirects = 0) {
  const {
    timeout = 12000,
    rejectUnauthorized = true,
    headers = {}
  } = options;
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const request = client.get(
      url,
      {
        rejectUnauthorized,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: '*/*',
          'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
          ...headers
        }
      },
      (response) => {
        if (
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location &&
          redirects < 4
        ) {
          response.resume();
          const nextUrl = new URL(response.headers.location, url).toString();
          requestBuffer(nextUrl, options, redirects + 1).then(resolve, reject);
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          reject(new Error(`HTTP ${response.statusCode} for ${url}`));
          return;
        }
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
      }
    );
    request.setTimeout(timeout, () => request.destroy(new Error(`Timeout for ${url}`)));
    request.on('error', reject);
  });
}

async function requestText(url, options = {}) {
  const buffer = await requestBuffer(url, options);
  return buffer.toString('utf8');
}

async function requestJson(url, options = {}) {
  const text = await requestText(url, options);
  return JSON.parse(text);
}

async function requestWithTlsFallback(url, options = {}) {
  try {
    return await requestText(url, options);
  } catch (error) {
    const tlsFailure =
      /CERT|issuer|self.signed|UNABLE_TO_VERIFY|unable to get local issuer/i.test(
        `${error.code || ''} ${error.message || ''}`
      );
    if (!tlsFailure) throw error;
    return requestText(url, { ...options, rejectUnauthorized: false });
  }
}

async function cached(key, ttl, loader) {
  const existing = memoryCache.get(key);
  const now = Date.now();
  if (existing && now - existing.savedAt < ttl) return existing.value;
  try {
    const value = await loader();
    memoryCache.set(key, { savedAt: now, value });
    return value;
  } catch (error) {
    if (existing) {
      memoryCache.set(key, { savedAt: existing.savedAt, value: existing.value, stale: true });
      return existing.value;
    }
    throw error;
  }
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

async function fetchTencentQuotes(definitions) {
  if (!definitions.length) return {};
  const codes = definitions.map((asset) => asset.quoteCode);
  const buffer = await withRetry(() =>
    requestBuffer(`https://qt.gtimg.cn/q=${codes.join(',')}`, {
      headers: { Referer: 'https://gu.qq.com/' }
    })
  );
  const text = new TextDecoder('gbk').decode(buffer);
  const quotes = {};
  const matcher = /v_([a-zA-Z0-9]+)="([^"]*)";/g;
  let match;
  while ((match = matcher.exec(text))) {
    const code = match[1];
    const values = match[2].split('~');
    if (!values[3]) continue;
    const asset = definitions.find((item) => item.quoteCode === code);
    if (!asset) continue;
    quotes[asset.id] = {
      price: toNumber(values[3]),
      previousClose: toNumber(values[4]),
      open: toNumber(values[5]),
      timestamp: values[30] || null,
      change: toNumber(values[31]),
      changePct: toNumber(values[32]),
      dayHigh: toNumber(values[33]),
      dayLow: toNumber(values[34]),
      currency: values[35] || asset.currency,
      volume: toNumber(values[36]),
      source:
        asset.market === 'KOSPI'
          ? '韩国交易所 / 腾讯证券公开行情'
          : '腾讯证券公开行情',
      session: 'regular'
    };
  }
  return quotes;
}

async function fetchQuotes(definitions) {
  const usAssets = definitions.filter((asset) => asset.market === 'NASDAQ');
  const krAssets = definitions.filter((asset) => asset.market === 'KOSPI');
  const [usQuotes, krQuotes] = await Promise.all([
    fetchTencentQuotes(usAssets).catch((error) => {
      console.warn('[quotes:us]', error.message);
      return {};
    }),
    fetchTencentQuotes(krAssets).catch((error) => {
      console.warn('[quotes:kr]', error.message);
      return {};
    })
  ]);
  return { ...usQuotes, ...krQuotes };
}

async function fetchTencentHistory(asset) {
  const end = new Date();
  const start = new Date(end.getTime() - 760 * DAY);
  const url =
    `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${asset.historyCode},` +
    `day,${isoDate(start)},${isoDate(end)},700,qfq`;
  const payload = await withRetry(() =>
    requestJson(url, { headers: { Referer: 'https://gu.qq.com/' }, timeout: 15000 })
  );
  const dataKey = Object.keys(payload.data || {}).find((key) => key !== 'market');
  const rows = payload.data?.[dataKey]?.day || [];
  return rows
    .filter((row) => Array.isArray(row) && row.length >= 6)
    .map((row) => ({
      date: row[0],
      open: toNumber(row[1]),
      close: toNumber(row[2]),
      high: toNumber(row[3]),
      low: toNumber(row[4]),
      volume: toNumber(row[5])
    }))
    .filter(
      (bar) =>
        bar.date &&
        bar.open > 0 &&
        bar.high > 0 &&
        bar.low > 0 &&
        bar.close > 0
    );
}

async function fetchNaverHistory(asset) {
  const end = new Date();
  const start = new Date(end.getTime() - 760 * DAY);
  const format = (date) => date.toISOString().slice(0, 10).replace(/-/g, '');
  const url =
    `https://api.finance.naver.com/siseJson.naver?symbol=${asset.ticker.split('.')[0]}` +
    `&requestType=1&startTime=${format(start)}&endTime=${format(end)}&timeframe=day`;
  const text = await withRetry(() => requestText(url, { timeout: 15000 }));
  const rows = [];
  const matcher =
    /\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)/g;
  let match;
  while ((match = matcher.exec(text))) {
    rows.push({
      date: `${match[1].slice(0, 4)}-${match[1].slice(4, 6)}-${match[1].slice(6, 8)}`,
      open: toNumber(match[2]),
      high: toNumber(match[3]),
      low: toNumber(match[4]),
      close: toNumber(match[5]),
      volume: toNumber(match[6])
    });
  }
  return rows;
}

async function fetchHistory(asset) {
  if (asset.market === 'KOSPI') return fetchNaverHistory(asset);
  return fetchTencentHistory(asset);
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

function stripHtml(text = '') {
  return decodeEntities(
    text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesAlias(text, aliases) {
  const lowered = text.toLowerCase();
  return aliases.some((alias) => new RegExp(alias, 'i').test(lowered));
}

function analyzeSentiment(title, summary) {
  const text = `${title || ''} ${summary || ''}`;
  const hits = [];
  let raw = 0;
  for (const rule of POSITIVE_RULES) {
    if (rule.pattern.test(text)) {
      raw += rule.weight;
      hits.push({ label: rule.label, direction: 'bullish', weight: rule.weight });
    }
  }
  for (const rule of NEGATIVE_RULES) {
    if (rule.pattern.test(text)) {
      raw -= rule.weight;
      hits.push({ label: rule.label, direction: 'bearish', weight: rule.weight });
    }
  }
  const score = Math.tanh(raw / 2.2);
  const sentiment = score >= 0.18 ? 'bullish' : score <= -0.18 ? 'bearish' : 'neutral';
  const sortedHits = hits
    .sort((a, b) => b.weight - a.weight)
    .filter(
      (hit, index, list) =>
        list.findIndex((candidate) => candidate.label === hit.label) === index
    );
  const labels = sortedHits
    .filter((hit) => (sentiment === 'bullish' ? hit.direction === 'bullish' : sentiment === 'bearish' ? hit.direction === 'bearish' : true))
    .slice(0, 3)
    .map((hit) => hit.label);
  return {
    score,
    sentiment,
    hits: sortedHits.map((hit) => hit.label),
    reason: labels.length ? labels.join('、') : '未出现明确方向性关键词'
  };
}

async function fetchCnbcItems(query, maximum = 16) {
  const url =
    `https://api.queryly.com/cnbc/json.aspx?queryly_key=${CNBC_KEY}` +
    `&query=${encodeURIComponent(query)}&endindex=0&batchsize=${maximum}` +
    `&callback=&showfaceted=false&timezoneoffset=0&sort=date`;
  const text = await withRetry(() =>
    requestWithTlsFallback(url, { timeout: 16000 })
  );
  const payload = JSON.parse(text);
  return Array.isArray(payload.results) ? payload.results : [];
}

async function fetchCnbcForAsset(asset) {
  const results = await fetchCnbcItems(asset.newsQuery, 18);
  return results
    .map((item, index) => {
      const title = stripHtml(item['cn:title'] || item.title || '');
      const summary = stripHtml(item.summary || item.description || '');
      const publishedAt =
        item.datePublished || item['cn:lastPubDate'] || item.dateModified || null;
      const url = item.url || item['cn:liveURL'] || '';
      if (!title || !url || !publishedAt) return null;
      const direct = matchesAlias(`${title} ${summary}`, asset.aliases);
      if (!direct && index >= 7) return null;
      return {
        id: `cnbc-${item._id || item['@id'] || index}-${asset.id}`,
        source: 'CNBC',
        sourceType: 'cnbc',
        title,
        summary,
        url,
        image: item['cn:promoImage'] || null,
        section: item.section || 'Markets',
        publishedAt,
        primaryAssetId: asset.id,
        queryAssetId: asset.id,
        directQueryMatch: direct,
        queryRank: index
      };
    })
    .filter(Boolean);
}

async function fetchMarketWatchItems() {
  const feeds = [
    'https://feeds.content.dowjones.io/public/rss/mw_topstories',
    'https://feeds.content.dowjones.io/public/rss/mw_marketpulse'
  ];
  const outputs = await Promise.all(
    feeds.map(async (url, feedIndex) => {
      try {
        const xml = await withRetry(() => requestText(url, { timeout: 14000 }));
        const rawItems = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
        return rawItems.map((rawItem, index) => {
          const readTag = (tag) => {
            const match = rawItem.match(
              new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i')
            );
            if (!match) return '';
            return decodeEntities(
              match[1]
                .replace(/^\s*<!\[CDATA\[/, '')
                .replace(/\]\]>\s*$/, '')
                .trim()
            );
          };
          const title = stripHtml(readTag('title'));
          const summary = stripHtml(readTag('description'));
          const publishedAt = new Date(readTag('pubDate')).toISOString();
          return {
            id: `mw-${feedIndex}-${index}`,
            source: 'MarketWatch',
            sourceType: 'marketwatch',
            title,
            summary,
            url: readTag('link'),
            image: null,
            section: feedIndex === 0 ? 'Top Stories' : 'Market Pulse',
            publishedAt,
            primaryAssetId: null,
            queryAssetId: null,
            directQueryMatch: true,
            queryRank: index
          };
        });
      } catch (error) {
        console.warn('[marketwatch]', error.message);
        return [];
      }
    })
  );
  return outputs.flat().filter((item) => item.title && item.url);
}

function prepareArticles(rawArticles) {
  const byKey = new Map();
  for (const raw of rawArticles) {
    const canonicalUrl = raw.url.split('?')[0].replace(/\/$/, '');
    const key = canonicalUrl || raw.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const existing = byKey.get(key);
    const matchIds = ASSET_DEFINITIONS.filter((asset) =>
      matchesAlias(`${raw.title} ${raw.summary}`, asset.aliases)
    ).map((asset) => asset.id);
    if (matchIds.length) {
      if (existing) {
        existing.assetIds = Array.from(new Set([...existing.assetIds, ...matchIds]));
        if (existing.directQueryMatch === false && raw.directQueryMatch) {
          existing.directQueryMatch = true;
          existing.primaryAssetId = raw.queryAssetId;
        }
      } else {
        byKey.set(key, {
          ...raw,
          assetIds: matchIds,
          primaryAssetId: raw.primaryAssetId || matchIds[0] || null
        });
      }
    } else if (raw.queryAssetId && raw.queryRank < 5) {
      const queryAsset = ASSET_DEFINITIONS.find((asset) => asset.id === raw.queryAssetId);
      if (queryAsset && !queryAsset.listed) {
        if (!existing) {
          byKey.set(key, {
            ...raw,
            assetIds: [queryAsset.id],
            primaryAssetId: queryAsset.id
          });
        }
      }
    }
  }

  return Array.from(byKey.values())
    .filter((article) => article.assetIds.length > 0)
    .map((article) => {
      const sentiment = analyzeSentiment(article.title, article.summary);
      return {
        ...article,
        digest:
          /biggest (analyst calls|moves)|stocks making|market (wrap|update)|live updates|analyst calls:/i.test(
            article.title
          ),
        sentiment: sentiment.sentiment,
        sentimentScore: Math.round(sentiment.score * 100) / 100,
        sentimentReason: sentiment.reason,
        sentimentHits: sentiment.hits
      };
    })
    .filter((article) => !Number.isNaN(new Date(article.publishedAt).getTime()))
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

function marketSession(now = new Date()) {
  const newYorkParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);
  const get = (type) => newYorkParts.find((part) => part.type === type)?.value || '';
  const weekday = get('weekday');
  const minutes = toNumber(get('hour')) * 60 + toNumber(get('minute'));
  const weekend = weekday === 'Sat' || weekday === 'Sun';
  let label = '休市';
  let state = 'closed';
  if (!weekend && minutes >= 570 && minutes < 960) {
    label = '常规交易中';
    state = 'open';
  } else if (!weekend && minutes >= 240 && minutes < 570) {
    label = '盘前';
    state = 'pre';
  } else if (!weekend && minutes >= 960 && minutes < 1200) {
    label = '盘后';
    state = 'after';
  }

  const seoulParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);
  const seoulGet = (type) => seoulParts.find((part) => part.type === type)?.value || '';
  const seoulWeekend = seoulGet('weekday') === 'Sat' || seoulGet('weekday') === 'Sun';
  const seoulMinutes = toNumber(seoulGet('hour')) * 60 + toNumber(seoulGet('minute'));
  const krOpen = !seoulWeekend && seoulMinutes >= 540 && seoulMinutes < 930;
  return {
    us: { state, label, timezone: 'America/New_York' },
    kr: {
      state: krOpen ? 'open' : 'closed',
      label: krOpen ? '交易中' : '休市',
      timezone: 'Asia/Seoul'
    }
  };
}

async function settle(promise, fallback, label) {
  try {
    return await promise;
  } catch (error) {
    console.warn(`[${label}]`, error.message);
    return fallback;
  }
}

export async function buildDashboard() {
  const listedAssets = ASSET_DEFINITIONS.filter((asset) => asset.listed);
  const [quotes, historyEntries, newsPerAsset, marketWatchRaw] = await Promise.all([
    cached('quotes', 35 * 1000, () => fetchQuotes(listedAssets)),
    Promise.all(
      listedAssets.map(async (asset) => {
        const history = await cached(
          `history:${asset.id}`,
          10 * 60 * 1000,
          () => fetchHistory(asset)
        ).catch((error) => {
          console.warn(`[history:${asset.id}]`, error.message);
          return [];
        });
        return [asset.id, history];
      })
    ),
    Promise.all(
      ASSET_DEFINITIONS.map(
        async (asset) =>
          await cached(`news:${asset.id}`, 75 * 1000, () => fetchCnbcForAsset(asset)).catch(
            (error) => {
              console.warn(`[news:${asset.id}]`, error.message);
              return [];
            }
          )
      )
    ),
    cached('marketwatch', 2 * 60 * 1000, fetchMarketWatchItems).catch(() => [])
  ]);
  const historyByAsset = Object.fromEntries(historyEntries);
  const rawArticles = [...newsPerAsset.flat(), ...marketWatchRaw];
  const articles = prepareArticles(rawArticles);
  const assets = ASSET_DEFINITIONS.map((asset) => {
    const assetArticles = articles.filter((article) => article.assetIds.includes(asset.id));
    if (asset.listed) {
      return analyzePublicAsset(
        asset,
        quotes[asset.id] || null,
        historyByAsset[asset.id] || [],
        assetArticles
      );
    }
    return analyzePrivateAsset(asset, assetArticles);
  });
  const enrichedAssets = assets.map((asset, index) => ({
    ...asset,
    news: articles
      .filter((article) => article.assetIds.includes(asset.id))
      .slice(0, 12)
      .map((article) => ({ ...article, queryRank: undefined, queryAssetId: undefined })),
    status: asset.listed
      ? asset.market === 'KOSPI'
        ? marketSession().kr
        : marketSession().us
      : { state: 'private', label: '未上市', timezone: null },
    sortOrder: index
  }));

  const historyCount = historyEntries.filter(([, rows]) => rows.length > 80).length;
  if (historyCount < 2 && enrichedAssets.filter((asset) => asset.listed && asset.available).length < 2) {
    throw new Error('行情与历史数据均不可用');
  }

  const overview = buildOverview(enrichedAssets, articles);
  const latestNewsTime = articles.reduce(
    (latest, article) =>
      new Date(article.publishedAt).getTime() > latest
        ? new Date(article.publishedAt).getTime()
        : latest,
    0
  );
  const latestQuoteTime = enrichedAssets.reduce((latest, asset) => {
    const time = asset.quote?.timestamp ? new Date(asset.quote.timestamp).getTime() : 0;
    return time > latest ? time : latest;
  }, 0);

  return {
    assets: enrichedAssets,
    articles: articles.map((article) => ({
      ...article,
      queryRank: undefined,
      queryAssetId: undefined
    })),
    overview,
    marketStatus: marketSession(),
    meta: {
      refreshedAt: new Date().toISOString(),
      latestQuoteAt: latestQuoteTime ? new Date(latestQuoteTime).toISOString() : null,
      latestNewsAt: latestNewsTime ? new Date(latestNewsTime).toISOString() : null,
      refreshSeconds: 30,
      degraded: false,
      dataSources: [
        '腾讯证券公开行情（美股 / 韩股）',
        'Naver Finance 韩国日线',
        'CNBC Search 资讯聚合',
        'MarketWatch RSS'
      ],
      methodology:
        '方向信号 = 技术趋势（均线、动量、RSI、MACD）与近14天资讯情绪加权；支撑位由近260个交易日摆动低点、20/50/120日均线、阶段低点与ATR聚类得出。'
    }
  };
}

export async function collectNewsSnapshot() {
  const [newsPerAsset, marketWatchRaw] = await Promise.all([
    Promise.all(
      ASSET_DEFINITIONS.map((asset) =>
        fetchCnbcForAsset(asset).catch((error) => {
          console.warn(`[collect:news:${asset.id}]`, error.message);
          return [];
        })
      )
    ),
    fetchMarketWatchItems().catch((error) => {
      console.warn('[collect:marketwatch]', error.message);
      return [];
    })
  ]);
  return prepareArticles([...newsPerAsset.flat(), ...marketWatchRaw]);
}

export function seedDashboard(value) {
  if (!value) return;
  memoryCache.set('dashboard', {
    savedAt: Date.parse(value.meta?.snapshotAt || value.meta?.refreshedAt || '') || 0,
    value,
    seed: true
  });
}

export async function getDashboard(options = {}) {
  const key = 'dashboard';
  const existing = memoryCache.get(key);
  const refresh = () => {
    if (existing?.pending) return existing.pending;
    const pending = buildDashboard()
      .then((value) => {
        memoryCache.set(key, { savedAt: Date.now(), value });
        return value;
      })
      .catch((error) => {
        if (existing?.value) {
          memoryCache.set(key, { ...existing, pending: null });
          throw error;
        }
        memoryCache.delete(key);
        throw error;
      });
    if (existing?.value) memoryCache.set(key, { ...existing, pending });
    return pending;
  };

  if (existing?.value) {
    if (options.force) return refresh();
    const age = Date.now() - existing.savedAt;
    if (age >= 25 * 1000 && !existing.pending) {
      refresh().catch((error) => console.warn('[dashboard:background]', error.message));
    }
    return existing.value;
  }
  return refresh();
}
