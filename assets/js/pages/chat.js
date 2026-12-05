// 聊天頁（全站唯一的問答，2026-11-23 起行程頁不再有自己的問答）：
//   問題 → 程式檢索（沒資料就不呼叫 AI）→ Groq 回答 → 程式檢查回答 → 顯示回答、交通、提醒、資料出處。
// 右邊可以選「針對行程的哪一天」問：選了就把那天的行程一起交給 AI（prepareForDay），可以直接說「這天」。
// 網址：chat.html?q=問題&trip=<行程 id>&day=<0 總覽、1–9>&db=<資料庫 id>（行程頁、首頁卡片連過來時帶）
// 每個問題獨立處理（不帶對話歷史）；問答流程與畫面在 ../chatview.js。
import { html } from '../util.js';
import { getKey } from '../store.js';
import { loadDataset } from '../dataset.js';
import { prepare, prepareForDay, exampleQuestions, listTrips, tripDays, MAX_QUESTION } from '../chat.js';
import { createAsker, messagesHtml, formHtml, bindChat, sourceLine } from '../chatview.js';
import { loadCollected, unverifiedRefusal } from '../collect.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const params = new URLSearchParams(location.search);

const EXAMPLES = [
  '淺草寺幾點開？',
  '鎌倉站走到鶴岡八幡宮要多久？',
  '第二天的行程是什麼？',
  '蕨餅Motoko淺草店幾點開？',
  '首爾有什麼好玩的？',
];
// 選了行程的某一天時的建議問題
const DAY_QUESTIONS = {
  0: ['住宿為什麼選這裡？', '哪幾天最累？', '出發日是星期幾會有影響嗎？'],
  default: ['這天下雨怎麼辦？', '這天會不會太趕？', '這天有什麼要注意的？'],
};

// ctx：目前「針對行程的哪一天」問（trip＝行程 id、day＝0 總覽／1–9；day 為 null＝不指定，一般問答）
const S = { asker: null, index: null, trips: [], ctx: { trip: null, day: null }, days: [], collected: [] };

