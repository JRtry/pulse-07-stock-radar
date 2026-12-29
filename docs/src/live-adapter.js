const clamp = (value, min = -1, max = 1) => Math.max(min, Math.min(max, value));
const num = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const roundPrice = (value, currency) =>
  currency === 'KRW' ? Math.round(value) : Math.round(value * 100) / 100;

function smaAt(bars, period, offset = 0) {
  const end = bars.length - offset;
  const start = end - period;
  if (start < 0 || end <= 0) return null;
  const slice = bars.slice(start, end);
  return slice.reduce((sum, bar) => sum + bar.close, 0) / slice.length;
}

function emaSeries(values, period) {
  if (!values.length) return [];
  const multiplier = 2 / (period + 1);
  const output = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    output.push(values[i] * multiplier + output[i - 1] * (1 - multiplier));
  }
  return output;
}

function rsiAt(bars, period = 14) {
  if (bars.length <= period) return 50;
  const slice = bars.slice(-(period + 1));
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < slice.length; i += 1) {
    const delta = slice[i].close - slice[i - 1].close;
    if (delta >= 0) gains += delta;
    else losses += Math.abs(delta);
  }
  if (losses === 0) return 72;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atrAt(bars, period = 14) {
  if (bars.length <= 1) return bars[bars.length - 1]?.close * 0.02 || 0;
  const slice = bars.slice(-(period + 1));
  let total = 0;
  let count = 0;
  for (let i = 1; i < slice.length; i += 1) {
    const previous = slice[i - 1].close;
    const range = Math.max(
      slice[i].high - slice[i].low,
      Math.abs(slice[i].high - previous),
      Math.abs(slice[i].low - previous)
    );
    total += range;
    count += 1;
  }
  return count ? total / count : 0;
}

function percentChangeFrom(bars, days) {
  const current = bars[bars.length - 1]?.close || 0;
  const previous = bars[Math.max(0, bars.length - 1 - days)]?.close || current;
  return previous ? ((current - previous) / previous) * 100 : 0;
}

function buildTechnical(bars) {
  const closes = bars.map((bar) => bar.close);
  const last = bars[bars.length - 1]?.close || 0;
  const ma20 = smaAt(bars, 20);
  const ma50 = smaAt(bars, 50);
  const ma120 = smaAt(bars, 120);
  const rsi14 = rsiAt(bars, 14);
  const atr14 = atrAt(bars, 14);
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const macd = ema12.map((value, index) => value - ema26[index]);
  const signalLine = emaSeries(macd, 9);
  const macdHist = (macd[macd.length - 1] || 0) - (signalLine[signalLine.length - 1] || 0);
  const return5D = percentChangeFrom(bars, 5);
  const return20D = percentChangeFrom(bars, 20);
  const return60D = percentChangeFrom(bars, 60);

  let raw = 0;
  if (ma20) raw += last >= ma20 ? 0.3 : -0.3;
  if (ma20 && ma50) raw += ma20 >= ma50 ? 0.28 : -0.28;
  if (ma50 && ma120) raw += ma50 >= ma120 ? 0.18 : -0.18;
  raw += clamp(return20D / 16, -1, 1) * 0.35;
  raw += clamp(return5D / 8, -1, 1) * 0.2;
  raw += macdHist >= 0 ? 0.18 : -0.18;

  if (rsi14 >= 72) raw -= 0.14;
  else if (rsi14 >= 56) raw += 0.22;
  else if (rsi14 <= 30) raw -= 0.28;
  else if (rsi14 <= 43) raw -= 0.1;

  const trendScore = Math.round(clamp(raw / 1.15, -1, 1) * 100);
  return {
    price: last,
    ma20,
    ma50,
    ma120,
    rsi14,
    atr14,
    return5D,
    return20D,
    return60D,
    macdHist,
    trendScore,
    trendLabel: trendScore >= 18 ? '多头排列' : trendScore <= -18 ? '空头压制' : '区间整理'
  };
}

function sourceLabel(kind) {
  const labels = {
    ma20: '20日均线',
    ma50: '50日均线',
    ma120: '120日均线',
    swing: '摆动低点',
    swingHigh: '摆动高点',
    low20: '20日低点',
    low60: '60日低点',
    low120: '120日低点',
    high20: '20日高点',
    high60: '60日高点',
    high120: '120日高点'
  };
  return labels[kind] || kind;
}

