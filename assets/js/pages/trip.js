// 景點收藏：收藏的景點清單。每個景點只標一個狀態：待補充（只有名稱）／待查證（有 AI 介紹）／已查證（收藏庫有、AI 旅遊助手能回答），可以勾選移除、匯出 CSV。
// CSV 給收藏庫查證用（專案/.claude/commands/spot-verify.md）：查證完寫成景點頁、重建索引，AI 旅遊助手才能回答。
import { html } from '../util.js';
import { validatePlan } from '../schema.js';
import { getTrip, removeFromTrip, getMyPlans, getPicks, removePicks, deleteMyPlan, addPick, pickId } from '../store.js';
import { loadDataset } from '../dataset.js';
import { dbChunkFor, csvRow, toCsv, fillPrefs, cachedPref, pickToPlan, pickFrom, STAGE, stageOf, fillUrl, planNames, prefStats, collectedNames } from '../collect.js';
import { splitRegion } from '../areas.js';
import { cachedGeo } from '../geo.js';
import { PREFS } from '../japan-map.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const dataUrl = (p) => new URL(`../../../data/${p}`, import.meta.url).href;
async function getJson(p) {
  const r = await fetch(dataUrl(p));
  if (!r.ok) throw new Error(`${p} ${r.status}`);
  return r.json();
}
const firstSentence = (s) => (String(s).split(/(?<=[。！？])/)[0] || '').trim();

// tab：mine＝我的收藏、db＝資料庫已查證的景點（網址 #db 記住在哪個頁籤）
const S = { items: [], checked: new Set(), index: { chunks: [] }, tab: location.hash === '#db' ? 'db' : 'mine' };

