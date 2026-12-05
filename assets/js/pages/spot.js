// 已查證景點頁 spot.html?id=<資料庫片段 id>：顯示資料庫裡這個景點的查證資料（簡介、看點、實用資訊、來源、資料日期）。
// 沒有資料的欄位不顯示；營業時間與費用一律提醒行前再向官方確認；想問更多去 AI 旅遊助手。
import { html, raw } from '../util.js';
import { loadDataset } from '../dataset.js';
import { PLACE_TYPES } from '../collect.js';
import { splitRegion } from '../areas.js';
import { spotView } from '../spot.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };

async function init() {
  const id = new URLSearchParams(location.search).get('id') || '';
  let index;
  try { index = await loadDataset(); } catch (e) {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`);
  }
  const chunk = index.chunks.find((c) => c.id === id && PLACE_TYPES.has(c.type));
  if (!chunk) {
    return set(app, html`<a class="back" href="./trip.html#db">← 回景點收藏</a>
      <section class="panel"><h2>找不到這個景點</h2><p>目前使用的旅遊資料庫沒有「${id}」，可能是資料庫換了版本。可以到「景點收藏」的「資料庫已查證」頁籤重新找。</p></section>`);
  }
  const v = spotView(chunk);
  document.title = `${v.title} — WanderNote`;
  const { pref, area } = splitRegion(v.region);
  const q = `${v.title}有什麼特色？`;
  set(app, html`<a class="back" href="./trip.html#db">← 回景點收藏</a>
    <section class="plan-head"><h1>${v.title}</h1>
      <div class="tags"><span class="badge badge-ok">已查證</span>${pref || area ? html`<span class="small">${[pref, area].filter(Boolean).join('・')}</span>` : ''}${v.date ? html`<span class="small">資料日期 ${v.date}</span>` : ''}</div></section>
    ${v.summary ? html`<section class="panel"><p>${raw(v.summary)}</p></section>` : ''}
    <section class="panel"><h2>基本資料</h2>
      ${v.facts.length ? html`<dl class="spot-facts">${v.facts.map(([k, val]) => html`<dt>${k}</dt><dd>${raw(val)}</dd>`)}</dl>` : ''}
      <p><a class="btn btn-ghost btn-sm" href="${v.mapUrl}" target="_blank" rel="noopener noreferrer">🗺 在 Google 地圖開啟</a></p>
      <p class="small">營業時間、費用可能會變，行前請再向官方確認。</p></section>
    ${v.sections.map((s) => html`<section class="panel"><h2>${s.name}</h2>${s.blocks.map((b) => b.ul
      ? html`<ul>${b.ul.map((x) => html`<li>${raw(x)}</li>`)}</ul>` : html`<p>${raw(b.p)}</p>`)}</section>`)}
    ${v.sources.length ? html`<section class="panel"><h2>資料來源</h2>
      <ul>${v.sources.map((s) => html`<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name}</a></li>`)}</ul></section>` : ''}
    <p class="actions"><a class="btn btn-primary" href="./chat.html?q=${encodeURIComponent(q)}">問問 AI 旅遊助手</a></p>`);
}

init();