function clusterCandidates(candidates, tolerance) {
  const sorted = candidates
    .filter((item) => Number.isFinite(item.price) && item.price > 0)
    .sort((a, b) => a.price - b.price);
  const clusters = [];

  for (const candidate of sorted) {
    let best = null;
    let bestDistance = Infinity;
    for (const cluster of clusters) {
      const distance = Math.abs(candidate.price - cluster.mean);
      if (distance <= tolerance && distance < bestDistance) {
        best = cluster;
        bestDistance = distance;
      }
    }
    if (!best) {
      clusters.push({
        members: [candidate],
        mean: candidate.price,
        totalWeight: candidate.weight || 1
      });
    } else {
      best.members.push(candidate);
      const weight = candidate.weight || 1;
      best.totalWeight += weight;
      best.mean =
        best.members.reduce((sum, item) => sum + item.price * (item.weight || 1), 0) /
        best.totalWeight;
    }
  }

  return clusters.map((cluster) => {
    const kinds = cluster.members.map((item) => item.kind);
    const swingCount = kinds.filter((kind) => kind === 'swing' || kind === 'swingHigh').length;
    const uniqueKinds = Array.from(new Set(kinds));
    const labels = uniqueKinds.map((kind) => {
      if ((kind === 'swing' || kind === 'swingHigh') && swingCount > 1) {
        return `${swingCount}次${sourceLabel(kind)}`;
      }
      return sourceLabel(kind);
    });
    const score = cluster.members.reduce(
      (sum, item) => sum + (item.weight || 1),
      0
    );
    return {
      price: cluster.mean,
      score,
      sources: uniqueKinds,
      basis: labels.slice(0, 2).join(' + ')
    };
  });
}

function buildLevels(bars, price, currency, side) {
  if (!bars.length || !price) return [];
  const atr = atrAt(bars, 14) || price * 0.02;
  const tolerance = Math.max(price * 0.012, atr * 0.38);
  const recent = bars.slice(-260);
  const candidates = [];

  const addMovingAverage = (period, weight) => {
    const value = smaAt(bars, period);
    if (!value) return;
    const eligible = side === 'support' ? value < price * 0.997 : value > price * 1.003;
    if (eligible) {
      candidates.push({ price: value, kind: `ma${period}`, weight });
    }
  };
  addMovingAverage(20, 2.1);
  addMovingAverage(50, 2.6);
  addMovingAverage(120, 2.2);

  const swingKind = side === 'support' ? 'swing' : 'swingHigh';
  const radius = 4;
  for (let i = radius; i < recent.length - radius; i += 1) {
    const bar = recent[i];
    const focal = side === 'support' ? bar.low : bar.high;
    const neighbors = recent
      .slice(i - radius, i + radius + 1)
      .filter((_, index) => index !== radius)
      .map((neighbor) => (side === 'support' ? neighbor.low : neighbor.high));
    const isPivot =
      side === 'support'
        ? neighbors.every((value) => focal <= value)
        : neighbors.every((value) => focal >= value);
    if (!isPivot) continue;
    const eligible = side === 'support' ? focal < price * 0.997 : focal > price * 1.003;
    if (!eligible) continue;
    const age = recent.length - 1 - i;
    const recencyWeight = age < 35 ? 1.45 : age < 90 ? 1.15 : age < 160 ? 0.95 : 0.8;
    candidates.push({
      price: focal,
      kind: swingKind,
      weight: recencyWeight,
      date: bar.date
    });
  }

  [20, 60, 120].forEach((period) => {
    const slice = recent.slice(-period);
    if (!slice.length) return;
    const level =
      side === 'support'
        ? Math.min(...slice.map((bar) => bar.low))
        : Math.max(...slice.map((bar) => bar.high));
    const eligible = side === 'support' ? level < price * 0.997 : level > price * 1.003;
    if (eligible) {
      candidates.push({
        price: level,
        kind: `${side === 'support' ? 'low' : 'high'}${period}`,
        weight: 1.55
      });
    }
  });

  let clusters = clusterCandidates(candidates, tolerance);
  clusters = clusters.filter((level) =>
    side === 'support' ? level.price < price * 0.997 : level.price > price * 1.003
  );
  clusters.sort((a, b) =>
    side === 'support' ? b.price - a.price : a.price - b.price
  );

  const selected = [];
  for (const level of clusters) {
    const isDistinct = selected.every(
      (chosen) => Math.abs(chosen.price - level.price) >= tolerance * 1.15
    );
    if (isDistinct) selected.push(level);
    if (selected.length === (side === 'support' ? 3 : 2)) break;
  }

  if (side === 'support' && selected.length < 3 && bars.length > 20) {
    const fallbackMultipliers = [0.97, 0.93, 0.88];
    for (const multiplier of fallbackMultipliers) {
      const candidate = price * multiplier;
      if (
        candidate > 0 &&
        selected.every((level) => Math.abs(level.price - candidate) >= tolerance * 1.1)
      ) {
        selected.push({
          price: candidate,
          score: 1,
          sources: ['atr'],
          basis: '波动率回撤位'
        });
      }
      if (selected.length === 3) break;
    }
  }
  selected.sort((a, b) =>
    side === 'support' ? b.price - a.price : a.price - b.price
  );

  return selected
    .slice(0, side === 'support' ? 3 : 2)
    .map((level, index) => {
      const rounded = roundPrice(level.price, currency);
      const distancePct = ((level.price - price) / price) * 100;
      return {
        label: `${side === 'support' ? 'S' : 'R'}${index + 1}`,
        price: rounded,
        distancePct: Math.round(distancePct * 10) / 10,
        basis: level.basis,
        sources: level.sources,
        strength:
          level.score >= 5
            ? '强'
            : level.score >= 2.8
              ? '中'
              : level.score >= 1.6
                ? '关注'
                : '弱'
      };
    })
    .filter((level) => Number.isFinite(level.price));
}

