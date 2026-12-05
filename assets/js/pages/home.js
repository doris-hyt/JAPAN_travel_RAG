// 首頁：可點選的日本地圖（47 都道府縣，依 8 大地區上色）。點一個縣市選取、再點一次取消；
// 有資料的縣市在旁邊列出區域卡片，沒資料的只顯示「尚未收錄」。
// 邊界來自 OpenStreetMap（geoBoundaries），由 scripts/build-japan-map.mjs 轉成 ../japan-map.js；縣市一律用代碼識別。
// 哪些縣市有資料全部由 ../areas.js 從檢索索引算出，不寫死在地圖樣式裡。單選；之後要多選，把 S.sel 改成 Set 即可。
import { html, raw } from '../util.js';
import { loadDataset } from '../dataset.js';
import { sourceLine } from '../chatview.js';
import { areasFromIndex } from '../areas.js';
import { PREFS, REGIONS, VIEWBOX, INSET } from '../japan-map.js';
import { loadCollected, fillPrefs, prefStats } from '../collect.js';
import { getOnlyVerified, setOnlyVerified } from '../store.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const S = { byCode: new Map(), sel: null, hover: null, collected: [], stats: new Map(), only: getOnlyVerified() };
const byCode = new Map(PREFS.map((p) => [p.code, p]));

async function init() {
  try {
    S.index = await loadDataset();
    S.byCode = areasFromIndex(S.index).byCode;
  } catch (e) {
    return set(app, html`<section class="panel"><h2>資料讀取失敗</h2><p>${e.message}</p></section>`);
  }
  S.sel = codeFromHash();
  S.collected = await loadCollected();
  restat();
  render();
  // 收藏裡還沒查過縣市的，背景補查（每秒一個），查完更新地圖
  const todo = S.collected.filter((it) => it.pref == null);
  if (todo.length) fillPrefs(todo, () => { restat(); render(); });
}

// 每個縣市的景點數：已查證（資料庫）＋待查證與待補充（我的收藏；勾「只看已查證」就不算）
function restat() { S.stats = prefStats(S.index, S.collected, { mine: !S.only }); }
const st = (code) => S.stats.get(code) || { verified: [], pending: [] };
const total = (code) => st(code).verified.length + st(code).pending.length;

// 網址 #13 記住選了哪個縣市（重新整理、分享連結都停在同一個）
function codeFromHash() {
  const c = Number(location.hash.slice(1));
  return byCode.has(c) ? c : null;
}

// 有資料＝資料庫有這個縣市的區域或景點，或（沒勾「只看已查證」時）收藏了這個縣市的景點
const count = (code) => S.byCode.get(code)?.length || 0;
const has = (code) => count(code) > 0 || total(code) > 0;
const labelOf = (p) => {
  if (!has(p.code)) return `${p.full}：尚未收錄`;
  const { verified, pending } = st(p.code);
  const drafts = pending.filter((x) => x.pick).length, todo = pending.length - drafts;
  return `${p.full}：${total(p.code)} 個景點（已查證 ${verified.length}${todo ? `、待查證 ${todo}` : ''}${drafts ? `、待補充 ${drafts}` : ''}）`;
};

function mapSvg() {
  const [ix, iy, iw, ih] = INSET;
  const sel = S.sel != null ? byCode.get(S.sel) : null;
  // 每個縣市一個 path；有資料的另外標名字。選取的縣市再畫一次外框放最上層，免得粗框被鄰縣蓋住
  return raw(`<svg class="jp-map" viewBox="${VIEWBOX.join(' ')}" role="group" aria-label="日本地圖，點縣市選取">
    <rect class="inset" x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="10"></rect>
    <text class="inset-label" x="${ix + 12}" y="${iy + 24}">沖繩・奄美</text>
    ${PREFS.map((p) => `<path class="pref r-${p.region}${has(p.code) ? ' has' : ''}${p.code === S.sel ? ' sel' : ''}" d="${p.d}"
      data-code="${p.code}" tabindex="0" role="button" aria-pressed="${p.code === S.sel}" aria-label="${labelOf(p)}"><title>${labelOf(p)}</title></path>`).join('')}
    ${PREFS.filter((p) => p.dInset).map((p) => `<path class="inset-outline" d="${p.dInset}"></path>`).join('')}
    ${sel ? `<path class="sel-outline" d="${sel.d}"></path>` : ''}
    ${labelsSvg()}
  </svg>`);
}

