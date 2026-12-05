// 旅遊行程頁（2026-11-23 起分兩層）：
//   itinerary.html                         行程列表：內建資料與每一份匯入資料庫裡的行程
//   itinerary.html?trip=<id>&db=<id>#day2  某趟行程：頁籤切換總覽與每一天（db 沒給就用使用中的資料庫）
// 打開某趟行程先看到「封面」（像一本手冊的封面頁，2026-11-30 起），按「翻開手冊」才是總覽與每一天；沒有封面圖的行程直接看總覽。
// 時刻表與說明直接取自收藏庫的行程頁（不經過 AI）。
// 問答統一在「AI 旅遊助手」（2026-11-23 起）：這頁的按鈕帶著行程與天數連過去（chat.html?trip=…&day=…），那邊會針對這天回答。
import { html, raw, esc } from '../util.js';
import { loadDataset, allTrips, tripCover } from '../dataset.js';
import { tripDays, tripRows, listTrips } from '../chat.js';
import { tableHtml, rowDetailHtml, sourceLine } from '../chatview.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };

// sel：時刻表選了第幾列（旁邊顯示說明）
// n：-1＝封面、0＝總覽、1…＝第幾天；cover：封面圖網址（沒有就是 null，圖讀不到時 render 會設成 null）
const S = { days: [], n: 0, spots: new Set(), sel: null, cover: null };

const params = new URLSearchParams(location.search);

async function init() {
  const tripId = params.get('trip');
  if (!tripId) return renderList();
  let index;
  try {
    index = await loadDataset();
    S.index = index;
  } catch (e) {
    return set(app, html`<p><a href="./itinerary.html">← 所有行程</a></p><section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`);
  }
  S.tripId = tripId;
  S.trip = listTrips(index).find((t) => t.id === tripId);
  S.days = S.trip ? tripDays(index, tripId) : [];
  if (!S.days.length) return set(app, html`<p><a href="./itinerary.html">← 所有行程</a></p><section class="panel"><h2>這份資料庫裡找不到這趟行程</h2><p>可能已經刪除或換了資料庫。</p></section>`);
  // 時刻表裡可以點的地點：收藏庫有資料的景點、餐廳、咖啡廳（車站不算）
  S.spots = new Set(index.chunks.filter((c) => ['spot', 'restaurant', 'cafe', 'event'].includes(c.type)).map((c) => c.title));
  S.cover = await tripCover(tripId);
  S.coverOk = await imageLoads(S.cover);
  S.n = dayFromHash();
  render();
}

// 封面圖真的讀得到才當封面頁（沒附圖就不要出現一個空白的封面）
const imageLoads = (url) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(true); im.onerror = () => ok(false); im.src = url; });

function dayFromHash() {
  const m = location.hash.match(/^#(day([1-9])|overview|cover)$/);
  if (!m) return S.coverOk ? -1 : 0;   // 沒有指定：有封面就從封面開始
  if (m[1] === 'cover') return S.coverOk ? -1 : 0;
  const n = Number(m[2] || 0);
  return S.days.some((d) => d.n === n) ? n : 0;
}

// **粗體** → <strong>：先跳脫再取代，不會放進資料裡的 HTML
const rich = (s) => raw(esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));

function blocksHtml(blocks) {
  const out = [];
  let list = [];
  const flush = () => { if (list.length) { out.push(html`<ul>${list.map((t) => html`<li>${rich(t)}</li>`)}</ul>`); list = []; } };
  for (const b of blocks) {
    if (b.type === 'li') { list.push(b.text); continue; }
    flush();
    out.push(b.type === 'h' ? html`<h3>${b.text}</h3>` : html`<p>${rich(b.text)}</p>`);
  }
  flush();
  return out;
}

// 總覽只放「每天去哪、幾點到幾點」，點了切到那天。前言、注意事項、星期幾、備案不在畫面顯示
// （使用者決定，2026-11-23）：它們仍在收藏庫與檢索索引裡，問 AI 旅遊助手「哪幾天最累」「星期幾有影響嗎」照樣答得出來。
// 每天的「今晚住宿」：取自行程頁的「- 今晚住宿：新宿、東京（換旅館：A → B）」，沒有這行就沒有
function stayOf(d) {
  const b = (d.blocks || []).find((x) => x.type === 'li' && /^今晚住宿：/.test(x.text));
  if (!b) return null;
  const m = b.text.replace(/^今晚住宿：/, '').match(/^(.*?)(?:（換旅館：(.+?)）)?$/);
  return { text: b.text, name: m[1], move: m[2] || '' };
}