function analyzePublicAsset(asset, quote, history, articles) {
  const bars = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const technical = buildTechnical(bars);
  const price = quote?.price || technical.price;
  const supports = buildLevels(bars, price, asset.currency, 'support');
  const resistances = buildLevels(bars, price, asset.currency, 'resistance');

  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const allRelevant = articles.filter(
    (article) =>
      article.assetIds.includes(asset.id) &&
      new Date(article.publishedAt).getTime() >= fourteenDaysAgo
  );
  const coreRelevant = allRelevant.filter((article) => !article.digest);
  const relevant = coreRelevant.length ? coreRelevant : allRelevant;
  const weighted = relevant.map((article) => {
    const ageHours = Math.max(
      0,
      (Date.now() - new Date(article.publishedAt).getTime()) / 3600000
    );
    const recency = Math.max(0.25, Math.exp(-ageHours / 96));
    const relevance = article.digest
      ? 0.28
      : article.primaryAssetId === asset.id
        ? 1
        : 0.72;
    return article.sentimentScore * recency * relevance;
  });
  const newsScore = weighted.length
    ? clamp(weighted.reduce((sum, value) => sum + value, 0) / weighted.length, -1, 1) * 100
    : 0;
  const technicalScore = technical.trendScore;
  const score = newsScore
    ? Math.round(technicalScore * 0.58 + newsScore * 0.42)
    : technicalScore;
  const direction = score >= 16 ? 'bullish' : score <= -16 ? 'bearish' : 'neutral';
  const bullishCount = relevant.filter((article) => article.sentiment === 'bullish').length;
  const bearishCount = relevant.filter((article) => article.sentiment === 'bearish').length;
  const neutralCount = relevant.filter((article) => article.sentiment === 'neutral').length;
  const absScore = Math.abs(score);
  const signalStrength =
    absScore >= 46 ? '强' : absScore >= 24 ? '中' : absScore >= 16 ? '关注' : '弱';

  const explanation =
    `现价位于20日均线${price >= technical.ma20 ? '上方' : '下方'}，` +
    `20日动量${technical.return20D >= 0 ? '为正' : '承压'}；` +
    (relevant.length
      ? `近14天资讯面${bullishCount > bearishCount ? '偏暖' : bearishCount > bullishCount ? '偏冷' : '多空均衡'}` +
        `（${bullishCount} 利好 / ${bearishCount} 利空）。`
      : '近14天暂无足够独立新闻样本，信号主要由技术面驱动。');

  const nearestSupport = supports[0] || null;
  const nearestResistance = resistances[0] || null;
  const reward = nearestResistance
    ? ((nearestResistance.price - price) / price) * 100
    : null;
  const risk = nearestSupport ? ((price - nearestSupport.price) / price) * 100 : null;
  const rewardRisk =
    reward !== null && risk !== null && risk > 0 ? reward / risk : null;

  return {
    ...asset,
    available: Boolean(bars.length && price),
    quote,
    history: bars,
    technical,
    supports,
    resistances,
    nearestSupport,
    nearestResistance,
    rewardRisk: rewardRisk === null ? null : Math.round(rewardRisk * 100) / 100,
    newsCount: relevant.length,
    newsCounts: {
      bullish: bullishCount,
      bearish: bearishCount,
      neutral: neutralCount
    },
    signal: {
      score,
      direction,
      strength: signalStrength,
      technicalScore,
      newsScore: Math.round(newsScore),
      technicalWeight: newsScore ? 0.58 : 1,
      newsWeight: newsScore ? 0.42 : 0,
      explanation
    }
  };
}

