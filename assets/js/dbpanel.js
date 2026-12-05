// 設定頁的「旅遊資料庫」區塊（2026-11-24 起）：1 個景點包＋好幾個行程包，合在一起用。
//   匯入 ZIP 時看 config.kind：景點包取代舊的景點包、行程包取代同一趟的舊版；取代前先列出和目前那一版的差異（新增、更新、刪除）問一次。
//   比目前那一版還舊（打包時間較早）會特別提醒，免得不小心退回舊資料。
// 匯入的檢查都在 db.js 的 readDbZip（和 npm run pack -- --check 同一套），這裡只管畫面與儲存。
import { html } from './util.js';
import { putDb, deleteDb } from './store.js';
import { readDbZip, packDb, spotsDoc, diffChunks, noChanges, missingForTrips, sameImages, KINDS } from './db.js';
import { loadPacks } from './dataset.js';

const MAX_ZIP_BYTES = 20 * 1024 * 1024;
const BUILTIN_URL = new URL('../../data/rag/chunks.json', import.meta.url);
const day = (s) => String(s || '').slice(0, 10);
const when = (cfg) => day(cfg.packed || cfg.built);
// 打包時間到幾點幾分（本地時間），同一天打兩包也分得出新舊
const whenTime = (cfg) => { const t = new Date(cfg.packed || cfg.built); return isNaN(t) ? when(cfg) : t.toLocaleString('sv').slice(0, 16); };

export async function renderDbPanel(el, status = '') {
  const packs = await loadPacks();
  const s = packs.spots;
  el.innerHTML = String(html`
    <h2>旅遊資料庫</h2>
    <p>網站的資料分兩種包：<strong>景點包</strong>（景點、美食、咖啡廳、活動、交通，網站上只有 1 包，匯入新的就取代舊的）、
      <strong>行程包</strong>（一趟行程一包，可以有好幾包）。兩種合在一起用。ZIP 在專案資料夾用 <code>npm run pack -- --spots</code>、<code>npm run pack -- --trip 行程id</code> 產生，每次打包的差異記在 <code>exports/打包紀錄.md</code>。匯入的資料只存在這個瀏覽器。</p>
    <h3>景點包</h3>
    <ul class="db-list"><li class="on">
      ${s ? html`<div><strong>${s.name}</strong>
          <span class="small">｜${s.config.chunk_count} 個片段｜打包於 ${when(s.config)}｜匯入於 ${day(s.importedAt)}</span>
          <br><span class="small">收錄：${s.config.coverage || '—'}</span></div>
        <div class="actions"><button class="btn btn-ghost btn-sm" type="button" data-db-del="spots" data-name="${s.name}">刪除（改回內建）</button></div>`
      : html`<div><strong>內建資料</strong> <span class="small">還沒匯入景點包，用網站附的 data/rag/chunks.json</span></div>`}
    </li></ul>
    <h3>行程包</h3>
    <ul class="db-list">
      ${packs.trips.length ? packs.trips.map((t) => html`<li class="on">
        <div><strong>${t.name}</strong> <span class="small">｜打包於 ${when(t.config)}｜匯入於 ${day(t.importedAt)}</span></div>
        <div class="actions"><button class="btn btn-ghost btn-sm" type="button" data-db-del="${t.id}" data-name="${t.name}">刪除</button></div>
      </li>`) : html`<li class="on"><div><strong>內建行程</strong> <span class="small">還沒匯入行程包，用網站附的行程</span></div></li>`}
    </ul>
    ${packs.legacy.length ? html`<h3>舊格式的整包（已不使用）</h3>
      <p class="small">2026-11-24 以前匯入的整包，網站現在不讀它們，可以刪掉；要用的話重新打成景點包、行程包再匯入。</p>
      <ul class="db-list">${packs.legacy.map((d) => html`<li>
        <div><strong>${d.name}</strong> <span class="small">｜匯入於 ${day(d.importedAt)}</span></div>
        <div class="actions"><button class="btn btn-ghost btn-sm" type="button" data-db-del="${d.id}" data-name="${d.name}">刪除</button></div></li>`)}</ul>` : ''}
    <div class="actions">
      <label class="btn btn-primary">匯入 ZIP（景點包或行程包）<input id="dbfile" type="file" accept=".zip,application/zip" hidden></label>
      <button class="btn btn-ghost" type="button" data-db-export>匯出目前的景點包</button>
    </div>
    <div id="dbstatus" role="status">${status}</div>`);
}

