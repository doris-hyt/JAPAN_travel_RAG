// 縣市景點頁 pref.html?code=26：這個縣市的景點分兩組。
// 已查證＝使用中資料庫裡的景點頁（可以問 AI 旅遊助手）；還沒查證＝景點收藏裡收藏、資料庫還沒有的景點（待查證：有 AI 介紹；待補充：只有名稱，可以請 AI 補）。
import { html } from '../util.js';
import { loadDataset } from '../dataset.js';
import { sourceLine } from '../chatview.js';
import { areasFromIndex, splitRegion } from '../areas.js';
import { PREFS } from '../japan-map.js';
import { loadCollected, fillPrefs, prefStats, pickFrom, STAGE, fillUrl } from '../collect.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const S = { code: null, index: null, collected: [] };

async function init() {
  const code = Number(new URLSearchParams(location.search).get('code'));
  const p = PREFS[code - 1];
  if (!p || p.code !== code) return set(app, html`<a class="back" href="./index.html">← 回首頁</a><section class="panel"><h2>沒有指定縣市</h2><p>從首頁地圖點一個縣市，再點右邊的縣市卡片。</p></section>`);
  S.code = code;
  document.title = `${p.full}的景點 — WanderNote`;
  try { S.index = await loadDataset(); } catch (e) {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`);
  }
  S.collected = await loadCollected();
  render();
  const todo = S.collected.filter((it) => it.pref == null);
  if (todo.length) fillPrefs(todo, () => render());
}

function verifiedItem(c) {
  const q = `${c.title}有什麼特色？`;
  return html`<li><a href="./spot.html?id=${encodeURIComponent(c.id)}"><strong>${c.title}</strong></a>
    <span class="badge badge-ok">已查證</span>
    ${c.status && c.status !== '已收藏' ? html`<span class="badge badge-warn">部分欄位待確認</span>` : ''}
    ${c.verified ? html`<span class="small">資料日期 ${c.verified}</span>` : ''}
    <span class="actions"><a class="btn btn-ghost btn-sm" href="./spot.html?id=${encodeURIComponent(c.id)}">景點頁</a> <a class="btn btn-ghost btn-sm" href="./chat.html?q=${encodeURIComponent(q)}">AI 旅遊助手</a></span></li>`;
}

// 還沒查證的景點：一個狀態標籤；待補充的按鈕是請 AI 補介紹，待查證的按鈕是看介紹
function pendingItem({ plan, pick }) {
  const st = pick ? 'draft' : 'pending';
  return html`<li><strong>${plan.title}</strong> <span class="badge ${STAGE[st][0]}">${STAGE[st][1]}</span>
    ${pick ? html`<span class="small">${pickFrom(pick)}</span>` : ''}
    <span class="actions">${pick
      ? html`<a class="btn btn-ghost btn-sm" href="${fillUrl(pick)}">✨ 請 AI 補充介紹</a>`
      : html`<a class="btn btn-ghost btn-sm" href="./plan.html?id=${encodeURIComponent(plan.id)}">看介紹</a>`}</span></li>`;
}

function render() {
  const p = PREFS[S.code - 1];
  const { verified, pending } = prefStats(S.index, S.collected).get(S.code) || { verified: [], pending: [] };
  const n = verified.length + pending.length;
  const drafts = pending.filter((x) => x.pick).length;
  // 已查證的依區域分組（區域頁的順序）
  const areaOrder = (areasFromIndex(S.index).byCode.get(S.code) || []).map((a) => a.region);
  const groups = new Map(areaOrder.map((r) => [r, []]));
  for (const c of verified) { if (!groups.has(c.region)) groups.set(c.region, []); groups.get(c.region).push(c); }
  const waiting = S.collected.filter((it) => it.pref == null).length;
  set(app, html`<a class="back" href="./index.html#${S.code}">← 回地圖</a>
    ${sourceLine(S.index)}
    <section class="plan-head"><h1>${p.full}的景點</h1>
      <div class="pref-cards"><div class="pref-card">
        <span class="pref-card-head"><strong>查證進度</strong><span class="pill">${n} 個景點</span></span>
        <span class="pref-card-nums small"><span>已查證 ${verified.length}</span><span>待查證 ${pending.filter((x) => !x.pick).length}</span>${drafts ? html`<span>待補充 ${drafts}</span>` : ''}</span>
        <progress class="verify-bar" max="${n || 1}" value="${verified.length}" aria-label="查證進度 ${verified.length} / ${n}"></progress>
      </div></div>
      ${waiting ? html`<p class="small">⏳ 還有 ${waiting} 個收藏正在查在哪個縣市…</p>` : ''}
    </section>
    <section class="panel">
      <h2>已查證 <span class="pill">${verified.length}</span></h2>
      <p class="small">照收藏庫規則查過營業時間、票價和來源，AI 旅遊助手可以回答。</p>
      ${verified.length
        ? [...groups.entries()].filter(([, list]) => list.length).map(([r, list]) => html`<h3>${splitRegion(r).area}</h3><ul class="pref-list">${list.map(verifiedItem)}</ul>`)
        : html`<p>這個縣市還沒有查證過的景點。</p>`}
    </section>
    <section class="panel">
      <h2>還沒查證 <span class="pill">${pending.length}</span></h2>
      <p class="small">你收藏了、但 AI 旅遊助手還不能回答的景點。<span class="badge badge-warn">待補充</span> 只有名稱，可以請 AI 補介紹；<span class="badge badge-mute">待查證</span> 已有 AI 介紹，到 <a href="./trip.html">景點收藏</a> 匯出清單查證後，就會移到「已查證」。</p>
      ${pending.length ? html`<ul class="pref-list">${pending.map(pendingItem)}</ul>`
        : html`<p>沒有還沒查證的景點。想去的地方可以到 <a href="./add.html">新增景點</a> 收藏。</p>`}
    </section>`);
}

init();
