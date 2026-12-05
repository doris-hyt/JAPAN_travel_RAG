// 新增景點頁：輸入景點與想法 → AI 整理成景點介紹（AI 呼叫 ①）→ 預覽 → 加入景點收藏。
// 也用來幫「待補充」的景點補介紹：add.html?name=北一硝子&pick=<待補充那筆的 id>，收藏後那筆待補充會被換掉。
// 收藏後存成使用者的計畫（格式同 data/plans）。附近推薦是「靈感清單」（依類別分組、不驗證距離），預覽時就能勾選要一起收藏的。
import { html } from '../util.js';
import { draftToPlan, AI_ERRORS, isTip, displayRegion } from '../schema.js';
import { nearbyUrl } from '../links.js';
import { getKey, getMyPlans, saveMyPlan, addToTrip, getTrip, addPick, pickId, getPicks, removePicks } from '../store.js';
import { STAGES, LlmError } from '../llm.js';
import { generateSpotCard, checkDraftText, MAX_NAME, MAX_NOTE, KINDS, REGION_PATTERN } from '../spotcard.js';
import { geocode } from '../geo.js';
import { groupNearby, loadCollected, collectedNames, pickToPlan } from '../collect.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const $ = (id) => document.getElementById(id);
const dataUrl = (p) => new URL(`../../../data/${p}`, import.meta.url).href;
const TYPE_LABEL = { place: '地點', activity: '活動' };
const TAG_LABEL = { food: '美食', culture: '人文', nature: '自然', shopping: '購物', photo: '拍照' };

const S = { builtinIds: [], draft: null, sample: false, input: { name: '', note: '', region: '', kind: '景點' }, busy: false, picks: new Set(), mine: collectedNames([]) };