function analyzePrivateAsset(asset, articles) {
  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const allRelevant = articles.filter(
    (article) =>
      article.assetIds.includes(asset.id) &&
      new Date(article.publishedAt).getTime() >= fourteenDaysAgo
  );
  const coreRelevant = allRelevant.filter((article) => !article.digest);
  const relevant = coreRelevant.length ? coreRelevant : allRelevant;
  const weighted = relevant.map((article) => {
    const ageHours = Math.max(
      0,
      (Date.now() - new Date(article.publishedAt).getTime()) / 3600000
    );
    return article.sentimentScore * Math.max(0.3, Math.exp(-ageHours / 120));
  });
  const score = weighted.length
    ? Math.round(
        clamp(weighted.reduce((sum, value) => sum + value, 0) / weighted.length, -1, 1) *
          100
      )
    : 0;
  const direction = score >= 14 ? 'bullish' : score <= -14 ? 'bearish' : 'neutral';
  const bullishCount = relevant.filter((article) => article.sentiment === 'bullish').length;
  const bearishCount = relevant.filter((article) => article.sentiment === 'bearish').length;
  const neutralCount = relevant.filter((article) => article.sentiment === 'neutral').length;
  const absScore = Math.abs(score);
  const signalStrength =
    absScore >= 42 ? '强' : absScore >= 24 ? '中' : absScore >= 14 ? '关注' : '弱';
  const explanation = relevant.length
    ? `未上市且无公开交易价格，不生成技术支撑位；近14天事件样本中${bullishCount}条利好、${bearishCount}条利空，方向仅由事件面驱动。`
    : '未上市且暂无足够的近期事件样本，暂不判断方向，也不生成技术支撑位。';

  return {
    ...asset,
    available: true,
    quote: null,
    history: [],
    technical: null,
    supports: [],
    resistances: [],
    nearestSupport: null,
    nearestResistance: null,
    rewardRisk: null,
    newsCount: relevant.length,
    newsCounts: {
      bullish: bullishCount,
      bearish: bearishCount,
      neutral: neutralCount
    },
    signal: {
      score,
      direction,
      strength: signalStrength,
      technicalScore: null,
      newsScore: score,
      technicalWeight: 0,
      newsWeight: 1,
      explanation
    }
  };
}

function buildOverview(assets, articles) {
  const publicAssets = assets.filter((asset) => asset.listed && asset.signal);
  const averageScore = publicAssets.length
    ? publicAssets.reduce((sum, asset) => sum + asset.signal.score, 0) / publicAssets.length
    : 0;
  const score = Math.round(averageScore);
  const direction = score >= 14 ? 'bullish' : score <= -14 ? 'bearish' : 'neutral';
  const counts = assets.reduce(
    (accumulator, asset) => {
      const key = asset.signal.direction;
      accumulator[key] += 1;
      return accumulator;
    },
    { bullish: 0, bearish: 0, neutral: 0 }
  );
  const ranked = [...assets]
    .filter((asset) => asset.signal)
    .sort((a, b) => b.signal.score - a.signal.score);
  const leader = ranked[0] || null;
  const laggard = ranked[ranked.length - 1] || null;
  const headline =
    direction === 'bullish'
      ? `观察名单整体偏多，${counts.bullish} 个标的信号向上`
      : direction === 'bearish'
        ? `观察名单整体承压，${counts.bearish} 个标的信号偏空`
        : `多空信号分化，${counts.neutral} 个标的处于均衡区`;

  return {
    score,
    direction,
    headline,
    counts,
    leader: leader
      ? { id: leader.id, ticker: leader.ticker, name: leader.name, score: leader.signal.score }
      : null,
    laggard: laggard
      ? { id: laggard.id, ticker: laggard.ticker, name: laggard.name, score: laggard.signal.score }
      : null,
    newsCounts: {
      bullish: articles.filter((article) => article.sentiment === 'bullish').length,
      bearish: articles.filter((article) => article.sentiment === 'bearish').length,
      neutral: articles.filter((article) => article.sentiment === 'neutral').length
    }
  };
}


