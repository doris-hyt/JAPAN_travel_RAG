// 計畫頁：讀 data/plans/<id>.json → 檢查格式 → 顯示；打開後由程式驗證附近景點。（旅費估算暫停，cost.js 先保留）
import { html } from '../util.js';
import { validatePlan, isTip } from '../schema.js';
import { linksFor, routeUrl, nearbyUrl } from '../links.js';
import { loadDataset } from '../dataset.js';
import { dbChunkFor, STAGE, groupNearby, loadCollected, collectedNames } from '../collect.js';
import { getPicks, getMyPlans, inTrip, addToTrip, removeFromTrip, deleteMyPlan, pickId, hasPick, addPick, removePicks } from '../store.js';

const app = document.getElementById('app');
const url = (p) => new URL(`../../../data/${p}`, import.meta.url).href;
async function getJson(p) {
  const res = await fetch(url(p));
  if (!res.ok) throw new Error(`${p} ${res.status}`);
  return res.json();
}
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const $ = (id) => document.getElementById(id);

const S = { own: false, plan: null, slide: 0, mine: collectedNames([]) };

function message(title, body) {
  set(app, html`<a class="back" href="./index.html">← 回首頁</a><section class="panel"><h2>${title}</h2>${body}</section>`);
}

async function init() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return message('沒有指定計畫', html`<p>網址要像 <code>plan.html?id=kyoto-kinkakuji</code>。回首頁挑一個吧。</p>`);
  let plan;
  try {
  } catch {
    return message('資料讀取失敗', html`<p>請用 <code>python -m http.server 8000</code> 開啟網站，不要直接雙擊 HTML 檔。</p>`);
  }
  try { plan = await getJson(`plans/${encodeURIComponent(id)}.json`); } // 內建計畫優先
  catch { plan = getMyPlans().find((p) => p && p.id === id); S.own = !!plan; } // 找不到再看使用者用 AI 產生的
  if (!plan) {
    return message('找不到這個計畫', html`<p>「${id}」讀不到，可能是 id 打錯，或這個計畫是在別台電腦、別的瀏覽器建立的。</p>`);
  }
  const errors = validatePlan(plan);
  if (errors.length) {
    return message('這個計畫的格式有問題', html`<p>修好下面這些再重新整理：</p><ul class="errors">${errors.map((e) => html`<li>${e}</li>`)}</ul>`);
  }
  S.plan = plan;
  document.title = `${plan.title} — WanderNote`;
  renderSkeleton(); renderPhotos(); renderNearby();
  renderStage();
  // 靈感清單裡已經收藏過的（例如從別的景點收藏、或已有自己的介紹），標「已在景點收藏」，不再給收藏鈕
  loadCollected().then((c) => { S.mine = collectedNames(c); renderNearby(); }).catch(() => {});
}

// 狀態標籤（和景點收藏、縣市頁同一套）：收藏庫有這個景點＝已查證，否則＝待查證（有 AI 介紹）
async function renderStage() {
  let index = { chunks: [] };
  try { index = await loadDataset(); } catch { /* 讀不到資料庫就當待查證 */ }
  const st = dbChunkFor(index, S.plan) ? 'verified' : 'pending';
  const el = $('stage');
  if (el) set(el, html`<span class="badge ${STAGE[st][0]}" title="${st === 'verified' ? '收藏庫查證過，可以AI 旅遊助手' : 'AI 寫的介紹，營業時間、票價還沒查證'}">${STAGE[st][1]}</span>`);
}

function renderSkeleton() {
  const p = S.plan;
  const mapUrl = linksFor(p.center.name, p.center.query)[0].url;
  set(app, html`
    <a class="back" href="./index.html">← 回首頁</a>
    <section class="plan-head">
      <div class="tags"><span id="stage"></span><span class="badge badge-mute">${p.region}</span></div>
      <h1>${p.title}</h1>
      <div id="collect"></div>
    </section>
    ${p.user_note ? html`<section class="panel note"><h2>你的想法</h2><p>${p.user_note}</p></section>` : ''}
    ${p.photos.length ? html`<section class="panel" id="photos" tabindex="0" aria-label="${p.title}的照片"></section>` : ''}
    <section class="panel"><h2>簡介</h2><p>${p.summary}</p></section>
    <section class="panel">
      <h2>路線 <span class="pill">建議停留 ${p.stay_time}</span></h2>
      <ol class="route">${p.route.map((r) => html`<li>${r}</li>`)}</ol>
    </section>
    <section class="panel">
      <h2>營業時間與門票 <span class="badge badge-warn">待確認</span></h2>
      <p>營業時間和票價會變動，這裡不放數字。出發前請到地圖頁確認：<a href="${mapUrl}" target="_blank" rel="noopener">在 Google 地圖查看 ${p.center.name}</a></p>
    </section>
    <section class="panel" id="nearby"></section>
    <section class="panel">
      <h2>小提醒與資料來源</h2>
      ${p.tips.length ? html`<ul>${p.tips.map((t) => html`<li>${t}</li>`)}</ul>` : ''}
      <p class="small">資料來源：${p.sources.join('、')}　整理日期：${p.checked_date}　信心程度：${p.confidence}</p>
      ${S.own ? html`<p><button class="btn btn-ghost btn-sm" data-act="delete-card">刪除這個景點介紹</button></p>` : ''}
    </section>`);
  renderCollect();
}