// 有資料的縣市標名字：東京、神奈川這種小縣市名字會疊在一起，所以拉到東邊海上，用短線連回去；由北往南排、互相錯開
function labelsSvg() {
  const items = PREFS.filter((p) => has(p.code)).sort((a, b) => a.cy - b.cy);
  let lastY = -Infinity;
  return items.map((p) => {
    const y = Math.max(p.cy, lastY + 30); lastY = y;
    const x = p.cx + 95;
    return `<line class="label-line" x1="${p.cx}" y1="${p.cy}" x2="${x - 6}" y2="${y}"></line>
      <circle class="label-dot" cx="${p.cx}" cy="${p.cy}" r="3.5"></circle>
      <text class="pref-label${p.code === S.sel ? ' on' : ''}" x="${x}" y="${y}" data-code="${p.code}">${p.full}${total(p.code) ? `<tspan class="pref-count" dx="6">${total(p.code)}</tspan>` : ''}</text>`;
  }).join('');
}

function legendHtml() {
  return html`<ul class="map-legend">
    ${REGIONS.map(([id, name]) => html`<li><span class="key r-${id}"></span>${name}</li>`)}
    <li><span class="key faded"></span>淡色＝尚未收錄</li>
  </ul>`;
}

function areaCard(a) {
  const q = `${a.area}有什麼好玩的？`;
  return html`<article class="area-card">
    <h3>${a.area}${a.days.map((n) => html` <a class="badge badge-type" href="./itinerary.html?trip=${encodeURIComponent(a.trip)}#day${n}" title="在旅遊行程的 Day ${n}">Day ${n}</a>`)}</h3>
    <p>${a.intro}</p>
    ${a.spots.length
      ? html`<p class="spot-chips">${a.spots.map((s) => html`<span class="spot-chip">${s}</span>`)}</p>`
      : html`<p class="small">整理自旅遊攻略，還沒有個別景點頁。</p>`}
    <div class="actions">
      <a class="btn btn-ghost btn-sm" href="./chat.html?q=${encodeURIComponent(q)}">AI 旅遊助手</a>
      ${a.days.length ? html`<a class="btn btn-ghost btn-sm" href="./itinerary.html?trip=${encodeURIComponent(a.trip)}#day${a.days[0]}">看行程 Day ${a.days[0]}</a>` : ''}
    </div>
  </article>`;
}

// 縣市資訊卡：景點總數、已查證、待查證、查證進度。點卡片不會跳頁（2026-12-02 使用者決定）：
// 列表裡點卡片＝在地圖上選這個縣市；要看景點明細，按卡片下方的按鈕才到縣市景點頁
function prefCard(p, selectable = false) {
  const { verified, pending } = st(p.code);
  const n = total(p.code);
  return html`<div class="pref-card${selectable ? ' pickable' : ''}" ${selectable ? raw(`data-pick="${p.code}" role="button" tabindex="0" aria-label="選取${p.full}"`) : ''}>
    <span class="pref-card-head"><strong>${p.full}</strong><span class="pill">${n} 個景點</span></span>
    <span class="pref-card-nums small"><span>已查證 ${verified.length}</span>${S.only ? '' : html`<span>待查證 ${pending.filter((x) => !x.pick).length}</span>${pending.some((x) => x.pick) ? html`<span>待補充 ${pending.filter((x) => x.pick).length}</span>` : ''}`}</span>
    <progress class="verify-bar" max="${n || 1}" value="${verified.length}" aria-label="${p.full}查證進度 ${verified.length} / ${n}"></progress>
    <span class="pref-card-foot"><span class="small">查證完成 ${n ? Math.round((verified.length / n) * 100) : 0}%</span>
      <a class="btn btn-ghost btn-sm" href="./pref.html?code=${p.code}">看景點明細 →</a></span>
  </div>`;
}

