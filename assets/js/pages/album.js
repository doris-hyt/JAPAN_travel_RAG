// 明信片（2026-11-30）：左邊依地區分類，右邊是那個地區的明信片列表；選一張，卡片點一下翻面，在背面寫字。
// 背面寫的字只存在這個瀏覽器（localStorage，store.js 的 cardtext）。資料在 data/postcards.json。
import { html } from '../util.js';
import { getCardText, setCardText } from '../store.js';
import { loadPostcards, regionsOf, inRegion, cleanText, TEXT_MAX } from '../postcards.js';
import { postcardImage, downloadBlob } from '../cardimage.js';

const app = document.getElementById('app');
const S = { all: [], region: null, picked: null, flipped: false };
const set = (el, tpl) => { el.innerHTML = String(tpl); };

async function init() {
  const { ok, errors } = await loadPostcards();
  S.all = ok; S.errors = errors;
  const id = new URLSearchParams(location.search).get('card');
  const p = ok.find((x) => x.id === id);
  S.region = p ? p.region : regionsOf(ok)[0]?.region ?? null;
  S.picked = p ? p.id : null;
  render();
}

function sideHtml() {
  return html`<nav class="pc-side" aria-label="依地區分類"><h2 class="pc-side-title">地區</h2>
    <ul>${regionsOf(S.all).map((r) => html`<li><button type="button" class="${r.region === S.region ? 'on' : ''}" data-region="${r.region}" aria-pressed="${r.region === S.region}">${r.region}<span class="pc-count">${r.count}</span></button></li>`)}</ul></nav>`;
}

function listHtml() {
  const items = inRegion(S.all, S.region);
  return html`<h2 class="pc-main-title">${S.region}的明信片</h2>
    <p class="small">選一張明信片，點一下卡片就能翻到背面寫字。</p>
    <ul class="pc-list">${items.map((p) => html`<li><button type="button" class="pc-thumb" data-pick="${p.id}"><img src="${p.file}" alt="${p.alt}" loading="lazy"><span>${p.title}</span></button></li>`)}</ul>`;
}

function cardHtml(p) {
  const text = getCardText(p.id);
  const front = !S.flipped;
  return html`<button type="button" class="back-link-btn text-btn" data-act="list">← 回${p.region}的明信片列表</button>
    <div class="flip ${S.flipped ? 'flipped' : ''}">
      <div class="flip-inner">
        <button type="button" class="flip-face flip-front" data-act="flip" aria-label="翻到背面寫字" ${front ? '' : 'inert'}><img src="${p.full}" alt="${p.alt}"><span class="flip-hint">點一下翻面寫字</span></button>
        <div class="flip-face flip-back" ${front ? 'inert' : ''}>
          <div class="back-msg"><label class="sr-only" for="msg">寫在明信片背面的字</label>
            <textarea id="msg" maxlength="${TEXT_MAX}" placeholder="寫幾句話給自己或朋友…" data-id="${p.id}">${text}</textarea>
            <span class="back-count small" id="cnt">${[...text].length} / ${TEXT_MAX}</span></div>
          <div class="back-side"><div class="back-stamp" aria-hidden="true"><img src="./assets/img/mascot-avatar.png" alt="" width="64" height="64"></div>
            <button type="button" class="btn btn-ghost btn-sm" data-act="flip">↺ 翻回正面</button></div>
        </div>
      </div>
    </div>
    <div class="pc-actions">
      <span class="small">${p.title}　下載：</span>
      <a class="btn btn-ghost btn-sm" href="${p.full}" download="${p.download}">⬇ 正面</a>
      <button type="button" class="btn btn-ghost btn-sm" data-dl="back">⬇ 背面（含寫的字）</button>
      <button type="button" class="btn btn-primary btn-sm" data-dl="both">⬇ 正反兩面（一張圖）</button>
    </div>
    <p class="small pc-dlmsg" id="dlmsg" role="status"></p>`;
}

function render() {
  if (!S.all.length) {
    return set(app, html`<section class="plan-head"><h1>小柴的明信片</h1></section><section class="panel"><p>還沒有明信片。${S.errors?.length ? html`（${S.errors.join('；')}）` : ''}</p></section>`);
  }
  const p = S.all.find((x) => x.id === S.picked);
  set(app, html`
    <section class="plan-head"><h1>小柴的明信片</h1>
      <p class="small">左邊選地區，右邊挑明信片，點一下卡片翻到背面寫字。寫的字只存在這個瀏覽器，不會上傳。</p></section>
    ${S.errors?.length ? html`<p class="notice soft">有 ${S.errors.length} 筆明信片資料有問題，已略過：${S.errors.join('；')}</p>` : ''}
    <div class="pc-layout">${sideHtml()}<section class="pc-main">${p ? cardHtml(p) : listHtml()}</section></div>`);
  if (p && S.flipped) document.getElementById('msg')?.focus({ preventScroll: true });
}

app.addEventListener('click', (e) => {
  const region = e.target.closest('[data-region]');
  if (region) { S.region = region.dataset.region; S.picked = null; S.flipped = false; return render(); }
  const pick = e.target.closest('[data-pick]');
  if (pick) { S.picked = pick.dataset.pick; S.flipped = false; return render(); }
  const dl = e.target.closest('[data-dl]');
  if (dl) return download(dl.dataset.dl, dl);
  const act = e.target.closest('[data-act]');
  if (!act) return;
  if (act.dataset.act === 'list') { S.picked = null; S.flipped = false; return render(); }
  if (act.dataset.act === 'flip') {
    S.flipped = !S.flipped;
    // 只切換樣式（不重畫整頁），翻轉才有動畫
    const flip = app.querySelector('.flip');
    flip.classList.toggle('flipped', S.flipped);
    flip.querySelector('.flip-front').toggleAttribute('inert', S.flipped);
    flip.querySelector('.flip-back').toggleAttribute('inert', !S.flipped);
    if (S.flipped) setTimeout(() => document.getElementById('msg')?.focus({ preventScroll: true }), 350);
  }
});

// 下載背面／正反兩面：用目前輸入框裡的字（沒翻到背面過就用存起來的）畫成 PNG
async function download(which, btn) {
  const p = S.all.find((x) => x.id === S.picked);
  const msg = document.getElementById('dlmsg');
  const ta = document.getElementById('msg');
  const text = cleanText(ta ? ta.value : getCardText(p.id));
  btn.disabled = true; msg.textContent = '正在產生圖片…';
  try {
    const blob = await postcardImage({ frontSrc: p.full, text, stampSrc: './assets/img/mascot-avatar.png', which });
    downloadBlob(blob, `${p.title}-${which === 'both' ? '正反兩面' : '背面'}.png`);
    msg.textContent = text ? '' : '提醒：背面還沒寫字，下載的是空白背面。';
  } catch (err) { msg.textContent = `下載失敗：${err.message}`; } finally { btn.disabled = false; }
}

// 邊寫邊存（存的是整理過的版本），旁邊的字數照輸入框顯示
app.addEventListener('input', (e) => {
  const ta = e.target.closest('#msg');
  if (!ta) return;
  if (!setCardText(ta.dataset.id, cleanText(ta.value))) document.getElementById('cnt').textContent = '這個瀏覽器存不下（可能是無痕模式），重新整理後會不見';
  else document.getElementById('cnt').textContent = `${[...ta.value].length} / ${TEXT_MAX}`;
});

init();
