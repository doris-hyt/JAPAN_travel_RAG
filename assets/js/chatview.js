// 聊天的共用部分（聊天頁與行程頁都用）：一則問題的完整流程，以及訊息的畫面。
// 流程：prepare 的結果 → 沒金鑰就只列資料 → 呼叫 LLM → 校正與檢查 → 組成一則回答。
import { html, raw, esc } from './util.js';
import { getKey } from './store.js';
import { chat, loadPrompt, LlmError, STAGES } from './llm.js';
import { buildMessages, finalizeAnswer, normalizeCitations, fixNames, knownNames, reminders, sourceCards, suggestions, tripTable, tripRows, transportLines } from './chat.js';

// ---------- 問答流程 ----------
// createAsker 管一串對話；onChange 在每次狀態改變時呼叫（頁面拿來重畫）
// meta：每則訊息另外記的欄位（行程頁用來記「是在哪一天問的」）
export function createAsker({ index, prepareFn, onChange, meta = () => ({}) }) {
  const st = { msgs: [], busy: false, seq: 0, prompt: null, names: null };

  async function ask(question) {
    const q = String(question || '').trim();
    if (!q || st.busy) return;
    const prep = prepareFn(q);
    const tag = meta();
    // 用 push 包一層：同一題的問題與回答都帶 tag
    const push = (m) => { st.msgs.push({ ...tag, ...m }); return st.msgs[st.msgs.length - 1]; };
    push({ role: 'user', text: q });
    if (prep.kind === 'refuse') {
      push({ role: 'bot', kind: 'refuse', text: prep.message, why: prep.why });
      return onChange();
    }
    // 行程題（mode trip／day）的交通已經在時刻表裡，不重複列
    const showTransport = !['trip', 'day'].includes(prep.mode);
    if (!getKey()) {
      push({ role: 'bot', id: ++st.seq, kind: 'nokey', cards: sourceCards(prep.hits), transport: showTransport ? transportLines(index, prep.hits) : [] });
      return onChange();
    }
    const bot = push({ role: 'bot', id: ++st.seq, kind: 'pending' });
    st.busy = true;
    onChange();
    try {
      st.prompt ??= await loadPrompt('chat');
      // 溫度調低：這裡要的是照資料轉述，不是創作
      const out = await chat(buildMessages(st.prompt, q, prep.hits, prep.note), { json: false, maxTokens: 1500, temperature: 0.2 });
      st.names ??= knownNames(index);
      const { text, check } = finalizeAnswer(fixNames(normalizeCitations(out), st.names), prep.hits);
      Object.assign(bot, {
        kind: 'answer', text, problems: check.problems,
        // 聊天頁問「第幾天」時才在回答裡附時刻表；行程頁本身就有時刻表
        table: prep.mode === 'trip' && prep.hits.length === 1 ? tripTable(prep.hits[0].chunk) : null,
        day: prep.mode === 'trip' ? dayNumber(prep.hits[0].chunk) : null,
        trip: prep.mode === 'trip' ? (prep.hits[0].chunk.trip || String(prep.hits[0].chunk.id).split('#')[0]) : null,
        transport: showTransport ? transportLines(index, prep.hits, check.cited) : [],
        reminders: [...(prep.notice ? [prep.notice] : []), ...reminders(prep.hits, text, q, check.cited)],
        cards: sourceCards(prep.hits, check.cited),
        suggestions: suggestions(prep.hits, index).filter((s) => s !== q), // 不建議剛問過的同一題
      });
    } catch (err) {
      const isLlm = err instanceof LlmError;
      if (!isLlm) console.error(err); // 程式錯誤：留在主控台方便除錯
      Object.assign(bot, {
        kind: 'error', stage: isLlm ? STAGES[err.stage] : '程式',
        text: isLlm ? err.message : `程式出錯了（${err?.message || err}）。如果剛更新過網站，按 Ctrl+Shift+R 強制重新整理再試。`,
        // 只有金鑰真的有問題（沒設定、401、403）才叫使用者去設定頁；429 額度用完不是金鑰的錯
        toSettings: isLlm && (err.stage === 'key' || [401, 403].includes(err.status)),
      });
    } finally {
      st.busy = false;
      onChange();
    }
  }

  // keep：清除時要留下的訊息（行程頁「只清這一天」）；沒給就全部清掉
  return { st, index, ask, clear(keep = () => false) { st.msgs = st.msgs.filter(keep); onChange(); } };
}

