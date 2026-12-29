# PULSE/07 · 美股与前沿科技情报终端

一个可直接运行的美股分析可视化页面，观察范围包括：

线上地址：<https://jrtry.github.io/pulse-07-stock-radar/>

- 美股：美光科技 `MU`、闪迪 `SNDK`、英伟达 `NVDA`、Anthropic `ANT`、SpaceX `SPCX`、特斯拉 `TSLA`
- 韩股：SK 海力士 `000660.KS`

## 运行

项目零第三方依赖，Node.js 14.18+ 可直接启动：

```bash
npm run dev
```

打开 `http://localhost:4173`。

也可以跳过 npm：

```bash
node server/index.mjs
```

## 已实现

- 公开行情、日线 K 线、20/50 日均线、成交量和技术指标
- 自动识别 S1 / S2 / S3 三个股价支撑位，并显示依据、强度和距现价空间
- CNBC 与 MarketWatch 资讯聚合、去重、利好/利空/中性分类和中文信号解读
- 技术趋势与资讯情绪加权后的偏多 / 偏空 / 中性方向
- 30 秒自动轮询、手动刷新、离线快照降级
- GitHub Actions 每天北京时间 08:15 自动采集资讯并按日期归档
- 自动将英文标题和摘要翻译为中文，保留英文原文链接
- 标的切换、1M/3M/6M/1Y 周期切换、新闻范围及情绪筛选
- 桌面端与移动端响应式布局
- 支持 URL 深链，例如 `/?asset=anthropic&scope=selected`

## 数据口径

- 美股与韩股盘中报价：腾讯证券公开行情
- 韩国日线：Naver Finance
- 资讯：CNBC Search、MarketWatch RSS
- 中文翻译：优先 Google Translate，自动回退至 MyMemory
- 方向信号：7 个上市标的统一使用“技术趋势 58% + 资讯情绪 42%”
- 支撑位：近 260 个交易日摆动低点、阶段低点、20/50/120 日均线和 ATR 聚类

公开行情可能延迟。页面中的方向和支撑位由规则模型自动生成，仅供信息研究，不构成投资建议。

## 目录

```text
server/       零依赖数据服务、分析算法和离线快照
src/          前端交互与样式
scripts/      每日采集、自动翻译、快照生成和完整性检查
docs/intel/   每日中文资讯归档和最新历史索引
.github/      每日定时采集与 Pages 自动部署工作流
preview-*.png 桌面端与移动端预览
```