/* ---------- 加入景點收藏 ---------- */
function renderCollect() {
  const on = inTrip(S.plan.id);
  // 自己建立的景點只存在景點收藏（移除＝刪除），這裡不給「取消收藏」，免得變成找不到的景點；要刪用頁面下方的「刪除這個景點介紹」
  if (S.own && on) return set($('collect'), html`<div class="actions"><span class="small">★ 在景點收藏裡</span> <a href="./trip.html">看景點收藏 →</a></div>`);
  set($('collect'), html`<div class="actions">
    <button class="btn ${on ? 'btn-ghost' : 'btn-primary'}" data-act="collect" aria-pressed="${on ? 'true' : 'false'}">${on ? '★ 已收藏（點一下取消）' : '☆ 加入景點收藏'}</button>
    ${on ? html`<a href="./trip.html">看景點收藏 →</a>` : ''}</div>`);
}

/* ---------- 照片輪播 ---------- */
function renderPhotos() {
  const el = $('photos');
  if (!el) return;
  const list = S.plan.photos, n = list.length, cur = list[S.slide];
  const nav = n > 1 ? html`
    <button class="slide-btn prev" data-act="slide-prev" aria-label="上一張">‹</button>
    <button class="slide-btn next" data-act="slide-next" aria-label="下一張">›</button>` : '';
  const dots = n > 1 ? html`<div class="slide-dots">${list.map((_, i) => html`<button class="slide-dot ${i === S.slide ? 'on' : ''}" data-act="slide-go" data-v="${i}" aria-label="第 ${i + 1} 張" aria-current="${i === S.slide ? 'true' : 'false'}"></button>`)}</div>` : '';
  set(el, html`
    <div class="slide"><img src="./assets/img/${encodeURIComponent(cur.file)}" alt="${cur.caption || S.plan.title}">${nav}</div>
    <div class="slide-foot"><span class="slide-cap">${cur.caption}</span>${n > 1 ? html`<span class="slide-count">${S.slide + 1} / ${n}</span>` : ''}</div>
    ${dots}`);
}
function goSlide(i) {
  const n = S.plan.photos.length;
  if (n < 2) return;
  S.slide = (i + n) % n;
  renderPhotos();
}

/* ---------- 附近推薦 ---------- */

// 靈感清單的收藏鈕：收藏後在景點收藏是「待補充」，之後請 AI 補介紹、再到收藏庫查證
function pickButton(s) {
  const on = hasPick(pickId(S.plan.id, s.name));
  if (!on && S.mine.has(s)) return html`<span class="badge badge-ok">✓ 已在景點收藏</span>`;
  return html`<button class="btn ${on ? 'btn-ghost' : 'btn-primary'}" data-act="pick" data-v="${s.name}" aria-pressed="${on ? 'true' : 'false'}">${on ? '★ 已收藏（點一下取消）' : '☆ 收藏這個景點'}</button>`;
}

// 類型建議（美食、咖啡廳甜點、購物、活動）：不是具體店名，不能直接收藏。流程：點連結到 Google 地圖找（關鍵字會接上主景點的地名）
// → 在地圖上確認有在營業 → 把店名輸入下面的欄位，加進景點收藏（待補充）→ 匯出 CSV 請 AI 查證
// 類型建議「用 Google 地圖找」的中心點：景點的查詢名稱
const anchorText = () => String(S.plan.center.query || S.plan.center.name || '').replace(/,\s*/g, ' ');
function tipCard(s) {
  const added = getPicks().filter((p) => p.from === S.plan.id && p.tip === s.name);
  return html`
    <article class="spot">
      <div class="spot-head"><h3>${s.name}</h3>${s.basis ? html`<span class="badge badge-type">${s.basis}</span>` : ''}<span class="badge badge-mute">類型建議</span></div>
      <p>${s.reason}</p>
      <div class="links"><a class="route" href="${nearbyUrl(s.query, anchorText())}" target="_blank" rel="noopener">🔎 用 Google 地圖找（${anchorText()} 周邊，確認有在營業）</a></div>
      ${added.length ? html`<ul class="mine">${added.map((p) => html`<li><span>🟡 <strong>${p.name}</strong> <span class="small">已加進景點收藏（待補充）</span></span><button class="btn btn-sm btn-ghost" data-act="removeshop" data-v="${p.id}">取消</button></li>`)}</ul>` : ''}
      <div class="links"><input class="input" data-shop-input maxlength="60" placeholder="在地圖上找到想去的店了？輸入店名" aria-label="店名"><button class="btn btn-sm btn-primary" data-act="addshop" data-v="${s.name}">加進景點收藏</button></div>
    </article>`;
}