function download(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ok = (msg) => html`<p class="notice soft">${msg}</p>`;
const bad = (msg) => html`<p class="notice">${msg}</p>`;

// 匯入：景點包取代舊的、行程包取代同一趟的舊版；有舊版就先列差異問一次
async function importZip(el, file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { config, chunksDoc, images } = await readDbZip(bytes);
  const packs = await loadPacks();
  const id = config.kind === 'spots' ? 'spots' : `trip:${config.trip_ids?.[0] || config.name}`;
  const old = config.kind === 'spots' ? packs.spots : packs.trips.find((t) => t.id === id);
  if (old) {
    const d = diffChunks(old.chunksDoc.chunks, chunksDoc.chunks);
    if (noChanges(d) && sameImages(old.config, config)) return renderDbPanel(el, ok(`這份${KINDS[config.kind]}和網站上的「${old.name}」內容一樣，不用再匯入。`));
    const older = String(config.packed || '') < String(old.config.packed || '');
    // 精簡版：只列有變的那幾類，每類最多 3 個名稱；時間寫到幾點幾分才分得出新舊（改了哪些欄位看 exports/打包紀錄.md）
    const names = (xs) => xs.slice(0, 3).map((x) => x.title).join('、') + (xs.length > 3 ? '…' : '');
    const msg = [
      older ? `⚠ 這份比網站上的舊（這份 ${whenTime(config)}，網站上 ${whenTime(old.config)}）`
        : `更新${KINDS[config.kind]}「${old.name}」（${whenTime(old.config)} → ${whenTime(config)}）`,
      [d.added.length ? `新增 ${d.added.length}：${names(d.added)}` : '',
        d.updated.length ? `更新 ${d.updated.length}：${names(d.updated)}` : '',
        d.removed.length ? `少掉 ${d.removed.length}：${names(d.removed)}` : ''].filter(Boolean).join('\n'),
      older ? '確定要換回舊版嗎？' : '要換成這份嗎？'];
    if (!window.confirm(msg.join('\n\n'))) return renderDbPanel(el, ok('沒有匯入，網站上的保持不變。'));
  }
  // 圖片存成 Blob（IndexedDB 可以直接放）；沒有圖片的包就沒有 images
  const imgRec = Object.fromEntries(Object.entries(images).map(([n, im]) => [n, { type: im.type, blob: new Blob([im.bytes], { type: im.type }) }]));
  await putDb({ id, kind: config.kind, name: config.name, config, chunksDoc, images: Object.keys(imgRec).length ? imgRec : undefined, importedAt: new Date().toISOString() });
  // 行程包：對一下景點資料裡有沒有行程用到的地點
  let note = '';
  if (config.kind === 'trip') {
    const after = await loadPacks();
    let spotChunks = after.spots?.chunksDoc.chunks;
    if (!spotChunks) { const r = await fetch(BUILTIN_URL); spotChunks = r.ok ? (await r.json()).chunks.filter((c) => c.type !== 'trip') : []; }
    const miss = missingForTrips(spotChunks, chunksDoc.chunks);
    if (miss.length) note = `　⚠ 這趟行程用到的 ${miss[0].missing.length} 個地點景點資料裡沒有（${miss[0].missing.slice(0, 5).join('、')}…），請再匯入較新的景點包。`;
  }
  renderDbPanel(el, ok(`已匯入${KINDS[config.kind]}「${config.name}」（${config.chunk_count} 個片段）${old ? '，取代了舊版' : ''}。到首頁、旅遊行程或 AI 旅遊助手看看。${note}`));
}

// 事件掛在設定頁上（區塊重畫後不用重綁）
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'dbfile') return;
  const el = document.getElementById('db');
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > MAX_ZIP_BYTES) return renderDbPanel(el, bad('檔案太大（超過 20 MB），不像是旅遊資料庫。'));
  try { await importZip(el, file); } catch (err) { renderDbPanel(el, bad(`沒有匯入：${err.message}`)); }
});

document.addEventListener('click', async (e) => {
  const el = document.getElementById('db');
  const del = e.target.closest('[data-db-del]');
  const exp = e.target.closest('[data-db-export]');
  if (del) {
    // 刪除不能復原（之後要用要重新匯入 ZIP），先問
    if (!window.confirm(`從這個瀏覽器刪除「${del.dataset.name}」？之後要用需要重新匯入 ZIP。`)) return;
    try { await deleteDb(del.dataset.dbDel); renderDbPanel(el, ok('已刪除。')); } catch (err) { renderDbPanel(el, bad(err.message)); }
  }
  if (exp) {
    exp.disabled = true;
    try {
      const packs = await loadPacks();
      let doc, name;
      if (packs.spots) { doc = packs.spots.chunksDoc; name = packs.spots.name; }
      else { const r = await fetch(BUILTIN_URL); if (!r.ok) throw new Error('讀不到內建資料。'); doc = spotsDoc(await r.json()); }
      const { zip, config } = await packDb(doc, { kind: 'spots', name });
      download(zip, `${config.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_${new Date().toLocaleDateString('sv')}.zip`);
      renderDbPanel(el, ok(`已匯出景點包「${config.name}」（${(zip.length / 1024).toFixed(0)} KB）。`));
    } catch (err) { renderDbPanel(el, bad(`匯出失敗：${err.message}`)); } finally { exp.disabled = false; }
  }
});
