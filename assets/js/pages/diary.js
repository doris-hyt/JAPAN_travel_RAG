// 旅行足跡（2026-11-30）：一趟行程裡去的每個地點一張卡，去過就蓋章、打星星。
// 資料只存在這個瀏覽器（localStorage，store.js 的 stamps），不上傳。
import { html } from '../util.js';
import { loadDataset } from '../dataset.js';
import { listTrips } from '../chat.js';
import { getStamps, setStamp, clearStamps } from '../store.js';
import { stampDays, cleanRec, progress, shortDate, onlyWithImages } from '../diary.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const S = { index: null, trips: [], tripId: null, days: [], recs: {}, images: {} };
const IMAGES_URL = new URL('../../../data/spot-images.json', import.meta.url);
const today = () => new Date().toLocaleDateString('sv');

async function init() {
  try { S.index = await loadDataset(); } catch (e) { return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`); }
  try { const r = await fetch(IMAGES_URL); S.images = r.ok ? await r.json() : {}; } catch { S.images = {}; }   // 沒有這個檔就全部顯示
  S.trips = listTrips(S.index);
  if (!S.trips.length) return set(app, html`<section class="panel"><h2>還沒有行程</h2><p>旅行足跡要有一趟行程才能用。到 <a href="./settings.html#db">設定</a> 匯入行程包，或看看 <a href="./itinerary.html">旅遊行程</a>。</p></section>`);
  const want = new URLSearchParams(location.search).get('trip');
  select(S.trips.some((t) => t.id === want) ? want : S.trips[0].id);
}

function select(id) {
  S.tripId = id;
  S.days = onlyWithImages(stampDays(S.index, id), S.images);
  S.recs = getStamps(id);
  render();
}

const rec = (name) => cleanRec(S.recs[name]);
function save(name, patch) {
  const next = cleanRec({ ...rec(name), ...patch });
  S.recs[name] = next;
  if (!setStamp(S.tripId, name, next)) alert('這個瀏覽器存不下（可能是無痕模式或空間滿了），重新整理後打卡紀錄會不見。');
}

function cardHtml(it) {
  const r = rec(it.name);
  return html`<article class="stamp-card ${r.done ? 'done' : ''}">
    <div class="stamp-art stamp-${it.type}" ${S.images[it.name] ? '' : 'aria-hidden="true"'}>
      ${S.images[it.name] ? html`<img class="stamp-img" src="${S.images[it.name].file}" alt="${S.images[it.name].alt || it.name}" loading="lazy">` : html`<span class="stamp-icon" aria-hidden="true">${it.icon}</span>`}
      ${r.done ? html`<span class="stamp-seal"><b>去過</b><small>${shortDate(r.done)}</small></span>` : ''}</div>
    <h3>${it.name}</h3>
    <p class="small">${it.label}${it.region ? `・${it.region}` : ''}</p>
    ${r.done ? html`
      <p class="small stars-label">我的評分</p>
      <div class="stars" role="group" aria-label="打分數">${[1, 2, 3, 4, 5].map((n) => html`<button type="button" class="star ${n <= r.rating ? 'on' : ''}" data-act="rate" data-name="${it.name}" data-n="${n}" aria-label="${n} 星" aria-pressed="${n === r.rating}">★</button>`)}</div>
      <button type="button" class="text-btn" data-act="unstamp" data-name="${it.name}">取消蓋章</button>`
    : html`<button type="button" class="btn btn-primary btn-sm" data-act="stamp" data-name="${it.name}">蓋章：我來過了</button>`}
  </article>`;
}

function render() {
  const { done, total } = progress(S.days, S.recs);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const trip = S.trips.find((t) => t.id === S.tripId);
  set(app, html`
    <section class="plan-head"><h1>旅行足跡</h1>
      <p class="small">去過一個地方就蓋一個章，打個星星評分。資料只存在這個瀏覽器，不會上傳。</p></section>
    ${S.trips.length > 1 ? html`<div class="picker-chips" role="group" aria-label="選行程">${S.trips.map((t) => html`<button type="button" class="${t.id === S.tripId ? 'on' : ''}" data-act="trip" data-id="${t.id}">${t.name}</button>`)}</div>` : ''}
    <section class="panel stamp-progress">
      <h2>${trip?.name || ''}</h2>
      <p>已蓋 <strong>${done}</strong> / ${total} 個章${total && done === total ? html` <span class="badge badge-ok">全部集滿 🎉</span>` : ''}</p>
      <div class="meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
      ${done ? html`<button type="button" class="text-btn" data-act="clear">清除這趟的全部打卡</button>` : ''}
    </section>
    ${S.days.length ? S.days.map((d) => html`<section class="stamp-day"><h2><span class="badge badge-type">Day ${d.day}</span> ${d.heading}</h2>
      <div class="stamp-grid">${d.items.map(cardHtml)}</div></section>`)
      : html`<section class="panel"><p>這趟行程的時刻表裡，沒有收藏庫有資料的景點可以打卡。</p></section>`}`);
}

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, name, id, n } = b.dataset;
  if (act === 'trip') return select(id);
  if (act === 'stamp') save(name, { done: today() });
  else if (act === 'unstamp') save(name, { done: '' });
  else if (act === 'rate') save(name, { rating: rec(name).rating === Number(n) ? 0 : Number(n) });   // 再點同一顆星＝取消分數
  else if (act === 'clear') { if (!window.confirm('清除這趟行程的全部打卡紀錄？這個動作不能復原。')) return; clearStamps(S.tripId); S.recs = {}; }
  else return;
  render();
});
init();
