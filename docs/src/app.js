const initialParams = new URLSearchParams(window.location.search);
const STATIC_MODE = window.__PULSE_STATIC_MODE__ === true;
const initialTimeframe = ['1M', '3M', '6M', '1Y'].includes(initialParams.get('timeframe'))
  ? initialParams.get('timeframe')
  : '3M';
const initialScope = ['all', 'selected'].includes(initialParams.get('scope'))
  ? initialParams.get('scope')
  : 'all';
const initialSentiment = ['all', 'bullish', 'bearish', 'neutral'].includes(
  initialParams.get('sentiment')
)
  ? initialParams.get('sentiment')
  : 'all';

const state = {
  data: null,
  selectedId: initialParams.get('asset') || 'micron',
  timeframe: initialTimeframe,
  feedScope: initialScope,
  sentiment: initialSentiment,
  refreshing: false,
  error: null,
  chartSeries: [],
  nextRefreshAt: Date.now() + 30 * 1000,
  staticAdapterPromise: null,
  staticRefreshPending: null
};

function syncUrl() {
  const params = new URLSearchParams();
  if (state.selectedId !== 'micron') params.set('asset', state.selectedId);
  if (state.timeframe !== '3M') params.set('timeframe', state.timeframe);
  if (state.feedScope !== 'all') params.set('scope', state.feedScope);
  if (state.sentiment !== 'all') params.set('sentiment', state.sentiment);
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

const directionMeta = {
  bullish: { label: '偏多', icon: 'arrow-up', color: '#6fe1b1' },
  bearish: { label: '偏空', icon: 'arrow-down', color: '#ff7971' },
  neutral: { label: '中性', icon: 'minus', color: '#f1c36d' }
};

const sentimentMeta = {
  bullish: { label: '利好', color: '#6fe1b1' },
  bearish: { label: '利空', color: '#ff7971' },
  neutral: { label: '中性', color: '#81928c' }
};

const timeframeBars = {
  '1M': 22,
  '3M': 66,
  '6M': 126,
  '1Y': 252
};

const ic = {
  dashboard:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  activity: '<path d="M3 12h4l2.5-7 5 14 2.5-7h4"/>',
  news:
    '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  layers:
    '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  table:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11M15 9v11"/>',
  info:
    '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  refresh:
    '<path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 0-2 5"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M18 13l-6 6-6-6"/>',
  minus: '<path d="M5 12h14"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M10 6H5v13h13v-5"/>',
  spark:
    '<path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/>',
  target:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  wave: '<path d="M2 15c2-5 4-5 6 0s4 5 6 0 4-5 6 0 4 5 6 0"/><path d="M2 9c2-3 4-3 6 0s4 3 6 0 4-3 6 0 4 3 6 0"/>',
  shield:
    '<path d="M12 3 4.5 6v5.5c0 4.6 3 7.8 7.5 9.5 4.5-1.7 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m8.5 12 2.3 2.2 4.8-4.8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell:
    '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>'
};

function icon(name, size = 18) {
  const key = name.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
  const body = ic[key] || ic.info;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatCompact(value) {
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(value || 0);
}

function fmtNumber(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

function fmtPrice(asset, value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  if (asset.currency === 'KRW') {
    return `₩${Math.round(Number(value)).toLocaleString('en-US')}`;
  }
  return `$${Number(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function fmtLevel(asset, value) {
  if (asset.currency === 'KRW') return `₩${Math.round(Number(value) / 1000)}K`;
  return `$${fmtNumber(value, value >= 100 ? 0 : 2)}`;
}

function fmtFullLevel(asset, value) {
  if (asset.currency === 'KRW') return `₩${Math.round(Number(value)).toLocaleString('en-US')}`;
  return `$${fmtNumber(value, 2)}`;
}

function fmtPct(value, withSign = true) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const number = Number(value);
  const sign = withSign && number > 0 ? '+' : '';
  return `${sign}${number.toFixed(Math.abs(number) < 10 ? 2 : 1)}%`;
}

function signedScore(value) {
  return `${value > 0 ? '+' : ''}${value}`;
}

function changeClass(value) {
  if (Number(value) > 0) return 'positive-text';
  if (Number(value) < 0) return 'negative-text';
  return 'muted-text';
}

function directionPill(direction, compact = false) {
  const meta = directionMeta[direction] || directionMeta.neutral;
  return `<span class="direction-pill ${direction}">${compact ? '' : '<i></i>'}${meta.label}</span>`;
}

function marketTimeLabel(date = new Date()) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
    .format(date)
    .replace(/\//g, '.');
}

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '—';
  const diff = Math.max(0, Date.now() - then);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit'
  })
    .format(new Date(then))
    .replace(/\//g, '.');
}

function deltaLabel(value) {
  const number = Number(value || 0);
  return `${number > 0 ? '+' : ''}${fmtNumber(number, 2)}`;
}

function selectedAsset() {
  return (
    state.data.assets.find((asset) => asset.id === state.selectedId) || state.data.assets[0]
  );
}

function assetById(id) {
  return state.data.assets.find((asset) => asset.id === id);
}

function renderSparkline(asset) {
  if (!asset.listed || asset.history.length < 2) {
    return `<svg class="sparkline" viewBox="0 0 120 28" aria-hidden="true"><path d="M2 16 C18 16 22 16 36 16 S55 16 68 16 S88 16 118 16" stroke="rgba(255,255,255,.1)" stroke-width="1.5" fill="none" stroke-dasharray="3 4"/></svg>`;
  }
  const closes = asset.history.slice(-30).map((bar) => bar.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const points = closes.map((value, index) => {
    const x = 2 + (index / (closes.length - 1)) * 116;
    const y = 24 - ((value - min) / span) * 20;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const positive = closes[closes.length - 1] >= closes[0];
  const color = positive ? '#6fe1b1' : '#ff7971';
  const area = `M ${points.join(' L ')} L 118 27 L 2 27 Z`;
  return `<svg class="sparkline" viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="spark-${asset.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${area}" fill="url(#spark-${asset.id})"/><polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function renderSidebar() {
  const { assets } = state.data;
  const nav = [
    ['overview', 'dashboard', '市场总览'],
    ['analysis', 'activity', '标的研判'],
    ['intelligence', 'news', '实时情报'],
    ['watchlist', 'table', '观察矩阵'],
    ['methodology', 'layers', '方法说明']
  ];
  return `
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-glyph"><i></i><i></i><i></i></div>
        <div>
          <div class="brand-name">PULSE<span>/07</span></div>
          <div class="brand-sub">MARKET INTELLIGENCE</div>
        </div>
      </div>
      <div class="sidebar-label">Workspace</div>
      <nav class="side-nav">
        ${nav
          .map(
            ([id, symbol, label]) =>
              `<button data-nav="${id}" class="${id === 'overview' ? 'active' : ''}">${icon(symbol, 17)}<span>${label}</span></button>`
          )
          .join('')}
      </nav>
      <div class="sidebar-label">Watchlist · 07</div>
      <div class="side-watch">
        ${assets
          .map(
            (asset) => `
              <button data-select-asset="${asset.id}" class="${asset.id === state.selectedId ? 'selected' : ''}" style="--asset-accent:${asset.accent}">
                <span class="ticker"><i class="watch-dot"></i>${esc(asset.ticker === 'PRIVATE' ? asset.name.slice(0, 5).toUpperCase() : asset.ticker.replace('.KS', ''))}</span>
                <span class="direction ${asset.signal.direction === 'bullish' ? 'positive-text' : asset.signal.direction === 'bearish' ? 'negative-text' : 'muted-text'}">${directionMeta[asset.signal.direction].label}</span>
              </button>`
          )
          .join('')}
      </div>
      <div class="sidebar-footer">
        <div class="live-row">
          <span class="live-label"><i class="live-dot"></i>情报流在线</span>
          <span data-countdown>${Math.max(0, Math.ceil((state.nextRefreshAt - Date.now()) / 1000))}s</span>
        </div>
        <div class="sidebar-note">自动刷新行情与新闻。技术位仅基于公开日线数据。</div>
      </div>
    </aside>`;
}

function renderMobileTopbar() {
  return `
    <div class="mobile-topbar">
      <div class="mobile-brand">
        <div class="brand-glyph"><i></i><i></i><i></i></div>
        <span>PULSE/07</span>
      </div>
      <div class="mobile-nav">
        <button data-nav="analysis" aria-label="标的研判">${icon('activity', 17)}</button>
        <button data-nav="intelligence" aria-label="实时情报">${icon('news', 17)}</button>
        <button data-nav="watchlist" aria-label="观察矩阵">${icon('table', 17)}</button>
        <button data-refresh aria-label="刷新数据">${icon('refresh', 17)}</button>
      </div>
    </div>`;
}

function renderHeader() {
  const { overview, meta } = state.data;
  return `
    <header class="page-header" id="overview">
      <div>
        <div class="eyebrow">US &amp; Frontier Tech Intelligence</div>
        <h1 class="page-title">${overview.direction === 'bearish' ? `多空分化，<em>${esc(overview.laggard?.name || '高波动板块')}</em> 信号承压` : overview.direction === 'bullish' ? `风险偏好回暖，<em>${esc(overview.leader?.name || '强势标的')}</em> 领跑观察名单` : '市场仍在寻找方向，<em>7 个标的</em>信号分化'}</h1>
        <p class="page-subtitle">聚合行情、技术与实时资讯，为美光、闪迪、英伟达、Anthropic、SK 海力士、SpaceX 与特斯拉提取可解释的方向信号和关键支撑。</p>
      </div>
      <div class="header-actions">
        <div class="time-chip">${icon('clock', 15)}<span>${marketTimeLabel(new Date())} · 上海时间</span></div>
        <button class="refresh-btn ${state.refreshing ? 'spinning' : ''}" data-refresh>
          ${icon('refresh', 15)}<span>${state.refreshing ? '同步中' : '刷新数据'}</span>
        </button>
      </div>
    </header>`;
}

function renderHero() {
  const { overview, marketStatus, meta } = state.data;
  const metaDirection = directionMeta[overview.direction];
  const score = clamp(overview.score, -100, 100);
  const ringValue = Math.max(0.04, Math.abs(score) / 100);
  const circumference = 2 * Math.PI * 68;
  const marketBadge = (label, status) =>
    `<span class="market-badge ${status.state}"><i></i>${label} · ${esc(status.label)}</span>`;
  const balanceTotal =
    overview.newsCounts.bullish + overview.newsCounts.bearish + overview.newsCounts.neutral || 1;
  const balance = (key) => `${(overview.newsCounts[key] / balanceTotal) * 100}%`;
  return `
    <section class="hero-grid" aria-label="市场综合信号">
      <div class="panel pulse-card">
        <div class="pulse-topline">
          <span class="micro-label">Composite Pulse · 综合方向</span>
          <div class="market-badges">
            ${marketBadge('美股', marketStatus.us)}
            ${marketBadge('韩股', marketStatus.kr)}
          </div>
        </div>
        <div class="pulse-body">
          <div>
            <div class="pulse-score-row">
              <div class="pulse-score ${overview.direction}">${signedScore(score)}</div>
              <div class="pulse-score-meta">
                ${directionPill(overview.direction)}
                <span class="micro-label" style="font-size:8px">7 ASSETS · SIGNAL</span>
              </div>
            </div>
            <h2 class="pulse-headline">${esc(overview.headline)}</h2>
            <p class="pulse-copy">综合分汇总 7 个上市标的的技术趋势与近 14 天新闻情绪；结构分来自均线、动量、RSI 与 MACD，事件分来自中文情绪标签。</p>
            <div class="score-scale">
              <div class="score-scale-track">
                <span class="score-scale-marker" style="left:${clamp((score + 100) / 2, 0, 100)}%"></span>
              </div>
            </div>
          </div>
          <div class="pulse-ring-wrap">
            <div class="pulse-ring">
              <svg viewBox="0 0 174 174" aria-hidden="true">
                <circle cx="87" cy="87" r="68" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="9"/>
                <circle cx="87" cy="87" r="68" fill="none" stroke="${metaDirection.color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(circumference * ringValue).toFixed(1)} ${circumference.toFixed(1)}"/>
              </svg>
              <div class="pulse-ring-center">
                <strong>${overview.counts.bullish}<span style="font-size:12px;color:var(--muted)"> / </span>${overview.counts.bearish}</strong>
                <span>偏多 / 偏空<br/>信号分布</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="panel leaders-card">
        <div class="panel-heading">
          <h2>信号极值</h2>
          <span class="panel-kicker">Leaders &amp; Laggards</span>
        </div>
        <div class="extreme-list">
          ${overview.leader ? renderExtreme(overview.leader, 'bullish') : ''}
          ${overview.laggard ? renderExtreme(overview.laggard, 'bearish') : ''}
        </div>
        <div class="news-balance">
          <div class="balance-head">
            <span>全市场资讯情绪</span>
            <span>${state.data.articles.length} 条去重资讯</span>
          </div>
          <div class="balance-bar">
            <i class="bullish" style="width:${balance('bullish')}"></i>
            <i class="neutral" style="width:${balance('neutral')}"></i>
            <i class="bearish" style="width:${balance('bearish')}"></i>
          </div>
          <div class="balance-legend">
            <span><i style="background:var(--positive)"></i>利好 ${overview.newsCounts.bullish}</span>
            <span><i style="background:#53645f"></i>中性 ${overview.newsCounts.neutral}</span>
            <span><i style="background:var(--negative)"></i>利空 ${overview.newsCounts.bearish}</span>
          </div>
        </div>
      </div>
    </section>`;
}

function renderExtreme(extreme, direction) {
  const asset = assetById(extreme.id);
  if (!asset) return '';
  return `
    <button class="extreme-item" data-select-asset="${asset.id}">
      <span class="extreme-icon ${direction}">${icon(direction === 'bullish' ? 'arrow-up' : 'arrow-down', 16)}</span>
      <span style="min-width:0">
        <span class="extreme-name">${esc(asset.name)} <span>${esc(asset.ticker === 'PRIVATE' ? 'PRIVATE' : asset.ticker)}</span></span>
        <span class="extreme-copy">${esc(asset.signal.explanation)}</span>
      </span>
      <span class="extreme-score ${direction}">${signedScore(extreme.score)}</span>
    </button>`;
}

function renderAssetCard(asset) {
  const priceBlock = asset.listed
    ? `<div class="asset-price">${fmtPrice(asset, asset.quote?.price)}</div>
       <div class="asset-change ${changeClass(asset.quote?.changePct)}">${deltaLabel(asset.quote?.change)} · ${fmtPct(asset.quote?.changePct)}</div>
       ${renderSparkline(asset)}`
    : `<div class="asset-price private">未上市 · 无公开报价</div>
       <div class="asset-change muted-text">事件驱动观察</div>
       ${renderSparkline(asset)}`;
  return `
    <button class="asset-card ${asset.id === state.selectedId ? 'selected' : ''}" data-select-asset="${asset.id}" style="--asset-accent:${asset.accent}">
      <div class="asset-card-top">
        <span class="asset-ticker">${esc(asset.ticker === 'PRIVATE' ? 'PRIVATE' : asset.ticker)}</span>
        <span class="asset-market-tag">${esc(asset.marketLabel)}</span>
      </div>
      <div class="asset-name">${esc(asset.name)}</div>
      ${priceBlock}
      <div class="asset-card-bottom">
        ${directionPill(asset.signal.direction, true)}
        <span class="mini-support">${asset.listed && asset.nearestSupport ? `S1 ${fmtLevel(asset, asset.nearestSupport.price)}` : '仅事件面'}</span>
      </div>
    </button>`;
}

function renderAssetStrip() {
  return `
    <section class="section-block" aria-label="观察名单">
      <div class="section-heading">
        <div class="section-heading-left">
          <h2>观察名单</h2>
          <span class="section-count">7 个上市标的 · 技术面 + 事件面</span>
        </div>
        <span class="section-count">点击卡片切换下方研判</span>
      </div>
      <div class="asset-strip">
        ${state.data.assets.map(renderAssetCard).join('')}
      </div>
    </section>`;
}

function metricCard(label, value, detail, valueClass = '') {
  return `
    <div class="metric-card">
      <div class="metric-label">${label}</div>
      <div class="metric-value ${valueClass}">${value}</div>
      <div class="metric-detail">${detail}</div>
    </div>`;
}

function renderMetrics(asset) {
  const tech = asset.technical;
  return `
    <div class="metrics-grid">
      ${metricCard('RSI · 14', fmtNumber(tech.rsi14, 1), tech.rsi14 > 70 ? '偏热区间' : tech.rsi14 < 35 ? '偏冷区间' : '中性区间', tech.rsi14 > 70 ? 'negative-text' : '')}
      ${metricCard('20 日动量', fmtPct(tech.return20D), `60日 ${fmtPct(tech.return60D)}`, changeClass(tech.return20D))}
      ${metricCard('技术趋势分', signedScore(tech.trendScore), tech.trendLabel, tech.trendScore > 0 ? 'positive-text' : tech.trendScore < 0 ? 'negative-text' : '')}
      ${metricCard('20 日均线', fmtPrice(asset, tech.ma20), asset.quote?.price >= tech.ma20 ? '现价位于均线上方' : '现价位于均线下方', asset.quote?.price >= tech.ma20 ? 'positive-text' : 'negative-text')}
    </div>`;
}

function movingAverage(fullBars, currentIndex, period) {
  if (currentIndex + 1 < period) return null;
  let sum = 0;
  for (let i = currentIndex - period + 1; i <= currentIndex; i += 1) {
    sum += fullBars[i].close;
  }
  return sum / period;
}

function renderPriceChart(asset) {
  const allBars = asset.history;
  const count = Math.min(timeframeBars[state.timeframe] || 66, allBars.length);
  if (count < 2) {
    return `<div class="empty-state"><strong>历史行情不足</strong><span>暂时无法绘制价格结构。</span></div>`;
  }
  const start = allBars.length - count;
  const bars = allBars.slice(start);
  const width = 900;
  const height = 366;
  const left = 58;
  const right = 846;
  const top = 20;
  const mainBottom = 278;
  const volumeTop = 309;
  const volumeBottom = 349;
  const plotWidth = right - left;
  const supports = asset.supports || [];
  const visibleSupports = supports.filter(
    (level) => level.distancePct >= -22 || state.timeframe === '1Y'
  );
  const visibleResistances = (asset.resistances || []).filter(
    (level) => level.distancePct <= 14 || state.timeframe === '1Y'
  );
  const low = Math.min(
    ...bars.map((bar) => bar.low),
    ...visibleSupports.map((level) => level.price)
  );
  const high = Math.max(
    ...bars.map((bar) => bar.high),
    ...visibleResistances.map((level) => level.price)
  );
  const pad = (high - low || high * 0.05) * 0.055;
  const yMin = low - pad;
  const yMax = high + pad;
  const x = (index) => left + ((index + 0.5) / bars.length) * plotWidth;
  const y = (price) => top + ((yMax - price) / (yMax - yMin)) * (mainBottom - top);
  const candleWidth = Math.max(3, Math.min(10, (plotWidth / bars.length) * 0.58));
  const maxVolume = Math.max(...bars.map((bar) => bar.volume), 1);
  const grid = Array.from({ length: 5 }, (_, index) => {
    const price = yMin + ((yMax - yMin) * index) / 4;
    const yPos = y(price);
    return `<line class="chart-grid-line" x1="${left}" y1="${yPos}" x2="${right}" y2="${yPos}"/><text class="chart-axis-label" x="${left - 8}" y="${yPos + 3}" text-anchor="end">${asset.currency === 'KRW' ? Math.round(price / 1000) + 'K' : price >= 100 ? price.toFixed(0) : price.toFixed(2)}</text>`;
  }).join('');
  const dateIndexes = [0, Math.floor((bars.length - 1) * 0.25), Math.floor((bars.length - 1) * 0.5), Math.floor((bars.length - 1) * 0.75), bars.length - 1];
  const dateLabels = [...new Set(dateIndexes)]
    .map((index) => `<text class="chart-axis-label" x="${x(index)}" y="365" text-anchor="${index === 0 ? 'start' : index === bars.length - 1 ? 'end' : 'middle'}">${bars[index].date.slice(5)}</text>`)
    .join('');
  const candlesAndVolume = bars
    .map((bar, index) => {
      const up = bar.close >= bar.open;
      const color = up ? '#6fe1b1' : '#ff7971';
      const xPos = x(index);
      const bodyTop = y(Math.max(bar.open, bar.close));
      const bodyBottom = y(Math.min(bar.open, bar.close));
      const bodyHeight = Math.max(1.4, bodyBottom - bodyTop);
      const volHeight = Math.max(1.5, (bar.volume / maxVolume) * (volumeBottom - volumeTop));
      return `<g>
        <line x1="${xPos}" y1="${y(bar.high)}" x2="${xPos}" y2="${y(bar.low)}" stroke="${color}" stroke-width="1"/>
        <rect x="${(xPos - candleWidth / 2).toFixed(2)}" y="${bodyTop.toFixed(2)}" width="${candleWidth.toFixed(2)}" height="${bodyHeight.toFixed(2)}" rx=".6" fill="${up ? 'rgba(111,225,177,.78)' : 'rgba(255,121,113,.82)'}"/>
        <rect x="${(xPos - candleWidth / 2).toFixed(2)}" y="${(volumeBottom - volHeight).toFixed(2)}" width="${candleWidth.toFixed(2)}" height="${volHeight.toFixed(2)}" rx=".5" fill="${up ? 'rgba(111,225,177,.24)' : 'rgba(255,121,113,.25)'}"/>
      </g>`;
    })
    .join('');
  const maPath = (period, color) => {
    const points = bars
      .map((_, index) => {
        const value = movingAverage(allBars, start + index, period);
        return value === null ? null : `${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      })
      .filter(Boolean);
    if (points.length < 2) return '';
    return `<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`;
  };
  const supportLines = visibleSupports
    .map((level) => {
      const yPos = y(level.price);
      const color = level.strength === '强' ? '#6fe1b1' : level.strength === '中' ? '#d6b66f' : '#89a09a';
      return `<line class="chart-support-line" x1="${left}" y1="${yPos}" x2="${right}" y2="${yPos}" stroke="${color}" opacity=".76"/><rect x="${right - 65}" y="${yPos - 14}" width="65" height="13" rx="4" fill="#091411" opacity=".86"/><text class="chart-support-label" x="${right - 3}" y="${yPos - 4}" text-anchor="end" fill="${color}">${level.label} ${asset.currency === 'KRW' ? Math.round(level.price / 1000) + 'K' : level.price.toFixed(level.price >= 100 ? 0 : 2)}</text>`;
    })
    .join('');
  const current = allBars[allBars.length - 1].close;
  const currentY = y(current);
  const hits = bars
    .map(
      (_, index) =>
        `<rect class="chart-hit" data-chart-index="${index}" x="${left + (index / bars.length) * plotWidth}" y="${top}" width="${plotWidth / bars.length}" height="${volumeBottom - top}"/>`
    )
    .join('');
  state.chartSeries = bars.map((bar, index) => ({
    ...bar,
    changePct:
      index > 0 ? ((bar.close - bars[index - 1].close) / bars[index - 1].close) * 100 : 0
  }));
  return `
    <div class="chart-wrap">
      <svg class="price-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(asset.name)} ${state.timeframe} K线图">
        <defs>
          <linearGradient id="chart-fade-${asset.id}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="${asset.accent}" stop-opacity=".08"/>
            <stop offset="1" stop-color="${asset.accent}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <rect x="${left}" y="${top}" width="${plotWidth}" height="${mainBottom - top}" rx="8" fill="url(#chart-fade-${asset.id})"/>
        ${grid}
        <line x1="${left}" y1="${currentY}" x2="${right}" y2="${currentY}" stroke="${asset.accent}" stroke-width="1" opacity=".55"/>
        <circle cx="${x(bars.length - 1)}" cy="${currentY}" r="3.2" fill="${asset.accent}" stroke="#07100e" stroke-width="1.5"/>
        <rect x="${right - 72}" y="${currentY - 16}" width="72" height="14" rx="4" fill="#0a1613" stroke="rgba(255,255,255,.08)"/>
        <text class="chart-support-label" x="${right - 4}" y="${currentY - 6}" text-anchor="end" fill="${asset.accent}">LAST ${current >= 100 ? current.toFixed(2) : current.toFixed(2)}</text>
        ${supportLines}
        ${candlesAndVolume}
        ${maPath(20, '#e5c979')}
        ${maPath(50, '#80b7ff')}
        ${dateLabels}
        ${hits}
      </svg>
      <div class="chart-tooltip" role="status"></div>
    </div>`;
}

function renderSupportCards(asset) {
  const colors = ['#6fe1b1', '#d6b66f', '#88a49b'];
  return asset.supports
    .map(
      (level, index) => `
        <div class="support-card" style="--level-color:${colors[index] || colors[2]}">
          <div class="support-card-head">
            <span class="support-label">${level.label}</span>
            <span class="strength-badge">${esc(level.strength)}强度</span>
          </div>
          <div class="support-price">${fmtFullLevel(asset, level.price)}</div>
          <div class="support-meta">
            <span>距现价 ${fmtPct(level.distancePct)}</span>
            ${index === 0 ? '<span>第一支撑带</span>' : ''}
          </div>
          <div class="support-basis">${esc(level.basis)}</div>
        </div>`
    )
    .join('');
}

function renderListedAnalysis(asset) {
  return `
    ${renderMetrics(asset)}
    <div class="chart-toolbar">
      <div class="chart-legend">
        <span class="legend-item"><i class="legend-line ma20"></i>MA20</span>
        <span class="legend-item"><i class="legend-line ma50"></i>MA50</span>
        <span class="legend-item"><i class="legend-line support"></i>支撑位</span>
        <span class="legend-item">${asset.currency} · 日线</span>
      </div>
      <div class="timeframe-tabs">
        ${Object.keys(timeframeBars)
          .map(
            (label) =>
              `<button data-timeframe="${label}" class="${state.timeframe === label ? 'active' : ''}">${label}</button>`
          )
          .join('')}
      </div>
    </div>
    ${renderPriceChart(asset)}
    <div class="support-section">
      <div class="subsection-head">
        <h3>股价支撑结构</h3>
        <span class="subsection-note">由近 260 个交易日自动聚类 · 非预测</span>
      </div>
      <div class="support-grid">${renderSupportCards(asset)}</div>
    </div>
    <div class="signal-explanation">
      ${icon('spark', 16)}
      <p>${esc(asset.signal.explanation)}</p>
      <div class="rr-box">
        <span>最近压力 / 风险收益比</span>
        <strong>${asset.nearestResistance ? fmtLevel(asset, asset.nearestResistance.price) : '—'} · ${asset.rewardRisk ? `${fmtNumber(asset.rewardRisk, 2)}×` : '—'}</strong>
      </div>
    </div>`;
}

function frameworkItems(assetId) {
  if (assetId === 'anthropic') {
    return [
      ['01', '模型与产品节奏', '关注新模型发布、企业级采用与开发者生态变化。'],
      ['02', '收入与融资', '跟踪商业化进展、估值变化与算力资本开支。'],
      ['03', '算力与监管', '关注云合作、芯片供应及前沿 AI 监管事件。']
    ];
  }
  return [
    ['01', '发射与产品节奏', '关注 Starship、猎鹰火箭发射频次与关键测试节点。'],
    ['02', 'Starlink 商业化', '跟踪用户增长、航空海事合同与网络服务收入线索。'],
    ['03', '合同与流动性', '关注政府/商业合同、融资及二级市场估值消息。']
  ];
}

function renderPrivateAnalysis(asset) {
  const recent = asset.news.slice(0, 18).reverse();
  const pulseBars =
    recent.length > 0
      ? recent
          .map((article) => {
            const magnitude = Math.max(0.16, Math.abs(article.sentimentScore || 0));
            const height = Math.round(14 + magnitude * 70);
            const color = sentimentMeta[article.sentiment].color;
            return `<span class="event-bar" style="--event-height:${height}px;--event-color:${color}" title="${esc(article.title)} · ${sentimentMeta[article.sentiment].label}"></span>`;
          })
          .join('')
      : Array.from({ length: 14 }, () => `<span class="event-bar" style="--event-height:10px;--event-color:#52635e"></span>`).join('');
  return `
    <div class="private-view">
      <div class="private-hero">
        <div class="private-identity">
          <div class="micro-label">Private Company · Event Driven</div>
          <div class="private-no-price">无公开股价<span>NO PUBLIC MARKET PRICE</span></div>
          <p>${esc(asset.englishName)} 尚未公开上市，因此没有可验证的交易所报价、K 线或技术支撑位。下方方向仅由近期新闻事件情绪生成。</p>
        </div>
        <div class="private-pulse">
          <div class="panel-heading">
            <h3 style="margin:0;font-size:13px;font-weight:620">事件情绪脉冲</h3>
            <span class="panel-kicker">Recent ${recent.length} articles</span>
          </div>
          <div class="event-chart">${pulseBars}</div>
          <div class="private-stats">
            <div class="private-stat"><span>事件面得分</span><strong class="${asset.signal.score > 0 ? 'positive-text' : asset.signal.score < 0 ? 'negative-text' : 'muted-text'}">${signedScore(asset.signal.score)}</strong></div>
            <div class="private-stat"><span>利好 / 利空</span><strong><span class="positive-text">${asset.newsCounts.bullish}</span> / <span class="negative-text">${asset.newsCounts.bearish}</span></strong></div>
            <div class="private-stat"><span>信号强度</span><strong>${esc(asset.signal.strength)}</strong></div>
          </div>
        </div>
      </div>
      <div class="support-section">
        <div class="subsection-head">
          <h3>私募观察框架</h3>
          <span class="subsection-note">以下为跟踪维度，不是价格位</span>
        </div>
        <div class="private-framework">
          ${frameworkItems(asset.id)
            .map(
              ([number, title, copy]) => `
                <div class="framework-card">
                  <span class="framework-num">${number}</span>
                  <div><strong>${title}</strong><p>${copy}</p></div>
                </div>`
            )
            .join('')}
        </div>
      </div>
      <div class="private-disclaimer">${icon('info', 15)}<span>${esc(asset.signal.explanation)}</span></div>
    </div>`;
}

function renderAnalysisPanel(asset) {
  const isPrivate = !asset.listed;
  const quote = asset.quote;
  const headerRight = isPrivate
    ? `<div class="selected-quote-right">${directionPill(asset.signal.direction)}<div class="selected-change muted-text" style="margin-top:7px">事件面 ${signedScore(asset.signal.score)}</div></div>`
    : `<div class="selected-quote-right">
         <div class="selected-price">${fmtPrice(asset, quote?.price)}</div>
         <div class="selected-change ${changeClass(quote?.changePct)}">${deltaLabel(quote?.change)} · ${fmtPct(quote?.changePct)}</div>
       </div>`;
  return `
    <article class="panel analysis-panel" id="analysis" style="--asset-accent:${asset.accent}">
      <div class="analysis-head">
        <div class="selected-identity">
          <div class="selected-symbol">${esc(isPrivate ? 'PVT' : asset.ticker.replace('.KS', ''))}</div>
          <div>
            <div class="selected-title-row">
              <h2 class="selected-title">${esc(asset.name)}</h2>
              <span class="selected-code">${esc(isPrivate ? asset.englishName : `${asset.market}: ${asset.ticker}`)}</span>
              <span class="tag accent">${esc(asset.theme)}</span>
              <span class="tag">${esc(asset.marketLabel)}</span>
            </div>
            <div class="selected-subline">
              ${isPrivate ? '<span>私募观察 · 无公开交易价格</span>' : `<span>${esc(quote?.timestamp || '等待报价')}</span><span>·</span><span>${esc(asset.status?.label || '')}</span><span>·</span><span>${esc(quote?.source || '公开行情')}</span>`}
            </div>
          </div>
        </div>
        ${headerRight}
      </div>
      <div class="analysis-body">
        ${isPrivate ? renderPrivateAnalysis(asset) : renderListedAnalysis(asset)}
      </div>
    </article>`;
}

function filteredArticles() {
  let articles = state.data.articles;
  if (state.feedScope === 'selected') {
    articles = articles.filter((article) => article.assetIds.includes(state.selectedId));
  }
  if (state.sentiment !== 'all') {
    articles = articles.filter((article) => article.sentiment === state.sentiment);
  }
  return articles;
}

function renderNewsCard(article) {
  const sentiment = sentimentMeta[article.sentiment] || sentimentMeta.neutral;
  const displayTitle = article.titleZh || article.title;
  const displaySummary = article.summaryZh || article.summary;
  const tags = article.assetIds
    .map((id) => assetById(id))
    .filter(Boolean)
    .slice(0, 4)
    .map((asset) => `<span class="news-tag">${esc(asset.name)}</span>`)
    .join('');
  const summary =
    displaySummary && displaySummary.toLowerCase() !== displayTitle.toLowerCase()
      ? `<p class="news-summary">${esc(displaySummary)}</p>`
      : '';
  return `
    <a class="news-card" href="${esc(article.url)}" target="_blank" rel="noopener noreferrer" style="--news-color:${sentiment.color}">
      <div class="news-meta">
        <div class="news-meta-left">
          <span class="sentiment-pill ${article.sentiment}">${sentiment.label}</span>
          <span class="source-mark ${article.sourceType === 'marketwatch' ? 'marketwatch' : ''}">${article.source === 'CNBC' ? 'C' : 'M'}</span>
          <span class="source-name">${esc(article.source)} · ${esc(article.section || 'Markets')}</span>
          ${article.titleZh ? '<span class="translation-mark">中文翻译</span>' : '<span class="original-mark">英文原文</span>'}
        </div>
        <span class="news-time">${timeAgo(article.publishedAt)}</span>
      </div>
      <h3 class="news-title">${esc(displayTitle)}</h3>
      ${summary}
      <div class="news-reason">${icon('spark', 12)}<span>信号解读：${esc(article.sentimentReason)}。</span></div>
      <div class="news-tags">
        ${tags}
        ${article.digest ? '<span class="news-tag news-digest">综合快讯</span>' : ''}
        <span class="news-open">查看原文 ${icon('external', 11)}</span>
      </div>
    </a>`;
}

function renderFeedPanel() {
  const asset = selectedAsset();
  const articles = filteredArticles();
  const archive = state.data.meta.intelArchive;
  const archiveLabel = archive?.scheduleLabel || '每天 08:15（北京时间）';
  const filters = [
    ['all', '全部'],
    ['bullish', '利好'],
    ['bearish', '利空'],
    ['neutral', '中性']
  ];
  return `
    <aside class="panel feed-panel" id="intelligence">
      <div class="feed-head">
        <div class="feed-heading-row">
          <div>
            <div class="micro-label">Live + Daily Archive · ${esc(archiveLabel)}</div>
            <h2 style="margin:5px 0 0;font-size:17px;font-weight:630;letter-spacing:-.025em">实时情报流</h2>
          </div>
          <span class="feed-count"><i></i>${state.data.articles.length} 条去重</span>
        </div>
        <div class="feed-controls">
          <div class="segment-tabs">
            <button data-feed-scope="all" class="${state.feedScope === 'all' ? 'active' : ''}">全部情报</button>
            <button data-feed-scope="selected" class="${state.feedScope === 'selected' ? 'active' : ''}">当前：${esc(asset.name)}</button>
          </div>
          <div class="filter-row">
            ${filters
              .map(
                ([value, label]) =>
                  `<button class="filter-chip ${state.sentiment === value ? 'active' : ''}" data-sentiment="${value}">${label}</button>`
              )
              .join('')}
            <span class="filter-chip" style="pointer-events:none;border-style:dashed">${articles.length} 条</span>
          </div>
        </div>
      </div>
      <div class="feed-list">
        ${
          articles.length
            ? articles.map(renderNewsCard).join('')
            : `<div class="empty-state"><strong>当前筛选下没有资讯</strong><span>切换“全部情报”或情绪标签查看。</span></div>`
        }
      </div>
    </aside>`;
}

function renderMatrix() {
  return `
    <section class="section-block" id="watchlist">
      <div class="section-heading">
        <div class="section-heading-left">
          <h2>观察矩阵</h2>
          <span class="section-count">同口径比较方向、信号分与第一支撑</span>
        </div>
      </div>
      <div class="panel matrix-panel">
        <div class="matrix-scroll">
          <table class="matrix-table">
            <thead>
              <tr>
                <th>标的</th>
                <th>市场 / 主题</th>
                <th>最新价</th>
                <th>日涨跌</th>
                <th>方向</th>
                <th>综合信号分</th>
                <th>第一支撑 S1</th>
                <th>风险收益比</th>
              </tr>
            </thead>
            <tbody>
              ${state.data.assets
                .map((asset) => {
                  const signalColor = directionMeta[asset.signal.direction].color;
                  const marker = clamp(50 + asset.signal.score / 2, 2, 98);
                  return `
                    <tr data-select-asset="${asset.id}" data-source="matrix" class="${asset.id === state.selectedId ? 'selected' : ''}" style="--asset-accent:${asset.accent};--signal-color:${signalColor}">
                      <td>
                        <div class="matrix-asset">
                          <i class="matrix-dot"></i>
                          <div><strong>${esc(asset.name)}</strong><span>${esc(asset.ticker === 'PRIVATE' ? 'PRIVATE' : asset.ticker)}</span></div>
                        </div>
                      </td>
                      <td><span class="tag">${esc(asset.marketLabel)}</span><span class="muted-text" style="margin-left:6px;font-size:9px">${esc(asset.theme)}</span></td>
                      <td class="matrix-number">${asset.listed ? fmtPrice(asset, asset.quote?.price) : '<span class="muted-text">未上市</span>'}</td>
                      <td class="matrix-number ${asset.listed ? changeClass(asset.quote?.changePct) : 'muted-text'}">${asset.listed ? fmtPct(asset.quote?.changePct) : '—'}</td>
                      <td>${directionPill(asset.signal.direction)}</td>
                      <td>
                        <div class="matrix-signal">
                          <span class="signal-track"><i class="signal-marker" style="left:${marker}%"></i></span>
                          <em>${signedScore(asset.signal.score)} · ${esc(asset.signal.strength)}</em>
                        </div>
                      </td>
                      <td class="matrix-number">${asset.nearestSupport ? `${fmtFullLevel(asset, asset.nearestSupport.price)} <span class="negative-text">(${fmtPct(asset.nearestSupport.distancePct)})</span>` : '<span class="muted-text">无公开支撑位</span>'}</td>
                      <td class="matrix-number">${asset.rewardRisk ? `${fmtNumber(asset.rewardRisk, 2)}×` : '<span class="muted-text">—</span>'}</td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </section>`;
}

function renderMethodology() {
  const methods = [
    ['01', 'wave', '实时行情与资讯', '公开行情每 30 秒轮询，CNBC 与 MarketWatch 资讯按标题和摘要去重。新闻通过方向性短语、词频权重和发布时间衰减计算情绪。', 'CNBC · MarketWatch · Tencent · Naver'],
    ['02', 'target', '支撑结构识别', '在近 260 个交易日里提取局部摆动低点、阶段低点、20/50/120 日均线，再以 ATR 波动区间聚类，保留距离现价最近的三个有效支撑。', 'S1 最近 · S2 中枢 · S3 深层'],
    ['03', 'shield', '方向信号合成', '7 个上市标的统一按“技术趋势 58% + 资讯情绪 42%”合成；无近期独立新闻时退化为纯技术分，所有价格和支撑位均采用公开交易口径。', '±16 分界 · ±46 强信号']
  ];
  return `
    <section class="section-block" id="methodology">
      <div class="section-heading">
        <div class="section-heading-left">
          <h2>方法与数据口径</h2>
          <span class="section-count">让每个方向都有迹可循</span>
        </div>
      </div>
      <div class="method-grid">
        ${methods
          .map(
            ([number, symbol, title, copy, code]) => `
              <div class="method-card">
                <div class="method-top">
                  <span class="method-number">${number}</span>
                  <span class="method-icon">${icon(symbol, 16)}</span>
                </div>
                <h3>${title}</h3>
                <p>${copy}</p>
                <code>${code}</code>
              </div>`
          )
          .join('')}
      </div>
    </section>`;
}

function renderFooter() {
  const meta = state.data.meta;
  return `
    <footer class="footer">
      <div>
        <strong>数据来源：</strong>${esc((meta.dataSources || []).join(' · '))}。公开行情可能延迟，不能替代交易所或持牌数据商实时行情。
        <br/><strong>重要提示：</strong>方向判断与支撑位均由公开数据和规则模型自动生成，仅供信息研究，不构成投资建议、收益承诺或交易指令。Anthropic（ANT）与 SpaceX（SPCX）按纳斯达克公开交易行情计算；上市时间较短的新股支撑结构会随交易日增加逐步稳定。
      </div>
      <div class="footer-right">PULSE/07 · ${esc((meta.refreshedAt || '').slice(0, 10))}<br/>DIAGNOSTIC INTELLIGENCE</div>
    </footer>`;
}

function renderApp() {
  const { data, selectedId } = state;
  if (!data) {
    if (!state.error) return;
    return `<div class="boot-screen"><div><strong style="color:var(--text)">数据连接失败</strong><p>${esc(state.error)}</p><button class="refresh-btn" data-refresh style="margin:12px auto 0;position:relative">${icon('refresh', 15)}<span>重试连接</span></button></div></div>`;
  }
  const asset = selectedAsset();
  document.querySelector('#app').innerHTML = `
    <div class="app-shell">
    ${renderSidebar()}
    ${renderMobileTopbar()}
    <main class="main">
      <div class="content-wrap">
        ${renderHeader()}
        ${data.meta.degraded ? `<div class="degraded-banner"><span><strong>当前显示离线快照。</strong> 实时源暂时不可用，稍后会自动重试。${data.meta.degradedReason ? `原因：${esc(data.meta.degradedReason)}` : ''}</span><span class="tag">降级模式</span></div>` : ''}
        ${renderHero()}
        ${renderAssetStrip()}
        <section class="section-block">
          <div class="workspace-grid">
            ${renderAnalysisPanel(asset)}
            ${renderFeedPanel()}
          </div>
        </section>
        ${renderMatrix()}
        ${renderMethodology()}
        ${renderFooter()}
      </div>
    </main>
    </div>`;
  document.body.dataset.ready = '1';
}

function showChartTooltip(event) {
  const hit = event.target.closest?.('.chart-hit');
  if (!hit) return;
  const wrap = hit.closest('.chart-wrap');
  const tooltip = wrap?.querySelector('.chart-tooltip');
  const item = state.chartSeries[Number(hit.dataset.chartIndex)];
  if (!tooltip || !item) return;
  const asset = selectedAsset();
  tooltip.innerHTML = `
    <div class="chart-tooltip-date">${esc(item.date)}</div>
    <div class="chart-tooltip-grid">
      <span>开盘</span><strong>${fmtPrice(asset, item.open)}</strong>
      <span>最高</span><strong>${fmtPrice(asset, item.high)}</strong>
      <span>最低</span><strong>${fmtPrice(asset, item.low)}</strong>
      <span>收盘</span><strong class="${changeClass(item.changePct)}">${fmtPrice(asset, item.close)}</strong>
      <span>涨跌</span><strong class="${changeClass(item.changePct)}">${fmtPct(item.changePct)}</strong>
      <span>成交量</span><strong>${formatCompact(item.volume)}</strong>
    </div>`;
  tooltip.classList.add('visible');
  const rect = wrap.getBoundingClientRect();
  const localX = event.clientX - rect.left;
  tooltip.style.left = `${clamp(localX + 14, 8, Math.max(8, rect.width - 158))}px`;
}

function hideChartTooltip(event) {
  const hit = event.target.closest?.('.chart-hit');
  if (!hit) return;
  const related = event.relatedTarget?.closest?.('.chart-hit');
  if (related === hit) return;
  hit.closest('.chart-wrap')?.querySelector('.chart-tooltip')?.classList.remove('visible');
}

function applyDashboard(data) {
  state.data = data;
  if (!data.assets.some((asset) => asset.id === state.selectedId)) {
    state.selectedId = data.assets[0]?.id || 'micron';
  }
  state.nextRefreshAt = Date.now() + (data.meta.refreshSeconds || 30) * 1000;
}

async function loadStaticDashboard(force = false) {
  const fallback = window.__PULSE_STATIC_DATA__;
  if (!fallback) {
    state.error = '静态数据快照未加载';
    renderApp();
    return;
  }
  const request = async (forceRefresh) => {
    if (!state.staticAdapterPromise) {
      state.staticAdapterPromise = import('./live-adapter.js');
    }
    const adapter = await state.staticAdapterPromise;
    return adapter.refreshStaticDashboard(state.data || fallback, { force: forceRefresh });
  };

  if (!state.data && !force) {
    applyDashboard(JSON.parse(JSON.stringify(fallback)));
    state.error = null;
    renderApp();
  } else if (state.staticRefreshPending && !force) {
    return state.staticRefreshPending;
  } else {
    state.refreshing = force;
    if (force && state.data) renderApp();
  }
  const pending = request(force)
    .then((data) => {
      applyDashboard(data);
      state.error = null;
    })
    .catch((error) => {
      if (!state.data) state.error = error.message || '无法连接公开数据源';
    })
    .finally(() => {
      state.refreshing = false;
      state.staticRefreshPending = null;
      renderApp();
    });
  state.staticRefreshPending = pending;
  return pending;
}

async function loadDashboard(force = false) {
  if (STATIC_MODE) return loadStaticDashboard(force);
  if (state.refreshing) return;
  state.refreshing = true;
  state.error = null;
  if (state.data) renderApp();
  try {
    const response = await fetch(`/api/dashboard${force ? '?refresh=1' : ''}`, {
      cache: 'no-store'
    });
    if (!response.ok) throw new Error(`服务返回 ${response.status}`);
    const data = await response.json();
    applyDashboard(data);
  } catch (error) {
    state.error = error.message || '无法连接数据服务';
  } finally {
    state.refreshing = false;
    renderApp();
  }
}

function updateCountdown() {
  const seconds = Math.max(0, Math.ceil((state.nextRefreshAt - Date.now()) / 1000));
  document.querySelectorAll('[data-countdown]').forEach((element) => {
    element.textContent = `${seconds}s`;
  });
  if (seconds <= 0 && !state.refreshing) {
    state.nextRefreshAt = Date.now() + 30 * 1000;
    loadDashboard(false);
  }
}

document.querySelector('#app').addEventListener('click', (event) => {
  const selectTarget = event.target.closest('[data-select-asset]');
  if (selectTarget) {
    state.selectedId = selectTarget.dataset.selectAsset;
    syncUrl();
    renderApp();
    if (selectTarget.dataset.source === 'matrix') {
      document.getElementById('analysis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }
  const navTarget = event.target.closest('[data-nav]');
  if (navTarget) {
    const section = document.getElementById(navTarget.dataset.nav);
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.querySelectorAll('.side-nav button').forEach((button) => {
      button.classList.toggle('active', button.dataset.nav === navTarget.dataset.nav);
    });
    return;
  }
  const timeframeTarget = event.target.closest('[data-timeframe]');
  if (timeframeTarget) {
    state.timeframe = timeframeTarget.dataset.timeframe;
    syncUrl();
    renderApp();
    return;
  }
  const scopeTarget = event.target.closest('[data-feed-scope]');
  if (scopeTarget) {
    state.feedScope = scopeTarget.dataset.feedScope;
    syncUrl();
    renderApp();
    return;
  }
  const sentimentTarget = event.target.closest('[data-sentiment]');
  if (sentimentTarget) {
    state.sentiment = sentimentTarget.dataset.sentiment;
    syncUrl();
    renderApp();
    return;
  }
  if (event.target.closest('[data-refresh]')) {
    loadDashboard(true);
  }
});

document.querySelector('#app').addEventListener('mouseover', showChartTooltip);
document.querySelector('#app').addEventListener('mouseout', hideChartTooltip);

renderApp();
loadDashboard(false);
setInterval(updateCountdown, 1000);
