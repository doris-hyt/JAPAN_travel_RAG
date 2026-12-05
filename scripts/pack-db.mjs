// 把檢索索引打包成 ZIP，網站「設定 → 旅遊資料庫」匯入。2026-11-24 起分兩種包：
//   景點包：收藏庫的景點、餐廳、咖啡廳、活動、區域、車站、路段…（行程以外的全部）。網站上只有 1 包，新的取代舊的。
//   行程包：一趟行程（總覽與每一天）。網站上可以有好幾包；行程用到的景點、路段在景點包裡。
// 每包都放完整內容，但會和上一版比對，只把「有改的部分」寫進打包紀錄；跟上一版完全一樣就不產生新版本。
// 舊版不覆蓋：exports/景點包/景點資料_2026-11-26_1530.zip、exports/行程包/<行程名稱>_<時間>.zip，旁邊各一份報告。
// 打包紀錄（每次一筆，只追加）：exports/打包紀錄.md
// 做法參考第七週 RAG 作業（Colab）：每一步都印出結果，最後用打包好的資料試查幾題。
//
// 用法（先跑 npm run rag，打包的是 data/rag/chunks.json）：
//   npm run pack -- --spots [名稱]            景點包（名稱預設「景點資料」）
//   npm run pack -- --trip <行程 id>          行程包
//   npm run pack -- --list                    列出收藏庫裡的行程（id、名稱、天數、縣市）
//   npm run pack -- --check 檔案.zip           只檢查一個 ZIP 能不能匯入（和網站用同一套檢查）
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, appendFileSync } from 'node:fs';
import { packDb, readDbZip, spotsDoc, tripDoc, diffChunks, noChanges, changesText, missingForTrips, sameImages, imageType, KINDS } from '../assets/js/db.js';
import { buildIndex } from '../assets/js/rag.js';
import { listTrips, prepare, tripChunk } from '../assets/js/chat.js';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? (args.splice(i, 2)[1] ?? '') : undefined; };
const has = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const load = () => JSON.parse(readFileSync(new URL('../data/rag/chunks.json', import.meta.url), 'utf8'));
const EXPORTS = new URL('../exports/', import.meta.url);

const TYPE_NAME = { trip: '行程', region: '區域', spot: '景點', restaurant: '餐廳', cafe: '咖啡廳', event: '活動', station: '車站', route: '路段', stay_area: '住宿地區', country: '國家', concept: '概念' };
const PLACE_TYPES = new Set(['spot', 'restaurant', 'cafe', 'event']);

// 報告：畫面印一份，同時收起來寫成文字檔
const lines = [];
const say = (s = '') => { console.log(s); lines.push(s); };
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - [...String(s)].reduce((w, ch) => w + (/[⺀-￿]/.test(ch) ? 2 : 1), 0)));
const safeName = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '_');
const stamp = () => new Date().toLocaleString('sv').replace(' ', '_').replace(/:/g, '').slice(0, 17);   // 2026-11-26_153045（到秒，檔名照時間排序）
const usage = () => console.log(`用法：
  npm run pack -- --spots [名稱]     打景點包（行程以外的全部資料）
  npm run pack -- --trip <行程 id>   打行程包（npm run pack -- --list 看有哪些行程）
  npm run pack -- --check 檔案.zip    只檢查能不能匯入`);

// 同一種、同一個名稱的上一版（檔名時間最新的那個）
function previousOf(dir, safe) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.startsWith(`${safe}_`) && f.endsWith('.zip')).sort();
  return files.length ? new URL(files[files.length - 1], dir) : null;
}

// 行程圖片：圖片/行程圖片/<行程 id>/ 底下的圖（cover.jpg 是行程封面）。沒有這個資料夾就不附圖
function tripImages(tripId) {
  const dir = new URL(`../圖片/行程圖片/${tripId}/`, import.meta.url);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => imageType(f)).sort().map((f) => ({ name: f, data: new Uint8Array(readFileSync(new URL(f, dir))) }));
}

const listNames = (xs, max = 12) => xs.slice(0, max).map((x) => x.title).join('、') + (xs.length > max ? `…等 ${xs.length} 個` : '');