function overviewHtml() {
  return html`<ol class="overview-days">${S.days.filter((d) => d.n).map((d) => {
    const rows = tripRows(d.table);
    const first = rows[0]; const last = rows[rows.length - 1];
    const span = first && last ? `${first.start}–${last.end || last.start}` : '';
    const stay = stayOf(d);
    return html`<li><a href="#day${d.n}"><span class="badge badge-type">Day ${d.n}</span>
      <strong>${d.heading}</strong>${span ? html`<span class="small">${span}</span>` : ''}
      ${stay ? html`<span class="small">🛏 ${stay.name}${stay.move ? '（換旅館）' : ''}</span>` : ''}</a></li>`;
  })}</ol>
  <p class="small">出發日期還沒定。想知道住哪裡、哪天最累、星期幾有影響、有什麼備案，直接在下面問 AI 旅遊助手。</p>`;
}

// ---------- 行程列表 ----------
async function renderList() {
  set(app, html`<section class="plan-head"><h1>旅遊行程</h1><p class="small">載入行程…</p></section>`);
  const items = await allTrips();
  const href = (it) => `./itinerary.html?trip=${encodeURIComponent(it.trip.id)}`;
  set(app, html`
    <section class="plan-head"><h1>旅遊行程</h1>
      <p class="small">每趟行程一個行程包，都列在這裡，點一趟看每天的安排。新的行程包到 <a href="./settings.html#db">設定 → 旅遊資料庫</a> 匯入（沒匯入行程包時顯示網站內建的行程）。</p></section>
    ${items.length ? html`<ul class="trip-list">${items.map((it) => html`<li>
        <a class="trip-card" href="${href(it)}">
          ${it.cover ? html`<img class="trip-cover" src="${it.cover}" alt="" width="96" height="144" loading="lazy">` : ''}
          <span class="trip-body"><span class="trip-name">${it.trip.name}</span>
          <span class="trip-meta"><span class="badge badge-type">${it.trip.days} 天</span>
            ${it.trip.prefs.length ? html`<span>${it.trip.prefs.join('、')}</span>` : ''}
            <span class="small">${it.db.kind === 'builtin' ? '內建行程' : `行程包（${String(it.db.packed || it.db.importedAt || '').slice(0, 10)}）`}</span>
            ${it.trip.status ? html`<span class="badge badge-warn">${it.trip.status}</span>` : ''}</span></span>
        </a></li>`)}</ul>`
      : html`<section class="panel"><h2>還沒有行程</h2><p>收藏庫或匯入的資料庫裡都還沒有行程。</p></section>`}`);
  // 封面圖讀不到（沒附圖、檔案不在）就拿掉，卡片照樣能用
  app.querySelectorAll('img.trip-cover').forEach((im) => im.addEventListener('error', () => im.remove(), { once: true }));
}