async function load() {
  let ids;
  try { ids = await getJson('plans/index.json'); }
  catch {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>請用 <code>python -m http.server 8000</code> 開啟網站，不要直接雙擊 HTML 檔。</p></section>`);
  }
  try { S.index = await loadDataset(); } catch { S.index = { chunks: [] }; }
  // 移除＝刪除（2026-11-24）之前「移除」只從清單拿掉，留下看不到的舊介紹；這裡順便清掉，免得新增時被當成重複
  const tripIds = new Set(getTrip().ids);
  for (const p of getMyPlans()) if (p && !tripIds.has(p.id)) deleteMyPlan(p.id);
  const mine = getMyPlans();
  S.items = await Promise.all(getTrip().ids.map(async (id) => {
    let plan = null, own = false;
    if (ids.includes(id)) { try { plan = await getJson(`plans/${id}.json`); } catch { plan = null; } }
    else { plan = mine.find((p) => p && p.id === id) || null; own = true; }
    const ok = plan && !validatePlan(plan).length;
    return { id, plan: ok ? plan : null, own, pref: ok ? cachedPref({ plan }) : null };
  }));
  // 附近推薦單獨收藏的景點（從景點卡頁按「☆ 收藏這個景點」）
  // 已經有介紹的同名景點，不再重複列待補充那一筆
  const have = new Set(S.items.filter((i) => i.plan).flatMap((i) => planNames(i.plan)));
  for (const p of getPicks()) {
    if (have.has(p.name)) continue;
    const plan = pickToPlan(p);
    S.items.push({ id: p.id, plan, pick: p, own: true, pref: cachedPref({ plan, pick: p }) });
  }
  S.checked = new Set([...S.checked].filter((id) => S.items.some((i) => i.id === id)));
  render();
  // 還沒查過縣市的，背景補查（每秒一個），查完更新畫面
  const todo = S.items.filter((i) => i.plan && i.pref == null);
  if (todo.length) fillPrefs(todo, () => render());
}

function item(i) {
  const on = S.checked.has(i.id);
  const box = html`<input type="checkbox" data-act="check" data-v="${i.id}" ${on ? 'checked' : ''} aria-label="勾選 ${i.plan ? i.plan.title : i.id}">`;
  if (!i.plan) return html`<li class="trip-item">${box}<div><strong>${i.id}</strong> <span class="badge badge-bad">讀不到</span>
    <p class="small">這個景點找不到或格式有問題，可以勾選後移除。</p></div></li>`;
  const p = i.plan;
  const st = stageOf(S.index, i);
  const [bc, bt] = STAGE[st];
  const where = i.pref ? PREFS[i.pref - 1].full : p.region;
  // 待補充：點名稱去新增景點頁請 AI 補介紹；其他：打開景點介紹
  // 已查證的開資料庫的景點頁（spot.html，查證過的資料）；待查證的才開 AI 寫的景點介紹
  const chatHref = `./chat.html?q=${encodeURIComponent(`${p.title}有什麼特色？`)}`;
  const chunk = st === 'verified' ? dbChunkFor(S.index, p) : null;
  const href = st === 'draft' ? fillUrl(i.pick) : chunk ? `./spot.html?id=${encodeURIComponent(chunk.id)}` : `./plan.html?id=${encodeURIComponent(p.id)}`;
  return html`<li class="trip-item">${box}<div>
    <a href="${href}"><strong>${p.title}</strong></a> <span class="badge ${bc}">${bt}</span> <span class="small">${where}</span>
    ${st === 'draft'
      ? html`<p class="small">${pickFrom(i.pick)}：${i.pick.reason}</p>
        <a class="btn btn-ghost btn-sm" href="${href}">✨ 請 AI 補充介紹</a>`
      : html`<p class="small">${firstSentence(p.summary)}${p.stay_time ? html`　⏱ ${p.stay_time}` : ''}</p>
        ${chunk ? html`<a class="btn btn-ghost btn-sm" href="${chatHref}">AI 旅遊助手</a>` : ''}`}</div></li>`;
}

// 資料庫已查證的景點，依縣市分組（和首頁、縣市頁同一套算法）；收藏過的標「✓ 已收藏」
function dbGroups() {
  const stats = prefStats(S.index, [], { mine: false });
  return PREFS.filter((p) => stats.get(p.code)?.verified.length).map((p) => ({ p, list: stats.get(p.code).verified }));
}
const isCollected = (has, c) => [c.title, ...(c.names || [])].some((x) => has({ name: x }));

function dbPanel() {
  const groups = dbGroups();
  const total = groups.reduce((s, g) => s + g.list.length, 0);
  const { has } = collectedNames(S.items.filter((i) => i.plan));
  return html`<section class="panel">
    <h2>資料庫已查證的景點 <span class="pill">${total} 個</span></h2>
    <p class="small">這些是匯入的資料庫裡已經查證過的景點，AI 旅遊助手都能回答。想去的按「☆ 收藏」，就會加進「我的收藏」。</p>
    ${total ? groups.map(({ p, list }) => html`<h3>${p.full}</h3><ul class="pref-list">${list.map((c) => html`<li>
        <a href="./spot.html?id=${encodeURIComponent(c.id)}"><strong>${c.title}</strong></a> <span class="small">${splitRegion(c.region).area}</span>
        <span class="badge badge-ok">已查證</span>${c.verified ? html` <span class="small">資料日期 ${c.verified}</span>` : ''}
        <span class="actions">${isCollected(has, c)
          ? html`<span class="badge badge-ok">✓ 已收藏</span>`
          : html`<button class="btn btn-ghost btn-sm" data-act="adddb" data-v="${c.id}">☆ 收藏</button>`}</span></li>`)}</ul>`)
      : html`<p>目前的資料庫還沒有已查證的景點。到「設定」匯入景點包。</p>`}
  </section>`;
}

function addFromDb(id) {
  for (const { p, list } of dbGroups()) {
    const c = list.find((x) => x.id === id);
    if (!c) continue;
    addPick({ id: pickId('db', c.title), name: c.title, query: c.title, from: 'db', from_title: '資料庫', region: c.region, pref: p.code,
      reason: `資料庫已查證的景點${c.verified ? `（資料日期 ${c.verified}）` : ''}。`, added: new Date().toLocaleDateString('sv') });
    return load();
  }
}

function render() {
  const n = S.items.length, c = S.checked.size;
  const pending = S.items.filter((i) => i.plan && !dbChunkFor(S.index, i.plan)).length;   // 待補充＋待查證
  const dbN = dbGroups().reduce((s, g) => s + g.list.length, 0);
  const tab = (id, label, num) => html`<button type="button" class="day-tab ${S.tab === id ? 'on' : ''}" role="tab" aria-selected="${S.tab === id}" data-act="tab" data-v="${id}">${label} ${num}</button>`;
  set(app, html`
    <section class="plan-head"><h1>景點收藏</h1>
      <p class="small">每個景點會慢慢變完整：<span class="badge badge-warn">待補充</span> 只有名稱，請 AI 補介紹 → <span class="badge badge-mute">待查證</span> 有 AI 介紹，匯出清單去查證 → <span class="badge badge-ok">已查證</span> AI 旅遊助手能回答。</p>
      <div class="day-tabs" role="tablist">${tab('mine', '我的收藏', n)}${tab('db', '資料庫已查證', dbN)}</div></section>
    ${S.tab === 'db' ? dbPanel() : html`<section class="panel">
      <h2>收藏的景點 <span class="pill">${n} 個</span>${pending ? html` <span class="pill">${pending} 個還沒查證</span>` : ''}</h2>
      ${n ? html`
        <div class="actions">
          <label class="small"><input type="checkbox" data-act="all" ${c && c === n ? 'checked' : ''}> 全選</label>
          <button class="btn btn-ghost btn-sm" data-act="remove" ${c ? '' : 'disabled'}>刪除勾選的（${c}）</button>
          <button class="btn btn-primary btn-sm" data-act="csv">⬇ 匯出清單 CSV${c ? `（勾選的 ${c} 個）` : ''}</button>
        </div>
        <ul class="mine trip-list">${S.items.map(item)}</ul>
        <p class="small">CSV 用 Excel 就能打開，已查證的景點不會匯出。座標與縣市是程式向 OpenStreetMap 查的，沒查到就空白。</p>`
      : html`<p>還沒收藏任何景點。到 <a href="./add.html">新增景點</a> 輸入想去的地方，整理好按「收藏」，或到「資料庫已查證」頁籤收藏。</p>`}
    </section>`}`);
}

function exportCsv() {
  // 已查證的景點不用再查證，匯出時略過
  const list = S.items.filter((i) => i.plan && stageOf(S.index, i) !== 'verified' && (!S.checked.size || S.checked.has(i.id)));
  if (!list.length) return alert('沒有需要查證的景點：已查證的景點不會匯出。');
  const csv = toCsv(list.map((i) => csvRow(S.index, i, cachedGeo(i.plan.center.query))));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `我的收藏-${new Date().toLocaleDateString('sv')}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

app.addEventListener('change', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'check') { b.checked ? S.checked.add(b.dataset.v) : S.checked.delete(b.dataset.v); render(); }
  if (b.dataset.act === 'all') { S.checked = b.checked ? new Set(S.items.map((i) => i.id)) : new Set(); render(); }
});
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'csv') return exportCsv();
  if (b.dataset.act === 'tab') {
    S.tab = b.dataset.v === 'db' ? 'db' : 'mine';
    history.replaceState(null, '', S.tab === 'db' ? '#db' : location.pathname + location.search);
    return render();
  }
  if (b.dataset.act === 'adddb') return addFromDb(b.dataset.v);
  if (b.dataset.act !== 'remove' || !S.checked.size) return;
  // 景點收藏就是景點存放的地方（2026-11-24 使用者決定）：移除＝刪除，自己建立的景點介紹一起刪掉
  // （網站沒有其他頁面列出景點介紹，只從清單拿掉的話等於找不回來，反而讓人誤會）
  const sel = S.items.filter((i) => S.checked.has(i.id));
  const names = sel.map((i) => i.plan?.title || i.id).join('、');
  if (!confirm(`刪除 ${sel.length} 個景點？（${names}）\n\n刪掉後找不回來；要再收藏得重新新增，或回推薦它的景點按「☆ 收藏這個景點」。`)) return;
  for (const i of sel) if (i.own && !i.pick) deleteMyPlan(i.id);   // 自己建立的介紹一起刪掉（內建範例只從清單拿掉）
  removeFromTrip([...S.checked]);
  removePicks([...S.checked]);
  S.checked.clear();
  load();
});

load();