if (has('--check')) {
  const file = args[0];
  if (!file) { usage(); process.exit(1); }
  try {
    const { config, chunksDoc } = await readDbZip(new Uint8Array(readFileSync(file)));
    const n = Object.keys(config.images?.files || {}).length;
    console.log(`✓ 可以匯入：${KINDS[config.kind]}「${config.name}」（${chunksDoc.chunks.length} 個片段${n ? `、${n} 張圖片` : ''}，打包於 ${String(config.packed || '').slice(0, 16)}）`);
  } catch (e) { console.error(`✗ 不能匯入：${e.message}`); process.exit(1); }
} else if (has('--list')) {
  const trips = listTrips(buildIndex(load().chunks));
  if (!trips.length) console.log('收藏庫裡還沒有行程。');
  for (const t of trips) console.log(`${t.id}\n  ${t.name}｜${t.days} 天｜${t.prefs.join('、')}｜${t.status || ''}`);
} else {
  const tripId = flag('--trip');
  const spots = has('--spots');
  if (!tripId && !spots) { usage(); process.exit(1); }
  const kind = tripId ? 'trip' : 'spots';

  // ① 讀索引
  const all = load();
  say(`① 讀取檢索索引 data/rag/chunks.json：${all.chunks.length} 個片段（建立於 ${all.built}）`);

  // ② 挑資料
  const doc = kind === 'trip' ? tripDoc(all, tripId) : spotsDoc(all);
  const dropped = all.chunks.length - doc.chunks.length;
  say(kind === 'trip'
    ? `② 行程包：只放行程「${tripId}」的 ${doc.chunks.length} 個片段（總覽與每一天）；景點、路段在景點包裡`
    : `② 景點包：放行程以外的全部 ${doc.chunks.length} 個片段（拿掉行程 ${dropped} 個，行程另外打行程包）`);

  // ③ 摘要
  say('③ 內容摘要');
  const types = {};
  for (const c of doc.chunks) types[c.type] = (types[c.type] || 0) + 1;
  say('   類型        數量');
  for (const [t, n] of Object.entries(types).sort((a, b) => b[1] - a[1])) say(`   ${pad(TYPE_NAME[t] || t, 12)}${n}`);
  if (kind === 'spots') {
    const prefs = {};
    for (const c of doc.chunks.filter((x) => PLACE_TYPES.has(x.type) || x.type === 'region')) {
      const p = String(c.region || '').split('-')[0] || '（沒標縣市）';
      prefs[p] ??= { 區域: new Set(), 景點: 0, 店家: 0 };
      if (c.type === 'region') prefs[p].區域.add(c.region);
      else prefs[p][c.type === 'spot' || c.type === 'event' ? '景點' : '店家'] += 1;
    }
    say('   縣市        區域  景點  店家');
    for (const [p, v] of Object.entries(prefs)) say(`   ${pad(p, 12)}${pad(v.區域.size, 6)}${pad(v.景點, 6)}${v.店家}　（${[...v.區域].map((r) => r.split('-').pop()).join('、')}）`);
  } else {
    const miss = missingForTrips(all.chunks.filter((c) => c.type !== 'trip'), doc.chunks);
    say(miss.length ? `   ⚠ 行程用到、但收藏庫沒有的地點：${miss[0].missing.join('、')}（匯入後 AI 旅遊助手答不出來）`
      : '   行程用到的地點，收藏庫都有（匯入時網站會再對一次使用中的景點包）');
  }

  // ④ 缺漏提醒（景點包才看）
  if (kind === 'spots') {
    const places = doc.chunks.filter((c) => PLACE_TYPES.has(c.type));
    const pending = places.filter((c) => c.status && c.status !== '已收藏');
    const noSource = doc.chunks.filter((c) => (PLACE_TYPES.has(c.type) || c.type === 'route') && !(c.sources || []).length);
    const noDate = doc.chunks.filter((c) => !c.verified && !c.checked);
    say(`④ 缺漏提醒：${pending.length + noSource.length + noDate.length ? '' : '沒有'}`);
    if (pending.length) say(`   狀態不是「已收藏」（核心欄位還沒查證完）：${pending.map((c) => `${c.title}（${c.status}）`).join('、')}`);
    if (noSource.length) say(`   沒有來源：${noSource.map((c) => c.title).join('、')}`);
    if (noDate.length) say(`   沒有資料日期：${noDate.map((c) => c.title).join('、')}`);
  } else say('④ 缺漏提醒：行程包不檢查（景點資料在景點包）');

  // ⑤ 和上一版比對：一樣就不產生新版本
  const name = kind === 'trip' ? undefined : (args[0] || '景點資料');
  const images = kind === 'trip' ? tripImages(tripId) : [];
  const probe = await packDb(doc, { kind, name, images });
  const safe = safeName(probe.config.name);
  const dir = new URL(`${KINDS[kind]}/`, EXPORTS);
  const prevFile = previousOf(dir, safe);
  let prev = null;
  if (prevFile) { try { prev = await readDbZip(new Uint8Array(readFileSync(prevFile))); } catch { prev = null; } }
  const diff = diffChunks(prev ? prev.chunksDoc.chunks : [], doc.chunks);
  const imgSame = !prev || sameImages(prev.config, probe.config);
  if (prev && noChanges(diff) && imgSame) {
    say(`⑤ 和上一版（${decodeURIComponent(prevFile.pathname.split('/').pop())}）比對：內容完全一樣，不產生新版本。`);
    console.log('\n沒有要匯入的新東西，網站上的那一版就是最新的。');
    process.exit(0);
  }
  say(prev ? `⑤ 和上一版（${decodeURIComponent(prevFile.pathname.split('/').pop())}）比對：${changesText(diff)}${imgSame ? '' : '、圖片有更新'}` : '⑤ 第一次打這個包，全部算新增');
  if (prev) {
    if (diff.added.length) say(`   新增：${listNames(diff.added)}`);
    for (const u of diff.updated.slice(0, 20)) say(`   更新：${u.title}（${u.fields.join('、')}）`);
    if (diff.updated.length > 20) say(`   …另外 ${diff.updated.length - 20} 個更新`);
    if (diff.removed.length) say(`   刪除：${listNames(diff.removed)}（網站上收藏過的，匯入後會變回「待查證」）`);
  }

  // ⑥ 寫檔（帶時間，不覆蓋舊版），並用網站匯入的同一套檢查讀回來
  const { zip, config } = await packDb(doc, { kind, name, images, previous: prev ? prev.chunksDoc.chunks : undefined });
  mkdirSync(dir, { recursive: true });
  const base = `${safe}_${stamp()}`;
  const out = new URL(`${base}.zip`, dir);
  writeFileSync(out, zip);
  const back = await readDbZip(new Uint8Array(readFileSync(out)));
  say(`⑥ 寫出 exports/${KINDS[kind]}/${base}.zip（${(zip.length / 1024).toFixed(0)} KB），用匯入的檢查讀回來：通過`);
  say(`   ${KINDS[kind]}「${config.name}」｜${config.chunk_count} 個片段${config.coverage ? `｜收錄：${config.coverage}` : ''}`);
  if (kind === 'trip') say(images.length ? `   圖片 ${images.length} 張：${images.map((i) => i.name).join('、')}${config.images?.cover ? '' : '（⚠ 沒有 cover.jpg，行程列表不會有封面）'}` : '   沒有附圖片（要附圖就放進 圖片/行程圖片/' + tripId + '/，cover.jpg 是行程封面）');

  // ⑦ 試查幾題（只測檢索，不呼叫 AI）。行程包要配上景點資料才能查，所以和收藏庫的景點合在一起試
  const idx = buildIndex(kind === 'trip' ? [...spotsDoc(all).chunks, ...back.chunksDoc.chunks] : back.chunksDoc.chunks);
  const tests = [];
  if (kind === 'trip') {
    const t = listTrips(idx)[0];
    if (t && tripChunk(idx, t.id, '#day1')) tests.push(['第一天的行程是什麼？', 'ask']);
  } else {
    const spot = back.chunksDoc.chunks.find((c) => c.type === 'spot' && c.status === '已收藏');
    const route = back.chunksDoc.chunks.find((c) => c.type === 'route' && c.mode === '步行' && /站$/.test(c.from_name || ''));
    if (spot) tests.push([`${spot.title}幾點開？`, 'ask']);
    if (route) tests.push([`${route.from_name}走到${route.to_name}要多久？`, 'ask']);
    tests.push(['首爾有什麼好玩的？', 'refuse']);
  }
  say('⑦ 用打包好的資料試查（只測檢索，不呼叫 AI）');
  let bad = 0;
  for (const [q, expect] of tests) {
    const p = prepare(idx, q);
    const ok = p.kind === expect;
    if (!ok) bad++;
    say(`   ${ok ? '✓' : '✗'} ${q} → ${p.kind === 'ask' ? `找到：${p.hits.slice(0, 2).map((h) => h.chunk.title).join('／')}` : '拒答（收藏庫沒有）'}`);
  }
  say(bad ? `\n⚠ 有 ${bad} 題結果不如預期，先看看是不是資料漏了再匯入。`
    : `\n完成。到網站「設定 → 旅遊資料庫 → 匯入 ZIP」選這個檔案${kind === 'spots' ? '（會取代網站上舊的景點包）' : '（同一趟行程的舊版會被取代）'}。`);

  writeFileSync(new URL(`${base}-報告.txt`, dir), `${KINDS[kind]}「${config.name}」打包報告（${new Date().toLocaleString('zh-TW', { hour12: false })}）\n\n${lines.join('\n')}\n`);

  // 打包紀錄：每次一筆，只追加（不改舊的紀錄）
  const log = new URL('打包紀錄.md', EXPORTS);
  if (!existsSync(log)) writeFileSync(log, '# 打包紀錄\n\n每次 npm run pack 追加一筆（只記有改的部分）。景點包網站上只留最新一包；行程包一趟一包。\n');
  const entry = [`\n## ${new Date().toLocaleString('sv').slice(0, 16)}｜${KINDS[kind]}「${config.name}」`,
    `- 檔案：exports/${KINDS[kind]}/${base}.zip（${config.chunk_count} 個片段）`,
    prev ? `- 和上一版比：${changesText(diff)}${imgSame ? '' : '、圖片有更新'}` : '- 第一次打這個包',
    ...(prev && diff.added.length ? [`- 新增：${listNames(diff.added, 30)}`] : []),
    ...(prev ? diff.updated.map((u) => `- 更新：${u.title}（${u.fields.join('、')}）`) : []),
    ...(prev && diff.removed.length ? [`- 刪除：${listNames(diff.removed, 30)}`] : []),
  ];
  appendFileSync(log, entry.join('\n') + '\n');
  console.log(`（報告：exports/${KINDS[kind]}/${base}-報告.txt；打包紀錄：exports/打包紀錄.md）`);
  if (bad) process.exitCode = 1;
}