function spotCard(s) {
  if (isTip(s)) return tipCard(s);
  return html`
    <article class="spot">
      <div class="spot-head"><h3>${s.name}</h3>${s.basis ? html`<span class="badge badge-type">${s.basis}</span>` : ''}</div>
      <p>${s.reason}</p>
      <div class="links"><a class="route" href="${routeUrl(S.plan.center.query, s.query)}" target="_blank" rel="noopener">🗺️ 怎麼去（在 Google 地圖確認）</a><span>外部搜尋連結：</span>${linksFor(s.name, s.query).map((l) => html`<a href="${l.url}" target="_blank" rel="noopener">${l.label}</a>`)}</div>
      ${pickButton(s)}
    </article>`;
}

// 附近推薦＝靈感清單（2026-11-24 使用者決定）：網站不驗證距離（OpenStreetMap 查不準），
// 真正的推薦由收藏庫照 travel-spots-dataset/rules/workflows/recommend.md 做（Google 地圖實測、查來源），經 /spot-verify 進資料庫
function renderNearby() {
  const head = html`<h2>靈感清單 <span class="badge badge-warn">AI 推薦・未查證</span></h2>
    <p class="small">AI 想到的附近去處，只當靈感：名稱和距離都還沒查證，出發前用 Google 地圖確認。想去的景點按「☆ 收藏這個景點」，會收進景點收藏（待補充）。美食、咖啡廳甜點、購物、活動只給「類型建議」，不給店名（AI 沒有網路，店名常是編的、店也可能歇業）；具體店家要查證時由收藏庫用 Google 地圖確認營業中再推薦，附實測交通時間與來源。</p>`;
  set($('nearby'), html`${head}${groupNearby(S.plan.nearby).map(([cat, list]) => html`<h3>${cat} <span class="pill">${list.length}</span></h3><div class="spots">${list.map(spotCard)}</div>`)}`);
}

/* ---------- 事件 ---------- */
// 收藏／取消靈感清單裡的一個景點（縣市由首頁向地圖查座標時算）
function togglePick(name) {
  const id = pickId(S.plan.id, name);
  if (hasPick(id)) return removePicks([id]);
  const n = S.plan.nearby.find((x) => x.name === name);
  if (!n) return;
  addPick({ id, name: n.name, query: n.query, from: S.plan.id, from_title: S.plan.title, region: S.plan.region,
    category: n.category, basis: n.basis, reason: n.reason, tags: n.tags, from_query: S.plan.center.query, added: new Date().toLocaleDateString('sv') });
}
// 把使用者在地圖上找到的店加進景點收藏：算「待補充」（只有名稱與來源），之後匯出 CSV 請 AI 查證存在、營業中與營業時間
function addShop(btn) {
  const tip = S.plan.nearby.find((x) => x.name === btn.dataset.v);
  const input = btn.closest('article')?.querySelector('[data-shop-input]');
  const name = (input?.value || '').trim().slice(0, 60);
  if (!tip || !name) { input?.focus(); return; }
  const city = String(S.plan.center.query || '').split(',').pop().trim();
  addPick({ id: pickId(S.plan.id, name), name, query: city ? `${name}, ${city}` : name, from: S.plan.id, from_title: S.plan.title, region: S.plan.region,
    category: tip.category, basis: tip.basis, tip: tip.name, reason: `在「${S.plan.title}」附近、從「${tip.name}」找到的店。`, tags: tip.tags,
    from_query: S.plan.center.query, added: new Date().toLocaleDateString('sv') });
  renderNearby();
}
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const v = b.dataset.v;
  switch (b.dataset.act) {
    case 'slide-prev': goSlide(S.slide - 1); break;
    case 'slide-next': goSlide(S.slide + 1); break;
    case 'slide-go': goSlide(Number(v)); break;
    case 'pick': togglePick(v); renderNearby(); break;
    case 'addshop': addShop(b); break;
    case 'removeshop': removePicks([v]); renderNearby(); break;
    case 'collect': (inTrip(S.plan.id) ? removeFromTrip([S.plan.id]) : addToTrip(S.plan.id)); renderCollect(); break;
    case 'delete-card':
      if (!confirm(`刪除「${S.plan.title}」的景點介紹？會一起從景點收藏移除，刪了就找不回來。`)) break;
      deleteMyPlan(S.plan.id); location.href = './index.html'; break;
  }
});
app.addEventListener('keydown', (e) => { // 照片區取得焦點時，左右鍵切換
  if (!e.target.closest || !e.target.closest('#photos')) return;
  if (e.key === 'ArrowLeft') { goSlide(S.slide - 1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { goSlide(S.slide + 1); e.preventDefault(); }
});
let touchX = null; // 手機左右滑動
app.addEventListener('touchstart', (e) => { touchX = e.target.closest('#photos') ? e.touches[0].clientX : null; }, { passive: true });
app.addEventListener('touchend', (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 40) goSlide(S.slide + (dx < 0 ? 1 : -1));
}, { passive: true });

init();