async function init() {
  try {
    S.index = await loadDataset();
  } catch (e) {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`);
  }
  S.trips = listTrips(S.index);
  S.collected = await loadCollected();   // 我的收藏：問到還沒查證的景點時，程式直接說明（不呼叫 AI）
  const trip = S.trips.find((t) => t.id === params.get('trip')) || S.trips[0] || null;
  const day = params.get('day');
  selectTrip(trip?.id || null, day !== null && trip && params.get('trip') ? Number(day) : null);
  S.asker = createAsker({
    index: S.index,
    prepareFn: (q) => unverifiedRefusal(S.index, q, S.collected)
      || (S.ctx.day == null ? prepare(S.index, q) : prepareForDay(S.index, q, S.ctx.day, S.ctx.trip)),
    onChange: render,
    meta: () => ({ ...S.ctx }),   // 每題記下當時針對哪一天問，對話裡標出來
  });
  bindChat(app, S.asker);
  render();
  // 從首頁、行程頁過來（chat.html?q=…）：把問題放進輸入框，按送出才問（省額度）
  const q = params.get('q');
  const box = document.getElementById('q');
  if (q && box) { box.value = q.slice(0, MAX_QUESTION); box.focus(); }
}

function selectTrip(tripId, day = null) {
  S.ctx = { trip: tripId, day };
  S.days = tripId ? tripDays(S.index, tripId) : [];
  if (day != null && !S.days.some((d) => d.n === day)) S.ctx.day = null;
}

const dayLabel = (n) => (n ? `Day ${n}` : '總覽');
const tripOf = (id) => S.trips.find((t) => t.id === id);
const itineraryHref = (trip, day) => `./itinerary.html?trip=${encodeURIComponent(trip)}${params.get('db') ? `&db=${encodeURIComponent(params.get('db'))}` : ''}#${day ? `day${day}` : 'overview'}`;

// 上方的旅程卡：目前旅程＋日期膠囊（不指定／總覽／Day 1…）。有好幾趟行程時先選行程
function tripCardHtml() {
  if (!S.trips.length) return '';
  const trip = tripOf(S.ctx.trip);
  const cur = S.days.find((d) => d.n === S.ctx.day);
  const n = trip?.days || 0;
  return html`<section class="trip-card-top">
    <div class="tc-head">
      <div><p class="tc-label">目前旅程</p>
        ${S.trips.length > 1 ? html`<select id="trip-pick" class="input tc-select" aria-label="選行程">
          ${S.trips.map((t) => html`<option value="${t.id}" ${t.id === S.ctx.trip ? 'selected' : ''}>${t.name}</option>`)}</select>`
          : html`<p class="tc-name">${trip?.name || ''}</p>`}</div>
      ${n ? html`<span class="tc-pill">${n} 天 ${n - 1} 夜</span>` : ''}
    </div>
    <div class="picker-chips" role="radiogroup" aria-label="針對行程的哪一天問">
      <button type="button" role="radio" aria-checked="${S.ctx.day == null}" class="${S.ctx.day == null ? 'on' : ''}" data-day="">不指定</button>
      ${S.days.map((d) => html`<button type="button" role="radio" aria-checked="${S.ctx.day === d.n}" class="${S.ctx.day === d.n ? 'on' : ''}" data-day="${d.n}">${d.label}</button>`)}
    </div>
    <p class="small tc-note">${cur
      ? html`正在問：<strong>${dayLabel(cur.n)}${cur.n ? `｜${cur.heading}` : ''}</strong>。問題會連同這天的安排一起交給 AI 旅遊助手，可以直接說「這天」。<a href="${itineraryHref(S.ctx.trip, cur.n)}">看時刻表</a>`
      : '選一天，問題就會針對那天的行程回答；「不指定」是一般問答。'}</p>
  </section>`;
}

// 對話裡的問題：當時有針對某一天問的，前面標「Day 2」，點了看那天的時刻表
const label = (m) => (m.day == null ? '' : html`<a class="badge badge-type ask-day" href="${itineraryHref(m.trip, m.day)}" title="${tripOf(m.trip)?.name || ''}">${dayLabel(m.day)}</a> `);

// 頁首的收錄範圍短版：「東京（澀谷…）、神奈川（…）」→「東京・神奈川」
const coverageShort = () => String(S.index.coverage || '').replace(/（[^）]*）/g, '').split('、').join('・');

function render() {
  const { msgs, busy } = S.asker.st;
  const examples = S.ctx.day == null ? exampleQuestions(S.index, EXAMPLES) : (DAY_QUESTIONS[S.ctx.day] || DAY_QUESTIONS.default);
  set(app, html`
    <section class="chat-hero">
      <div><p class="eyebrow-small">旅のしおり・AI TRAVEL ASSISTANT</p>
        <h1>AI 旅遊助手</h1></div>
      ${coverageShort() ? html`<span class="tc-pill">${coverageShort()}</span>` : ''}
    </section>
    <p class="small hero-note">只依收藏庫裡查證過的資料回答，每則回答都附來源和資料日期；收藏庫沒有的就直接說沒有。</p>
    ${sourceLine(S.index)}
    ${getKey() ? '' : html`<p class="notice soft">還沒設定 Groq 金鑰：還是可以發問，但只會列出收藏庫找到的資料。到 <a href="./settings.html">設定</a> 貼上金鑰後，AI 才會整理成回答。</p>`}
    ${tripCardHtml()}
    <div class="chat-grid">
      <section class="pane answers-pane" aria-label="AI 旅遊回答">
        <header class="pane-head"><h2>AI 旅遊回答</h2><span class="pane-icon" aria-hidden="true">✦</span></header>
        <div class="chat-log" id="log" aria-live="polite">
          ${msgs.length ? messagesHtml(msgs, { label }) : html`<div class="chat-empty"><img class="avatar avatar-lg" src="./assets/img/mascot-avatar.png" alt="小柴（AI 旅遊助手）" width="96" height="96"><p>問題和回答會出現在這裡。</p><p class="small">在右邊輸入問題，或點一個快速提問開始。想問行程的某一天，先在上面選那一天。</p></div>`}
        </div>
      </section>
      <aside class="pane ask-pane" aria-label="提問">
        <header class="pane-head"><h2>快速提問</h2></header>
        <p class="small pane-sub">${S.ctx.day == null ? '一般問題' : `針對${dayLabel(S.ctx.day)}的行程提問`}</p>
        <div class="quick-list">${examples.map((q) => html`<button class="quick-q" type="button" data-ask="${q}" ${busy ? 'disabled' : ''}>${q}<span aria-hidden="true">↗</span></button>`)}</div>
        ${formHtml({ busy, hasMsgs: msgs.length > 0, placeholder: S.ctx.day == null ? '例如：淺草寺幾點開？' : '例如：這天下雨怎麼辦？', maxLength: MAX_QUESTION })}
      </aside>
    </div>`);
  const log = document.getElementById('log');
  const sig = `${msgs.length}:${busy}`;
  if (sig === S.lastSig) return;   // 只是切換天數時不要捲動、搶焦點
  S.lastSig = sig;
  if (log && msgs.length) {
    // 提問送出、回答回來時，自動捲到最新一則（對話在左邊面板裡捲動）
    const last = log.querySelectorAll('.q-card');
    const target = busy ? log.lastElementChild : last[last.length - 1];
    log.scrollTop = target ? target.offsetTop - log.offsetTop - 8 : log.scrollHeight;
    if (window.matchMedia('(max-width: 760px)').matches) target?.scrollIntoView({ block: 'start' });
    if (!busy) document.getElementById('q')?.focus({ preventScroll: true }); // 整頁重畫後輸入框是新的，把焦點還回去
  }
}

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (!b || S.asker.st.busy) return;
  // 保留輸入框裡打到一半的字
  const typed = document.getElementById('q')?.value || '';
  selectTrip(S.ctx.trip, b.dataset.day === '' ? null : Number(b.dataset.day));
  render();
  const box = document.getElementById('q');
  if (box) box.value = typed;
});
app.addEventListener('change', (e) => {
  if (e.target.id !== 'trip-pick') return;
  selectTrip(e.target.value, null);
  render();
});

init();
