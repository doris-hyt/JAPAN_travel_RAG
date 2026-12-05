// 設定頁：貼上自己的 Groq 金鑰（只存在這個瀏覽器）、測試連線、刪除金鑰；旅遊資料庫的匯入、切換、刪除、匯出（../dbpanel.js）。
import { html } from '../util.js';
import { getKey, setKey, clearKey } from '../store.js';
import { renderDbPanel } from '../dbpanel.js';
import { chat, keyHint, MODEL, STAGES, LlmError } from '../llm.js';

const app = document.getElementById('app');
const set = (el, tpl) => { el.innerHTML = String(tpl); };
const $ = (id) => document.getElementById(id);

function render(status = '') {
  const k = getKey();
  set(app, html`
    <section class="plan-head"><h1>設定</h1></section>
    <section class="panel">
      <h2>Groq 金鑰 ${k ? html`<span class="badge badge-ok">已設定</span>` : html`<span class="badge badge-mute">還沒設定</span>`}</h2>
      <p>「AI 旅遊助手」和旅遊行程的問答要用 AI 整理回答，需要你自己的 Groq 金鑰（模型 <code>${MODEL}</code>）。
        到 <a href="https://console.groq.com/keys" target="_blank" rel="noopener">Groq 後台的 API Keys 頁</a> 建立一把，複製貼到下面。</p>
      ${k ? html`<p>目前的金鑰：<code>${keyHint(k)}</code></p>` : ''}
      <form id="key-form" autocomplete="off">
        <label class="field">${k ? '換一把金鑰' : '貼上金鑰'}
          <input id="key" class="input" type="password" placeholder="gsk_..." spellcheck="false" autocomplete="off">
        </label>
        <label class="small"><input id="show" type="checkbox"> 顯示我輸入的金鑰</label>
        <div class="actions">
          <button class="btn btn-primary" type="submit">儲存</button>
          <button class="btn btn-ghost" type="button" id="test" ${k ? '' : 'disabled'}>測試連線</button>
          <button class="btn btn-ghost" type="button" id="del" ${k ? '' : 'disabled'}>刪除金鑰</button>
        </div>
      </form>
      <div id="status" role="status">${status}</div>
    </section>
    <section class="panel note">
      <h2>金鑰放在哪裡？</h2>
      <ul>
        <li>只存在<strong>這台電腦的這個瀏覽器</strong>裡（localStorage），網站沒有後端，不會上傳到任何地方，只在呼叫 Groq 時送給 Groq。</li>
        <li>換電腦或換瀏覽器要重新貼一次；清除瀏覽器資料也會一起清掉。</li>
        <li><strong>不要在公用電腦上使用。</strong>用完可以按「刪除金鑰」。</li>
        <li>呼叫 AI 用的是你自己的額度，費用與次數限制請到 Groq 後台確認。</li>
      </ul>
    </section>
    <section class="panel" id="db"><p>載入資料庫清單…</p></section>`);
  renderDbPanel(document.getElementById('db'));
}

function showStatus(tpl) { set($('status'), tpl); }

app.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('key').value.trim();
  if (!v) return showStatus(html`<p class="notice">請先貼上金鑰。</p>`);
  if (/\s/.test(v)) return showStatus(html`<p class="notice">金鑰裡不應該有空白或換行，請重新複製。</p>`);
  if (!setKey(v)) return showStatus(html`<p class="notice">存不進瀏覽器（可能是無痕模式或瀏覽器擋住儲存）。</p>`);
  render(html`<p class="notice soft">已儲存。可以按「測試連線」確認金鑰能用。</p>`);
});

app.addEventListener('change', (e) => {
  if (e.target.id === 'show') $('key').type = e.target.checked ? 'text' : 'password';
});

app.addEventListener('click', async (e) => {
  if (e.target.id === 'del') {
    clearKey();
    render(html`<p class="notice soft">金鑰已從這個瀏覽器刪除。</p>`);
  }
  if (e.target.id === 'test') {
    const btn = e.target;
    btn.disabled = true;
    showStatus(html`<p class="small">測試中…</p>`);
    try {
      await chat([{ role: 'user', content: '只回傳 JSON：{"ok":true}' }], { maxTokens: 300 });
      showStatus(html`<p class="notice soft">✅ 成功：瀏覽器可以直接呼叫 Groq，可以去「AI 旅遊助手」了。</p>`);
    } catch (err) {
      const stage = err instanceof LlmError ? STAGES[err.stage] : '未知';
      showStatus(html`<div class="notice"><p>停在「${stage}」：${err.message}</p>
        ${err.details && err.details.length ? html`<p class="small">${err.details.join('；')}</p>` : ''}</div>`);
    } finally { btn.disabled = false; }
  }
});

render();