// 頁籤：有封面時最前面多一個「封面」
const tabsHtml = () => html`<nav class="day-tabs" role="tablist" aria-label="切換第幾天">
  ${S.coverOk ? html`<a role="tab" href="#cover" aria-selected="${S.n === -1}" class="day-tab ${S.n === -1 ? 'on' : ''}">封面</a>` : ''}
  ${S.days.map((d) => html`<a role="tab" href="#${d.n ? `day${d.n}` : 'overview'}" aria-selected="${d.n === S.n}" class="day-tab ${d.n === S.n ? 'on' : ''}">${d.label}</a>`)}
</nav>`;
const dayLabel = (n) => (n ? `Day ${n}` : '總覽');
// 連到AI 旅遊助手，並選好這趟行程的這一天（q 有給就先放進輸入框）
const chatHref = (n, q = '') => `./chat.html?trip=${encodeURIComponent(S.tripId)}&day=${n}${params.get('db') ? `&db=${encodeURIComponent(params.get('db'))}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`;

// 封面頁：左邊是封面（像書的封面，左側有書背的陰影），右邊是行程名稱與「翻開手冊」
function coverHtml() {
  return html`<section class="book-cover">
    <img class="book-img" src="${S.cover}" alt="${S.trip.name}的封面插畫" width="400" height="600">
    <div class="book-info">
      <p class="eyebrow-small">旅のしおり・TRAVEL HANDBOOK</p>
      <h2>${S.trip.name}</h2>
      <p class="small">${S.trip.days} 天${S.trip.prefs.length ? `・${S.trip.prefs.join('、')}` : ''}${S.trip.status ? `・${S.trip.status}` : ''}</p>
      <a class="btn btn-primary" href="#overview">翻開手冊 →</a>
    </div>
  </section>`;
}

function render() {
  if (S.n === -1) {
    set(app, html`
      <p class="back-link"><a href="./itinerary.html">← 所有行程</a></p>
      <section class="plan-head"><h1>${S.trip.name}</h1>
        <p class="small">AI 排的行程草案，出發日期還沒定。</p>${sourceLine(S.index)}</section>
      ${tabsHtml()}
      ${coverHtml()}`);
    return;
  }
  const day = S.days.find((d) => d.n === S.n);
  set(app, html`
    <p class="back-link"><a href="./itinerary.html">← 所有行程</a></p>
    <section class="plan-head"><h1>${S.trip.name}</h1>
      <p class="small">AI 排的行程草案，出發日期還沒定。路段時間是 Google 地圖實測，營業時間以收集資料時為準，出發前請再確認。</p>
      ${sourceLine(S.index)}</section>
    ${tabsHtml()}
    <section class="panel day-panel page-turn">
      <h2>${day.n ? html`<span class="badge badge-type">Day ${day.n}</span> ` : ''}${day.n ? day.heading : '這趟怎麼走'}</h2>
      ${day.n && stayOf(day) ? html`<p class="stay-line"><strong>🛏 今晚住宿：${stayOf(day).name}</strong>${stayOf(day).move ? html`<span class="badge badge-warn">換旅館：${stayOf(day).move}</span>` : ''}</p>` : ''}
      ${day.n ? '' : overviewHtml()}
      ${day.table ? html`
        <div class="day-layout ${S.sel != null ? 'has-sel' : ''}">
          <div>
            ${tableHtml(day.table, { selectable: true, selected: S.sel })}
            <p class="small">時間是用路段實測時間加停留、等車推出來的預估。點地點（有 ⓘ 的有說明）看詳細內容。</p>
          </div>
          <aside class="day-detail" aria-live="polite">
            ${S.sel != null ? html`<button class="btn btn-ghost btn-sm detail-close" type="button" data-act="close-detail">關閉</button>` : ''}
            ${rowDetailHtml(day.table, S.sel, { canAsk: (name) => S.spots.has(name) })}
          </aside>
        </div>` : ''}
      ${day.n ? blocksHtml(day.blocks.filter((b) => !(b.type === 'li' && /^今晚住宿：/.test(b.text)))) : ''}
    </section>
    <section class="panel ask-cta">
      <div><h2>對${dayLabel(S.n)}有問題？</h2>
        <p class="small">到「AI 旅遊助手」問，會連同${dayLabel(S.n)}的安排一起交給 AI 旅遊助手，可以直接說「這天」，例如「這天下雨怎麼辦？」。</p></div>
      <a class="btn btn-primary" href="${chatHref(S.n)}">AI 旅遊助手這${S.n ? '天' : '趟'} →</a>
    </section>`);
}

// 切換天數：用網址的 #day2 記住，重新整理或分享連結都會停在同一天
window.addEventListener('hashchange', () => { S.n = dayFromHash(); S.sel = null; render(); window.scrollTo({ top: 0 }); });

app.addEventListener('click', (e) => {
  const row = e.target.closest('[data-row]');
  if (row) { const i = Number(row.dataset.row); S.sel = S.sel === i ? null : i; return render(); }
  if (e.target.closest('[data-act="close-detail"]')) { S.sel = null; return render(); }
  // 說明裡的「問問 XX 幾點開」：帶著問題與這一天到AI 旅遊助手（放進輸入框，按送出才問）
  const b = e.target.closest('[data-fill]');
  if (b) location.href = chatHref(S.n, b.dataset.fill);
});
// 手機上說明是跳出來的，按 Esc 也能關
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sel != null) { S.sel = null; render(); } });

init();