const dayNumber = (c) => Number(c?.id?.match(/#day(\d)$/)?.[1]) || null;

// ---------- 畫面 ----------
// 頁首一行：用了匯入的景點包或行程包時說是哪一版（全部用內建資料就不顯示）；行程用到的地點景點資料裡沒有時提醒
export function sourceLine(index) {
  const src = index?.source;
  const warn = index?.warning ? html`<p class="notice soft">${index.warning}</p>` : '';
  if (!src || (!src.spots && !src.trips.length)) return warn;
  const day = (s) => String(s || '').slice(0, 10);
  return html`${warn}<p class="small db-line">📦 景點：<strong>${src.spots ? `${src.spots.name}（${day(src.spots.packed || src.spots.built)}）` : '內建資料'}</strong>
    ｜行程：<strong>${src.trips.length ? src.trips.map((t) => t.name).join('、') : '內建資料'}</strong>｜<a href="./settings.html#db">管理</a></p>`;
}

// 回答裡的 [S1] 變成可點的「出處1」：先跳脫再取代，所以不會放進任何 AI 寫的 HTML
const answerHtml = (text, id) => raw(esc(text).replace(/\[S(\d+)\]/g, `<a class="cite" href="#src-${id}-$1" title="看下面的出處 $1">出處$1</a>`));

// 資料來源：小字放在回答最下面。證據狀態、可靠度、提供者、收藏庫頁面不顯示（使用者決定，2026-11-23）；
// 這些仍在 sourceCards() 的資料裡，也照樣交給 AI
function cardsHtml(cards, id) {
  if (!cards?.length) return '';
  return html`<div class="ans-sources"><p class="ans-sources-title">資料來源</p>${cards.map((c) => html`
    <p class="src-row" id="src-${id}-${c.n}"><span class="cite">出處${c.n}</span> ${c.title}<span class="src-date">・資料日期 ${c.date || '未標示'}</span>
      ${c.sources.length ? html`<br>${c.sources.map((s, i) => html`${i ? '、' : ''}${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name} ↗</a>` : s.name}`)}` : ''}</p>`)}</div>`;
}

// 交通資訊卡：程式從路段資料寫，不經過 AI；不放地圖連結（地圖只會顯示一張空地圖）
const MODE_TAG = { 步行: '步行', 大眾運輸: '搭車' };
function transportHtml(lines) {
  if (!lines?.length) return '';
  return html`<div class="ans-transport"><p class="ans-label">🚶 建議交通方式</p>
    ${lines.map((l) => html`<div class="tr-row">
      <span class="tr-mode ${l.mode === '步行' ? 'walk' : 'ride'}">${MODE_TAG[l.mode] || l.mode || '交通'}</span>
      <span class="tr-route">${l.from && l.to ? `${l.from} → ${l.to}` : l.text}</span>
      ${l.minutes != null ? html`<span class="tr-time">${l.minutes} 分</span>` : ''}
      ${l.measured ? '' : html`<span class="small">（網頁寫的時間，沒有實測）</span>`}
      ${l.memo ? html`<p class="small tr-memo">${l.memo}</p>` : ''}
    </div>`)}
    <p class="small">${lines.some((l) => l.measured) ? `時間是 Google 地圖實測${lines[0].date ? `（查詢日 ${lines[0].date}）` : ''}，不含等車。` : ''}</p></div>`;
}

// 回答拆成「簡短結論」（第一句）與「詳細說明」（其餘）；出處標記跟著句子走
function splitAnswer(text) {
  const m = String(text).match(/^([\s\S]+?[。！？!?](?:\s*\[S\d+\])*)\s*([\s\S]*)$/);
  return m && m[2].trim() ? [m[1], m[2].trim()] : [String(text), ''];
}

// 行程時刻表：直接從收藏庫的表格畫，不經過 AI。表格只放「時間（時段）｜地點｜下一站」，說明不放進表格。
// selectable：行程頁用，地點可以點，點了在旁邊顯示說明（data-row＝第幾列）；selected＝目前選的列
export function tableHtml(t, { selectable = false, selected = null } = {}) {
  const rows = tripRows(t);
  if (!rows.length) return '';
  return html`<div class="trip-table"><table>
    <thead><tr><th>時間</th><th>地點</th><th>下一站</th></tr></thead>
    <tbody>${rows.map((r, i) => html`<tr class="${[r.stay ? 'stop' : 'pass', i === selected ? 'sel' : ''].join(' ')}">
      <td class="t">${r.time}</td>
      <td>${selectable
        ? html`<button class="row-btn" type="button" data-row="${i}" aria-pressed="${i === selected}">${r.place}${r.note ? html` <span class="info" aria-label="看說明">ⓘ</span>` : ''}</button>`
        : r.place}</td>
      <td class="next">${r.next ? html`<span class="to">→ ${r.next.to}</span><span class="how">${r.next.short}</span>` : ''}</td>
    </tr>`)}</tbody>
  </table></div>`;
}

// 旁邊的說明：選了某一列時顯示（行程頁）。canAsk＝收藏庫有這個地點的資料，可以把問題放進輸入框
export function rowDetailHtml(t, i, { canAsk = () => false } = {}) {
  const r = tripRows(t)[i];
  if (!r) return html`<p class="small">點表格裡的地點，這裡會顯示說明。</p>`;
  // 說明裡「見 東京-澀谷 店家候選清單」指的是收藏庫的頁面，網站點不開：拿掉這句，改放「問 AI 旅遊助手」按鈕
  const shop = String(r.note || '').match(/[，,]?\s*見\s*(\S+?)\s*店家候選清單/);
  const note = shop ? r.note.replace(/[（(]\s*([^（()）]*?)[，,]?\s*見\s*\S+?\s*店家候選清單\s*[）)]/, '（$1）').replace(shop[0], '') : r.note;
  const area = shop ? shop[1].replace(/^.*-/, '') : '';
  return html`<h3>${r.place}</h3>
    <p class="detail-time"><strong>${r.time}</strong>${r.stay ? html`（停留 ${r.stay} 分）` : ''}</p>
    ${note ? html`<p>${note}</p>` : html`<p class="small">這一站沒有特別說明。</p>`}
    ${area ? html`<button class="btn btn-ghost btn-sm" type="button" data-fill="${area}有什麼午餐、咖啡廳推薦？">AI 旅遊助手：${area}有什麼店可以去</button>` : ''}
    ${r.next ? html`<p class="small"><strong>下一站：</strong>${r.next.to}，${r.next.how}</p>` : ''}
    ${canAsk(r.name) ? html`<button class="btn btn-ghost btn-sm" type="button" data-fill="${r.name}幾點開？">問問「${r.name}」幾點開</button>` : ''}`;
}

// AI 回答：簡短結論 → 詳細說明 → 行程時刻表 → 交通資訊 → 提醒事項 → 檢查 → 資料來源 → 追問建議。沒有資料的區塊不畫
function botHtml(m) {
  if (m.kind === 'pending') {
    return html`<article class="answer-card loading" aria-busy="true"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span> 正在查收藏庫並整理回答…</article>`;
  }
  if (m.kind === 'refuse') return html`<article class="answer-card muted"><p class="ans-conclusion">${m.text}</p><p class="small">${m.why || '收藏庫找不到可靠的資料，所以沒有呼叫 AI。'}</p></article>`;
  if (m.kind === 'error') {
    return html`<article class="answer-card muted"><p><span class="badge badge-bad">停在「${m.stage}」</span> ${m.text}</p>
      ${m.toSettings ? html`<p><a class="btn btn-ghost btn-sm" href="./settings.html">去設定金鑰</a></p>` : ''}</article>`;
  }
  if (m.kind === 'nokey') {
    return html`<article class="answer-card muted"><p>還沒設定 Groq 金鑰，AI 沒辦法整理回答。下面是收藏庫裡找到的資料，可以先看；或到 <a href="./settings.html">設定</a> 貼上金鑰。</p>${transportHtml(m.transport)}${cardsHtml(m.cards, m.id)}</article>`;
  }
  const [conclusion, detail] = splitAnswer(m.text);
  return html`<article class="answer-card">
    <p class="ans-conclusion">${answerHtml(conclusion, m.id)}</p>
    ${detail ? html`<p class="ans-detail">${answerHtml(detail, m.id)}</p>` : ''}
    ${m.table ? html`${tableHtml(m.table)}<p class="small">時刻表直接取自收藏庫的行程頁（不是 AI 抄的）；時間是推算的預估。${m.day ? html` <a href="./itinerary.html?trip=${encodeURIComponent(m.trip)}#day${m.day}">到行程頁看 Day ${m.day} →</a>` : ''}</p>` : ''}
    ${transportHtml(m.transport)}
    ${m.reminders.length ? html`<ul class="ans-notes">${m.reminders.map((r) => html`<li>${r}</li>`)}</ul>` : ''}
    ${m.problems.length ? html`<ul class="check-list">${m.problems.map((p) => html`<li><span class="badge badge-bad">檢查</span> ${p.text}</li>`)}</ul>` : ''}
    <footer class="ans-foot">
      ${cardsHtml(m.cards, m.id)}
      ${m.problems.length ? '' : html`<span class="badge badge-ok ans-ok">已標出處</span>`}
    </footer>
    ${m.suggestions.length ? html`<div class="ans-follow">${m.suggestions.map((s) => html`<button class="quick-q small-q" type="button" data-ask="${s}">${s}<span aria-hidden="true">↗</span></button>`)}</div>` : ''}
  </article>`;
}

// 使用者的問題與 AI 回答分開：問題是淡磚紅卡片。label：問題前面的標籤（例如針對哪一天問的）
export const messagesHtml = (msgs, { label = null } = {}) => msgs.map((m) => (m.role === 'user'
  ? html`<div class="q-card">${label ? label(m) : ''}${m.text}</div>`
  : html`<div class="bot-row"><img class="avatar" src="./assets/img/mascot-avatar.png" alt="小柴（AI 旅遊助手）" width="40" height="40">${botHtml(m)}</div>`));

// 輸入框：放在右側面板下方；送出是小按鈕，清除對話是次要的文字按鈕。Enter 送出、Shift+Enter 換行
export function formHtml({ busy, hasMsgs, placeholder, maxLength }) {
  return html`<form class="ask-form" id="form" autocomplete="off">
    <label class="sr-only" for="q">你的問題</label>
    <textarea id="q" rows="3" maxlength="${maxLength}" placeholder="${placeholder}" ${busy ? 'disabled' : ''}></textarea>
    <div class="ask-row">
      ${hasMsgs ? html`<button class="text-btn" type="button" data-act="clear" ${busy ? 'disabled' : ''}>清除對話</button>` : html`<span class="small">Enter 送出、Shift+Enter 換行</span>`}
      <button class="btn btn-primary btn-sm send-btn" type="submit" ${busy ? 'disabled' : ''}>➤ 送出</button>
    </div>
  </form>`;
}

// 綁定送出、Enter、追問按鈕、清除對話（事件掛在 root 上，所以整頁重畫也不用重綁）
export function bindChat(root, asker) {
  root.addEventListener('submit', (e) => {
    if (e.target.id !== 'form') return;
    e.preventDefault();
    asker.ask(root.querySelector('#q').value);
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id === 'q' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      asker.ask(e.target.value);
    }
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ask], [data-act="clear"]');
    if (!b || asker.st.busy) return;
    if (b.dataset.ask) asker.ask(b.dataset.ask);
    else asker.clear();
  });
}