const SA_POSITIVE_RULES = [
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

const SA_NEGATIVE_RULES = [
  { pattern: /\b(miss(es|ed)?|falls? short|below estimates?|weak (results|sales|guidance))\b/i, weight: 1.25, label: '业绩不及预期' },
  { pattern: /\b(cut(s)?|lower(s|ed)?|slash(es|ed)?) (its )?(guidance|forecast|outlook|target)\b/i, weight: 1.35, label: '下调指引或目标价' },
  { pattern: /\b(plunge[sd]?|tumble[sd]?|slide[sd]?|slump(s|ed)?|selloff|sell-off|drop(s|ped)?|fall(s|ing)?|decline[sd]?|sink(s|ing)?)\b/i, weight: 0.85, label: '股价承压' },
  { pattern: /\b(downgrade[sd]?|underperform|sell rating|price target cut)\b/i, weight: 1.15, label: '机构下调评级' },
  { pattern: /\b(lawsuit|sues?|sued|probe|investigat\w*|antitrust|charges?|charged|fine[sd]?|penalt\w*)\b/i, weight: 1.05, label: '监管或法律风险' },
  { pattern: /\b(ban(s|ned)?|restrict\w*|export control|blacklist|blocked|injunction)\b/i, weight: 1.05, label: '限制/禁令风险' },
  { pattern: /\b(concern(s|ed)?|warning|risk(s)?|uncertain\w*|pressure[sd]?|headwind[s]?)\b/i, weight: 0.65, label: '不确定性升温' },
  { pattern: /\b(delay(s|ed)?|postpone[sd]?|halt(s|ed)?|slowdown|shortage|weak demand)\b/i, weight: 1, label: '延迟或需求走弱' },
  { pattern: /\b(loss(es)?|layoff[s]?|recall[s]?|shutdown|bankrupt\w*)\b/i, weight: 1.1, label: '经营或盈利压力' },
  { pattern: /\b(bearish|downside|pessimis\w*|sell\w* off|bubble|overvalued|disappoint\w*)\b/i, weight: 0.7, label: '市场情绪转弱' }
];

const SA_CNBC_KEY = '31a35d40a9a64ab3';
const saNow = () => Date.now();
const saCache = {
  quotesAt: 0,
  historiesAt: 0,
  newsAt: 0,
  quotes: null,
  histories: null,
  rawNews: null,
  archive: null,
  archiveManifest: null,
  archiveAt: 0
};
let saInflight = null;

async function saFetch(url, timeout = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function saDecodeEntities(text = '') {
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

function saStripHtml(text = '') {
  return saDecodeEntities(
    text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function saMatches(text, aliases) {
  const lowered = text.toLowerCase();
  return aliases.some((alias) => new RegExp(alias, 'i').test(lowered));
}

function saSentiment(title, summary) {
  const text = `${title || ''} ${summary || ''}`;
  const hits = [];
  let raw = 0;
  SA_POSITIVE_RULES.forEach((rule) => {
    if (rule.pattern.test(text)) {
      raw += rule.weight;
      hits.push({ label: rule.label, direction: 'bullish', weight: rule.weight });
    }
  });
  SA_NEGATIVE_RULES.forEach((rule) => {
    if (rule.pattern.test(text)) {
      raw -= rule.weight;
      hits.push({ label: rule.label, direction: 'bearish', weight: rule.weight });
    }
  });
  const score = Math.tanh(raw / 2.2);
  const sentiment = score >= 0.18 ? 'bullish' : score <= -0.18 ? 'bearish' : 'neutral';
  const sorted = hits
    .sort((a, b) => b.weight - a.weight)
    .filter((hit, index, list) => list.findIndex((item) => item.label === hit.label) === index);
  const labels = sorted
    .filter((hit) =>
      sentiment === 'bullish'
        ? hit.direction === 'bullish'
        : sentiment === 'bearish'
          ? hit.direction === 'bearish'
          : true
    )
    .slice(0, 3)
    .map((hit) => hit.label);
  return {
    score,
    sentiment,
    hits: sorted.map((hit) => hit.label),
    reason: labels.length ? labels.join('、') : '未出现明确方向性关键词'
  };
}

async function saFetchQuotes(assets) {
  const codes = assets.filter((asset) => asset.listed).map((asset) => asset.quoteCode);
  const response = await saFetch(`https://qt.gtimg.cn/q=${codes.join(',')}&_=${saNow()}`, 12000);
  const text = new TextDecoder('gbk').decode(await response.arrayBuffer());
  const quotes = {};
  const matcher = /v_([a-zA-Z0-9]+)="([^"]*)";/g;
  let match;
  while ((match = matcher.exec(text))) {
    const code = match[1];
    const values = match[2].split('~');
    const asset = assets.find((item) => item.quoteCode === code);
    if (!asset || !values[3]) continue;
    quotes[asset.id] = {
      price: Number(values[3]),
      previousClose: Number(values[4]),
      open: Number(values[5]),
      timestamp: values[30] || null,
      change: Number(values[31]),
      changePct: Number(values[32]),
      dayHigh: Number(values[33]),
      dayLow: Number(values[34]),
      currency: values[35] || asset.currency,
      volume: Number(values[36]),
      source:
        asset.market === 'KOSPI'
          ? '韩国交易所 / 腾讯证券公开行情'
          : '腾讯证券公开行情',
      session: 'regular'
    };
  }
  if (!Object.keys(quotes).length) throw new Error('行情响应为空');
  return quotes;
}

function saIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

async function saFetchHistory(asset) {
  const end = new Date();
  const start = new Date(end.getTime() - 760 * 86400000);
  const url =
    `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${asset.historyCode},` +
    `day,${saIsoDate(start)},${saIsoDate(end)},700,qfq&_=${saNow()}`;
  const response = await saFetch(url, 16000);
  const payload = await response.json();
  const key = Object.keys(payload.data || {}).find((item) => item !== 'market');
  const rows = payload.data?.[key]?.day || [];
  const bars = rows
    .filter((row) => Array.isArray(row) && row.length >= 6)
    .map((row) => ({
      date: row[0],
      open: Number(row[1]),
      close: Number(row[2]),
      high: Number(row[3]),
      low: Number(row[4]),
      volume: Number(row[5])
    }))
    .filter((bar) => bar.date && bar.open > 0 && bar.close > 0 && bar.high > 0 && bar.low > 0);
  if (bars.length < 80) throw new Error(`${asset.id} 历史数据不足`);
  return bars;
}

async function saFetchHistories(assets) {
  const entries = await Promise.all(
    assets
      .filter((asset) => asset.listed && asset.market === 'NASDAQ' && asset.historyCode)
      .map(async (asset) => {
        try {
          return [asset.id, await saFetchHistory(asset)];
        } catch (error) {
          console.warn('[static:history]', asset.id, error.message);
          return null;
        }
      })
  );
  return Object.fromEntries(entries.filter(Boolean));
}

async function saFetchCnbc(asset) {
  const url =
    `https://api.queryly.com/cnbc/json.aspx?queryly_key=${SA_CNBC_KEY}` +
    `&query=${encodeURIComponent(asset.newsQuery)}&endindex=0&batchsize=18` +
    `&callback=&showfaceted=false&timezoneoffset=0&sort=date&_=${saNow()}`;
  try {
    const response = await saFetch(url, 16000);
    const payload = await response.json();
    const results = Array.isArray(payload.results) ? payload.results : [];
    return results
      .map((item, index) => {
        const title = saStripHtml(item['cn:title'] || item.title || '');
        const summary = saStripHtml(item.summary || item.description || '');
        const publishedAt =
          item.datePublished || item['cn:lastPubDate'] || item.dateModified || null;
        const articleUrl = item.url || item['cn:liveURL'] || '';
        if (!title || !articleUrl || !publishedAt) return null;
        const direct = saMatches(`${title} ${summary}`, asset.aliases);
        if (!direct && index >= 7) return null;
        return {
          id: `cnbc-${item._id || item['@id'] || index}-${asset.id}`,
          source: 'CNBC',
          sourceType: 'cnbc',
          title,
          summary,
          url: articleUrl,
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
  } catch (error) {
    console.warn('[static:news]', asset.id, error.message);
    return [];
  }
}

async function saFetchNews(assets) {
  const lists = await Promise.all(assets.map((asset) => saFetchCnbc(asset)));
  return lists.flat();
}

async function saFetchArchive() {
  const [latestResponse, indexResponse] = await Promise.all([
    saFetch(new URL('../intel/latest.json', import.meta.url).toString(), 14000),
    saFetch(new URL('../intel/index.json', import.meta.url).toString(), 14000)
  ]);
  const [latest, index] = await Promise.all([
    latestResponse.json(),
    indexResponse.json()
  ]);
  return {
    articles: Array.isArray(latest.articles) ? latest.articles : [],
    manifest: {
      updatedAt: latest.updatedAt || index.updatedAt || null,
      latestDate: index.latestDate || latest.latestDate || null,
      scheduleLabel: index.scheduleLabel || latest.scheduleLabel || null,
      totalDays: index.totalDays || 0,
      totalArchivedArticles:
        index.totalArchivedArticles || (Array.isArray(latest.articles) ? latest.articles.length : 0),
      stats: latest.stats || index.latestStats || null
    }
  };
}

function saPrepareArticles(rawArticles, assets) {
  const byKey = new Map();
  rawArticles.forEach((raw) => {
    const canonicalUrl = raw.url.split('?')[0].replace(/\/$/, '');
    const key = canonicalUrl || raw.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const existing = byKey.get(key);
    const matchIds = assets
      .filter((asset) => saMatches(`${raw.title} ${raw.summary}`, asset.aliases))
      .map((asset) => asset.id);
    if (matchIds.length) {
      if (existing) {
        existing.assetIds = Array.from(new Set([...existing.assetIds, ...matchIds]));
        if (!existing.directQueryMatch && raw.directQueryMatch) {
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
      const queryAsset = assets.find((asset) => asset.id === raw.queryAssetId);
      if (queryAsset && !queryAsset.listed && !existing) {
        byKey.set(key, {
          ...raw,
          assetIds: [queryAsset.id],
          primaryAssetId: queryAsset.id
        });
      }
    }
  });
  return Array.from(byKey.values())
    .filter((article) => article.assetIds.length > 0)
    .map((article) => {
      const sentiment = saSentiment(article.title, article.summary);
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

function saMergeArticles(liveArticles, archiveArticles, fallbackArticles) {
  const merged = new Map();
  const add = (article, archive = false) => {
    const key = (article.url || '').split('?')[0].replace(/\/$/, '') || article.title;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...article });
      return;
    }
    if (archive) {
      merged.set(key, {
        ...existing,
        titleZh: existing.titleZh || article.titleZh || '',
        summaryZh: existing.summaryZh || article.summaryZh || '',
        translationProvider:
          existing.translationProvider || article.translationProvider || null,
        translatedAt: existing.translatedAt || article.translatedAt || null,
        translationStatus:
          existing.translationStatus || article.translationStatus || null
      });
    }
  };
  (liveArticles || []).forEach((article) => add(article, false));
  (archiveArticles || []).forEach((article) => add(article, true));
  (fallbackArticles || []).forEach((article) => add(article, false));
  return Array.from(merged.values())
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
    .map((article) => {
      const copy = { ...article };
      delete copy.queryRank;
      delete copy.queryAssetId;
      return copy;
    });
}

export async function refreshStaticDashboard(base, options = {}) {
  if (saInflight && !options.force) return saInflight;
  const run = (async () => {
    const now = saNow();
    const assets = base.assets;
    const quoteDue = options.force || !saCache.quotes || now - saCache.quotesAt > 20000;
    const historyDue =
      options.force || !saCache.histories || now - saCache.historiesAt > 10 * 60000;
    const newsDue = options.force || !saCache.rawNews || now - saCache.newsAt > 60000;
    const archiveDue = options.force || !saCache.archive || now - saCache.archiveAt > 5 * 60000;

    const quoteTask = quoteDue
      ? saFetchQuotes(assets)
          .then((quotes) => {
            saCache.quotes = quotes;
            saCache.quotesAt = saNow();
            return { ok: true, quotes };
          })
          .catch(() => ({ ok: false, quotes: saCache.quotes || {} }))
      : Promise.resolve({ ok: true, quotes: saCache.quotes });

    const historyTask = historyDue
      ? saFetchHistories(assets)
          .then((histories) => {
            saCache.histories = { ...(saCache.histories || {}), ...histories };
            saCache.historiesAt = saNow();
            return {
              ok: Object.keys(histories).length > 0,
              histories: saCache.histories
            };
          })
          .catch(() => ({ ok: false, histories: saCache.histories || {} }))
      : Promise.resolve({ ok: true, histories: saCache.histories });

    const newsTask = newsDue
      ? saFetchNews(assets)
          .then((rawNews) => {
            if (rawNews.length) {
              saCache.rawNews = rawNews;
              saCache.newsAt = saNow();
            }
            return { ok: rawNews.length > 0, rawNews: rawNews.length ? rawNews : saCache.rawNews || [] };
          })
          .catch(() => ({ ok: false, rawNews: saCache.rawNews || [] }))
      : Promise.resolve({ ok: true, rawNews: saCache.rawNews });

    const archiveTask = archiveDue
      ? saFetchArchive()
          .then((archive) => {
            saCache.archive = archive.articles;
            saCache.archiveManifest = archive.manifest;
            saCache.archiveAt = saNow();
            return { ok: true, ...archive };
          })
          .catch(() => ({
            ok: false,
            articles: saCache.archive || [],
            manifest: saCache.archiveManifest || null
          }))
      : Promise.resolve({
          ok: true,
          articles: saCache.archive || [],
          manifest: saCache.archiveManifest || null
        });

    const [quoteResult, historyResult, newsResult, archiveResult] = await Promise.all([
      quoteTask,
      historyTask,
      newsTask,
      archiveTask
    ]);
    const freshNews = saPrepareArticles(newsResult.rawNews || [], assets);
    const articles = saMergeArticles(
      freshNews,
      archiveResult.articles || [],
      base.articles || []
    );
    const analyzed = assets.map((asset) => {
      if (asset.listed) {
        return analyzePublicAsset(
          asset,
          quoteResult.quotes[asset.id] || asset.quote,
          historyResult.histories[asset.id] || asset.history,
          articles
        );
      }
      return analyzePrivateAsset(asset, articles);
    });
    const enriched = analyzed.map((asset, index) => ({
      ...asset,
      news: articles
        .filter((article) => article.assetIds.includes(asset.id))
        .slice(0, 12),
      sortOrder: index
    }));
    const overview = buildOverview(enriched, articles);
    const latestNewsAt = articles.reduce(
      (latest, article) =>
        new Date(article.publishedAt).getTime() > latest
          ? new Date(article.publishedAt).getTime()
          : latest,
      0
    );
    const degraded = !(quoteResult.ok || historyResult.ok || newsResult.ok);
    return {
      assets: enriched,
      articles,
      overview,
      marketStatus: base.marketStatus,
      meta: {
        ...base.meta,
        refreshedAt: new Date().toISOString(),
        latestNewsAt: latestNewsAt ? new Date(latestNewsAt).toISOString() : base.meta?.latestNewsAt,
        refreshSeconds: 30,
        degraded,
        degradedReason: degraded ? '公开行情与资讯源暂时不可达，当前保留最近快照' : null,
        dataSources: [
          '腾讯证券公开行情（浏览器直连）',
          'CNBC Search（浏览器直连）',
          '每日中文情报归档（自动翻译）',
          '内置日线快照（韩股及失败回退）',
          'MarketWatch RSS 快照'
        ],
        intelArchive: archiveResult.manifest || base.meta?.intelArchive || null
      }
    };
  })();
  let wrapped;
  wrapped = run.finally(() => {
    if (saInflight === wrapped) saInflight = null;
  });
  saInflight = wrapped;
  return wrapped;
}