async function init() {
  try {
    const r = await fetch(dataUrl('plans/index.json'));
    if (!r.ok) throw new Error(r.status);
    S.builtinIds = await r.json();
  } catch {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>請用 <code>python -m http.server 8000</code> 開啟網站，不要直接雙擊 HTML 檔。</p></section>`);
  }
  // 從「待補充」的景點過來：名稱先填好
  const q = new URLSearchParams(location.search);
  S.fromPick = getPicks().find((p) => p.id === q.get('pick')) || null;
  if (q.get('name')) S.input.name = q.get('name').slice(0, MAX_NAME);
  // 待補充的景點：地區、類型也帶過來（類型：美食 → 餐廳）
  if (S.fromPick) {
    S.input.region = displayRegion(S.fromPick.region);
    if (KINDS.some((k) => k[1] === S.fromPick.category)) S.input.kind = S.fromPick.category;
  }
  try { S.mine = collectedNames(await loadCollected()); } catch { /* 讀不到就不排除 */ }
  render();
}

// 地區欄位的建議選項：用過的地區（我的景點、靈感清單收藏）
function knownRegions() {
  return [...new Set([...getMyPlans().map((p) => p.region), ...getPicks().map((p) => p.region)].filter(Boolean).map(displayRegion))].slice(0, 20);
}

function render() {
  const hasKey = !!getKey();
  set(app, html`
    <section class="plan-head"><h1>新增景點</h1>
      <p class="small">輸入想去的景點或活動，AI 會整理成景點介紹（簡介、怎麼逛、附近推薦）。全世界的景點都可以輸入。</p></section>
    ${S.fromPick ? html`<p class="notice soft">「${S.fromPick.name}」目前是 <span class="badge badge-warn">待補充</span>（從「${S.fromPick.from_title}」推薦，只有名稱）。按「請 AI 整理」補上介紹，收藏後會變成 <span class="badge badge-mute">待查證</span>。</p>` : ''}
    ${hasKey ? '' : html`<p class="notice soft">還沒設定 Groq 金鑰，AI 沒辦法整理。先到 <a href="./settings.html">設定</a> 貼上金鑰，或按下面的「先看範例」。</p>`}
    <form class="panel" id="form" autocomplete="off">
      <label class="field">地區（必填）
        <input class="input" id="region" maxlength="30" required pattern="${REGION_PATTERN}" title="請寫成「國家,城市」，例如 日本,小樽" list="region-list" placeholder="國家,城市，例如：日本,小樽" value="${S.input.region}">
        <datalist id="region-list">${knownRegions().map((r) => html`<option value="${r}"></option>`)}</datalist>
        <span class="small">AI 沒有網路，只靠印象猜，不寫地區會猜錯城市。用「,」分開國家和城市。</span>
      </label>
      <label class="field">類型（必選）
        <select class="input" id="kind" required>${KINDS.map(([label, cat]) => html`<option value="${cat}" ${S.input.kind === cat ? 'selected' : ''}>${label}</option>`)}</select>
      </label>
      <label class="field">景點或活動名稱（必填）
        <input class="input" id="name" maxlength="${MAX_NAME}" required placeholder="例如：鶴岡八幡宮、錦市場；連鎖店請寫分店，例如：北菓楼 小樽運河店" value="${S.input.name}">
      </label>
      <label class="field">你的想法（選填）
        <textarea id="note" rows="3" maxlength="${MAX_NOTE}" placeholder="例如：朋友推薦的、想拍千本鳥居">${S.input.note}</textarea>
      </label>
      <div class="actions">
        <button class="btn btn-primary" type="submit" ${hasKey && !S.busy ? '' : 'disabled'}>✨ 請 AI 整理</button>
        <button class="btn btn-ghost" type="button" data-act="sample" ${S.busy ? 'disabled' : ''}>先看範例（不呼叫 AI）</button>
      </div>
    </form>
    <div id="result" aria-live="polite"></div>`);
}

function showError(err) {
  const stage = err instanceof LlmError ? STAGES[err.stage] : '未知';
  const canRetry = !(err instanceof LlmError) || !['key', 'template'].includes(err.stage);
  const offTopic = err instanceof LlmError && Object.values(AI_ERRORS).includes(err.message);
  set($('result'), html`
    <section class="panel">
      <h2>這次沒有成功 <span class="badge badge-bad">停在「${stage}」</span></h2>
      <p>${err.message}</p>
      ${err instanceof LlmError && err.stage === 'validate' ? html`<p class="notice soft">這是 AI 寫的內容沒通過程式檢查，不是你輸入的問題。按「再試一次」讓 AI 重寫，通常第二次就會過。</p>` : ''}
      ${err.details && err.details.length ? html`<details><summary>看詳細原因</summary><ul class="errors">${err.details.map((d) => html`<li>${d}</li>`)}</ul></details>` : ''}
      <div class="actions">
        ${canRetry && !offTopic ? html`<button class="btn btn-primary" data-act="retry">再試一次</button>` : ''}
        ${err.stage === 'key' || err.stage === 'http' ? html`<a class="btn btn-ghost" href="./settings.html">去設定金鑰</a>` : ''}
      </div>
    </section>`);
}

// 儲存鈕的字照實際會發生的事寫：已經在景點收藏的景點（補介紹、或重新整理同一個景點）不再寫「收藏」
function saveButton(d) {
  const extra = S.picks.size ? `（含 ${S.picks.size} 個附近景點）` : '';
  if (S.fromPick) return html`<button class="btn btn-primary" data-act="save">💾 存成「${S.fromPick.name}」的介紹${extra}</button>
    <span class="small">它已經在景點收藏，存好後從「待補充」變成「待查證」。</span>`;
  if (S.mine.has({ name: d.title, query: d.center.query })) return html`<button class="btn btn-primary" data-act="save">💾 更新這個景點的介紹${extra}</button>
    <span class="small">「${d.title}」已經在景點收藏，存的時候會問你要不要用這次的內容取代。</span>`;
  return html`<button class="btn btn-primary" data-act="save">★ 加入景點收藏${extra}</button>`;
}

// 類型建議「用 Google 地圖找」的中心點：景點的查詢名稱（名稱帶分店名，AI 會保留在 center.query）
const anchorNow = () => String(S.draft.center.query || S.draft.center.name || '').replace(/,\s*/g, ' ');

function preview() {
  const d = S.draft;
  set($('result'), html`
    <section class="panel spotcard">
      <div class="tags">
        <span class="badge badge-type">${TYPE_LABEL[d.type]}</span>
        <span class="badge badge-mute">${d.region}</span>
        ${S.sample ? html`<span class="badge badge-warn">範例資料</span>` : html`<span class="badge badge-warn">AI 整理・僅供參考</span>`}
      </div>
      <h2>${d.title}</h2>
      ${S.input.note && !S.sample ? html`<p class="panel note">${S.input.note}</p>` : ''}
      ${d.storeWarnings ? html`<p class="notice soft">⚠️ 這是一家店，AI 沒有網路，不可能知道店內的細節。介紹裡的「${d.storeWarnings.join('、')}」這類字眼只是它的想像，不要當真；收藏後經過查證才算數。</p>` : ''}
      <p>${d.summary}</p>
      <h3>怎麼逛 <span class="pill">建議停留 ${d.stay_time}</span></h3>
      <ol class="route">${d.route.map((r) => html`<li>${r}</li>`)}</ol>
      ${d.tips.length ? html`<h3>小提醒</h3><ul>${d.tips.map((t) => html`<li>${t}</li>`)}</ul>` : ''}
      <h3>靈感清單 <span class="badge badge-warn">AI 推薦・未查證</span></h3>
      <p class="small">AI 想到的附近去處，只當靈感，名稱和距離都還沒查證。想去的景點按「☆ 收藏」，會跟這個景點一起收進景點收藏（待補充）。美食、咖啡廳甜點、購物、活動只給「類型建議」、不給店名（AI 沒有網路，店名常是編的、店也可能歇業）；在地圖上找到想去的店，收藏這個景點之後，到它的頁面（景點收藏 → 點景點）輸入店名就能加進景點收藏；具體店家查證時由收藏庫用 Google 地圖確認營業中。</p>
      ${groupNearby(d.nearby).map(([cat, list]) => html`<h4>${cat}</h4>
      <ul class="mine pick-list">${list.map((n) => html`<li><span><strong>${n.name}</strong>${n.basis ? html`　<span class="badge badge-type">${n.basis}</span>` : ''}${isTip(n) ? html`　<span class="badge badge-mute">類型建議</span>` : ''}　<span class="small">${n.tags.map((t) => TAG_LABEL[t]).join('・')}</span><br><span class="small">${n.reason}</span></span>
        ${isTip(n) ? html`<a class="btn btn-sm btn-ghost" href="${nearbyUrl(n.query, anchorNow())}" target="_blank" rel="noopener">🔎 用 Google 地圖找</a>`
          : S.mine.has(n) ? html`<span class="badge badge-ok">✓ 已在景點收藏</span>`
          : html`<button class="btn btn-sm ${S.picks.has(n.name) ? 'btn-ghost' : 'btn-primary'}" data-act="togglepick" data-v="${n.name}" aria-pressed="${S.picks.has(n.name) ? 'true' : 'false'}">${S.picks.has(n.name) ? '★ 已選（取消）' : '☆ 收藏'}</button>`}</li>`)}</ul>`)}
      <p class="small">營業時間和門票不由 AI 提供，請自己到地圖查。</p>
      <div class="actions">
        ${saveButton(d)}
        ${S.sample ? '' : html`<button class="btn btn-ghost" data-act="retry">不喜歡，重新整理</button>`}
      </div>
    </section>`);
}

async function run(fn) {
  S.busy = true;
  S.input = { name: $('name').value.trim(), note: $('note').value, region: $('region').value.trim(), kind: $('kind').value };
  render();
  set($('result'), html`<section class="panel"><p>⏳ ${S.sample ? '載入範例…' : 'AI 整理中，大約 5–15 秒…'}</p></section>`);
  try {
    S.draft = await fn(); S.picks = new Set();
    // 手動輸入的名稱剛好是待補充的景點：當成幫它補介紹（存好後那筆待補充換掉，不會重複）
    if (!S.fromPick && !S.sample) S.fromPick = getPicks().find((p) => collectedNames([{ plan: pickToPlan(p) }]).has({ name: S.draft.title, query: S.draft.center.query })) || null;
    preview();
  }
  catch (err) { S.draft = null; showError(err); }
  finally { S.busy = false; const b = app.querySelector('#form [type=submit]'); if (b) b.disabled = !getKey(); app.querySelector('[data-act=sample]').disabled = false; }
}

// 已經收藏的景點名稱一起交給 AI，請它推薦別的地方（畫面上也會再標一次）
const callAi = () => run(() => generateSpotCard({ name: S.input.name, note: S.input.note, exclude: S.mine.names, region: S.input.region, kind: S.input.kind }));
const loadSample = () => run(async () => {
  const r = await fetch(dataUrl('samples/spot-draft.json'));
  if (!r.ok) throw new Error('讀不到範例資料 data/samples/spot-draft.json');
  return checkDraftText(await r.text());
});

// 預覽時選的附近景點一起收藏（只記名稱、查詢名稱、從哪張卡推薦、推薦理由）
function savePicks(plan) {
  for (const n of S.draft.nearby.filter((x) => S.picks.has(x.name))) {
    addPick({ id: pickId(plan.id, n.name), name: n.name, query: n.query, from: plan.id, from_title: plan.title, region: plan.region,
      category: n.category, basis: n.basis, reason: n.reason, tags: n.tags, from_query: plan.center.query, added: new Date().toLocaleDateString('sv') });
  }
}

async function save() {
  const existingIds = [...S.builtinIds, ...getMyPlans().map((p) => p.id)];
  const plan = draftToPlan(S.draft, { userNote: S.sample ? '' : S.input.note.trim(), existingIds });
  if (S.sample) plan.sources = ['範例資料（不是 AI 即時產生）'];
  // 同一個景點收藏過（名稱或地圖查詢名稱一樣）：問要不要用這次的內容取代，不要多一張重複的卡
  const same = (a, b) => String(a || '').replace(/\s/g, '') === String(b || '').replace(/\s/g, '');
  // 只比對還在景點收藏裡的（已經刪掉的不算）
  const inTripIds = new Set(getTrip().ids);
  const old = getMyPlans().find((p) => p && inTripIds.has(p.id) && (same(p.title, plan.title) || same(p.center?.query, plan.center.query)));
  if (old) {
    if (!confirm(`「${old.title}」已經收藏過了。\n\n按「確定」用這次 AI 整理的內容取代舊的那張；按「取消」保留舊的、不新增（這次選的附近景點一樣會收藏）。`)) {
      savePicks(old);
      location.href = `./plan.html?id=${encodeURIComponent(old.id)}`;
      return;
    }
    plan.id = old.id;   // 沿用舊 id：之前從這張卡收藏的附近景點、查證時寫進收藏庫的 site_ids 都還對得上
  }
  if (!saveMyPlan(plan) || !addToTrip(plan.id)) {
    return set($('result'), html`<p class="notice">存不進瀏覽器（空間滿了或瀏覽器擋住儲存），這次沒有收藏成功。</p>`);
  }
  savePicks(plan);
  // 幫待補充的景點補好介紹了：把原本那筆待補充換掉，清單不會重複
  if (S.fromPick) removePicks([S.fromPick.id]);
  // 順便由程式查座標與縣市，首頁地圖才知道要算在哪個縣市（查不到或網路有問題也照樣收藏，之後首頁會再查）
  S.busy = true;
  set($('result'), html`<section class="panel"><p>⏳ 已收藏，正在查「${plan.center.name}」在哪個縣市…</p></section>`);
  try { await geocode(plan.center.query, { needPref: true }); } catch { /* 之後再查 */ }
  location.href = `./plan.html?id=${encodeURIComponent(plan.id)}`;
}

app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (S.busy) return;
  S.sample = false;
  if (!$('name').value.trim() || !$('region').value.trim()) return;
  callAi();
});
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || S.busy) return;
  if (b.dataset.act === 'sample') { S.sample = true; loadSample(); }
  if (b.dataset.act === 'retry') {
    if (!$('form').reportValidity()) return;
    S.sample = false; callAi();
  }
  if (b.dataset.act === 'save') save();
  if (b.dataset.act === 'togglepick') { const v = b.dataset.v; S.picks.has(v) ? S.picks.delete(v) : S.picks.add(v); preview(); }
});

init();