function panelHtml() {
  const list = PREFS.filter((p) => has(p.code)).sort((a, b) => total(b.code) - total(a.code));
  if (S.sel == null) {
    return html`<h2>點地圖選一個縣市</h2>
      <p class="small">${S.only ? '深色的縣市有已查證的景點' : '深色的縣市有景點（不論查證了沒）'}，名字旁的數字是景點數；淡色的還沒收錄。</p>
      ${list.length ? html`<div class="pref-cards">${list.map((x) => prefCard(x, true))}</div>` : html`<p>目前沒有收錄任何縣市。</p>`}`;
  }
  const p = byCode.get(S.sel);
  const areas = S.byCode.get(S.sel) || [];
  return html`<p class="selected-chip">已選取：<strong>${p.full}</strong>
      <button class="chip-x" type="button" data-pick="${p.code}" aria-label="取消選取 ${p.full}">×</button></p>
    ${has(p.code) ? html`<div class="pref-cards">${prefCard(p)}</div>` : ''}
    ${areas.length
      ? html`<h2>${p.full} <span class="pill">${areas.length} 個區域</span></h2><div class="area-list">${areas.map(areaCard)}</div>`
      : has(p.code) ? html`<p class="small">資料庫還沒有這個縣市的區域介紹，收藏的景點查證後才會出現在這裡。</p>`
        : html`<h2>${p.full}</h2><p>這個縣市還沒有收錄資料。可以到 <a href="./add.html">新增景點</a> 收藏想去的地方。</p>
        <p class="small">目前收錄：${list.map((x) => x.full).join('、')}。</p>`}`;
}

function render() {
  const hover = S.hover != null ? byCode.get(S.hover) : null;
  set(app, html`${sourceLine(S.index)}<section class="home-map">
    <div class="panel map-panel">
      <div class="map-head"><h2>選擇日本地區</h2>
        <label class="switch small"><input type="checkbox" data-act="only" ${S.only ? 'checked' : ''}> 只看已查證</label></div>
      <p class="map-hover small" aria-hidden="true">${hover ? labelOf(hover) : '移到或點縣市會顯示名稱'}</p>
      ${mapSvg()}
      ${legendHtml()}
      <p class="small attribution">地圖資料 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>（經 geoBoundaries 取得，ODbL）</p>
    </div>
    <div class="panel area-panel" id="areas" aria-live="polite">${panelHtml()}</div>
  </section>`);
}

// 選取／取消（單選；再點一次同一個就取消）
function pick(code) {
  S.sel = S.sel === code ? null : code;
  history.replaceState(null, '', S.sel != null ? `#${S.sel}` : location.pathname + location.search);
  render();
  const again = app.querySelector(`path[data-code="${code}"]`);
  if (again && document.activeElement !== again && S.keyboard) again.focus({ preventScroll: true });
  // 手機上資訊面板在地圖下面，選了就捲過去
  if (S.sel != null && window.matchMedia('(max-width: 760px)').matches) document.getElementById('areas')?.scrollIntoView({ behavior: 'smooth' });
}

app.addEventListener('change', (e) => {
  if (!e.target.matches('[data-act="only"]')) return;
  S.only = e.target.checked;
  setOnlyVerified(S.only);
  restat(); render();
  app.querySelector('[data-act="only"]')?.focus();
});
app.addEventListener('click', (e) => {
  if (e.target.closest('a')) return;   // 卡片裡的「看景點明細」是連結，照常跳頁，不要順便選取
  const t = e.target.closest('[data-code], [data-pick]');
  if (!t) return;
  S.keyboard = false;
  pick(Number(t.dataset.code || t.dataset.pick));
});
app.addEventListener('keydown', (e) => {
  const t = e.target.closest('path[data-code]') || (e.target.matches('.pref-card.pickable') ? e.target : null);
  if (!t || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  S.keyboard = true;
  pick(Number(t.dataset.code || t.dataset.pick));
});
// 滑鼠移入或鍵盤移到縣市：上方顯示名稱（只改那一行字，不整頁重畫，免得 hover 一直閃）
const showHover = (e) => {
  const t = e.target.closest?.('path[data-code]');
  const line = app.querySelector('.map-hover');
  if (!line) return;
  line.textContent = t ? labelOf(byCode.get(Number(t.dataset.code))) : '移到或點縣市會顯示名稱';
};
app.addEventListener('pointerover', showHover);
app.addEventListener('focusin', showHover);
window.addEventListener('hashchange', () => { S.sel = codeFromHash(); render(); });

init();
