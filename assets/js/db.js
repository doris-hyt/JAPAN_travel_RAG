// 旅遊資料庫的 ZIP 格式（打包與匯入；瀏覽器與 Node 共用）。參考第七週 RAG 作業的做法：
// 資料與設定分開放，設定記錄格式版本與每個檔案的 SHA-256，匯入時全部檢查過才用。
//
// 2026-11-24 起分兩種包（format_version 2.0，config.kind）：
//   景點包 kind: 'spots'  收藏庫的景點、餐廳、咖啡廳、活動、區域、車站、路段…（行程以外的全部），網站上只有 1 包，新的取代舊的
//   行程包 kind: 'trip'   一趟行程的總覽與每一天，網站上可以有好幾包（一趟一包）；行程用到的景點、路段在景點包裡
// 每包都放完整內容；config.changes 記這版和上一版的差異（新增、更新、刪除），打包紀錄也照這個寫。
// ZIP 內容：
//   景點.json 或 行程.json  檢索片段（和 data/rag/chunks.json 同格式：{ format_version, built, chunks: [...] }）
//   config.json  { format, format_version, kind, name, built, packed, chunk_count, counts, coverage, trips, trip_ids, changes, files: { '景點.json': { sha256, bytes } } }
// 不放向量或索引檔：BM25 索引在瀏覽器載入時當場建（幾毫秒），所以 ZIP 只要放資料。
import { zipFiles, unzip } from './zip.js';
import { buildIndex } from './rag.js';
import { coverageText } from './areas.js';

export const FORMAT = 'ai-travel-quest-db';
export const FORMAT_VERSION = '2.0';
export const KINDS = { spots: '景點包', trip: '行程包' };
// ZIP 裡的資料檔依種類命名（2026-11-24 使用者要求，打開 ZIP 就分得出是哪一種）；2026-11-24 稍早打的包叫 chunks.json，照樣讀得到
export const DATA_FILE = { spots: '景點.json', trip: '行程.json' };
const REQUIRED_CHUNK_FIELDS = ['id', 'type', 'title', 'text'];
// 行程包可以附圖片（2026-11-30 起）：放在 ZIP 的 images/ 底下，cover.* 是行程封面。config.images.files 記每張的 SHA-256
export const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const IMAGE_LIMITS = { files: 8, bytesEach: 3 * 1024 * 1024 };
const IMAGE_NAME = /^[A-Za-z0-9][\w.-]*\.(jpe?g|png|webp)$/i;
export const imageType = (name) => IMAGE_TYPES[String(name).split('.').pop().toLowerCase()] || null;

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export async function sha256Hex(bytes) {
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- 只打包一趟行程（行程打包規則，2026-11-23）----------
// 收藏庫會越來越大，每趟行程各打一包：只放這趟行程、行程經過的縣市（區域、景點、店、車站）、
// 兩端都在包裡的路段（加上行程實際用到的路段兩端車站，例如住宿的新宿站）、住宿地區、國家；其他縣市的資料不放進來。
const PLACE_TYPES = new Set(['region', 'spot', 'restaurant', 'cafe', 'event', 'station']);
const prefOf = (c) => String(c.region || '').split('-')[0];

export function subsetForTrip(chunksDoc, tripId) {
  const all = chunksDoc.chunks;
  const tripChunks = all.filter((c) => c.type === 'trip' && (c.trip || String(c.id).split('#')[0]) === tripId);
  if (!tripChunks.length) throw new Error(`收藏庫裡找不到行程 ${tripId}（npm run pack -- --list 可以看有哪些）。`);
  const prefs = new Set(tripChunks[0].trip_prefs || []);
  if (!prefs.size) throw new Error(`行程 ${tripId} 沒有記錄經過哪些縣市（行程頁的 regions），沒辦法挑資料。`);
  const keep = new Map(tripChunks.map((c) => [c.id, c]));
  for (const c of all) if (PLACE_TYPES.has(c.type) && prefs.has(prefOf(c))) keep.set(c.id, c);
  // 行程時刻表上出現、但不在這些縣市的地點（例如住在別的縣市）也要放：用名稱比對
  // （索引裡的時刻表已經去掉 [[ ]]，所以兩種寫法都認；「自由時間：XX」「咖啡休息：XX」取後面的地名）
  const names = new Set(tripChunks.flatMap((c) => [...String(c.text).matchAll(/^\|\s*\d\d:\d\d\s*\|\s*([^|]+?)\s*\|/gm)]
    .map((m) => m[1].replace(/\[\[|\]\]/g, '').replace(/^(自由時間|咖啡休息)：/, '').trim())));
  for (const c of all) if (PLACE_TYPES.has(c.type) && names.has(c.title)) keep.set(c.id, c);
  const placeIds = new Set([...keep.values()].map((c) => String(c.id).split('#')[0]));
  for (const c of all) {
    if (c.type === 'route' && placeIds.has(c.from_id) && placeIds.has(c.to_id)) keep.set(c.id, c);
    if (c.type === 'stay_area' && [tripChunks[0].trip_stay, ...(tripChunks[0].trip_stays || [])].includes(c.id)) keep.set(c.id, c);   // 每一晚的住宿地區都放
    if (c.type === 'country') keep.set(c.id, c);
  }
  // 概念頁（例如「住宿地區」）：內容提到包裡的區域才放
  const areaWords = [...keep.values()].filter((c) => c.type === 'region').map((c) => String(c.region).split('-').pop());
  for (const c of all) if (c.type === 'concept' && areaWords.some((w) => String(c.text).includes(w))) keep.set(c.id, c);
  const chunks = all.filter((c) => keep.has(c.id)); // 保持原本的順序
  return { ...chunksDoc, count: chunks.length, chunks, trip: tripId };   // count 要跟著改，不然檔頭還寫整個收藏庫的數量
}

// ---------- 景點包與行程包（2026-11-24）----------
const isTrip = (c) => c.type === 'trip';
const tripIdOf = (c) => c.trip || String(c.id).split('#')[0];
export function spotsDoc(chunksDoc) {
  const chunks = chunksDoc.chunks.filter((c) => !isTrip(c));
  return { ...chunksDoc, count: chunks.length, chunks, kind: 'spots' };
}
export function tripDoc(chunksDoc, tripId) {
  const chunks = chunksDoc.chunks.filter((c) => isTrip(c) && tripIdOf(c) === tripId);
  if (!chunks.length) throw new Error(`收藏庫裡找不到行程 ${tripId}（npm run pack -- --list 可以看有哪些）。`);
  return { ...chunksDoc, count: chunks.length, chunks, kind: 'trip', trip: tripId };
}

// 行程時刻表用到、但景點資料裡沒有的地點（例如景點包太舊、還沒放這個縣市）。回傳 [{ trip, name, missing: [...] }]
export function missingForTrips(spotChunks, tripChunks) {
  const have = new Set(spotChunks.filter((c) => c.type !== 'route').flatMap((c) => [c.title, ...(c.names || [])]));   // 路段頁的 names 是兩端地名，不算
  const byTrip = new Map();
  for (const c of tripChunks.filter(isTrip)) {
    const names = [...String(c.text).matchAll(/^\|\s*\d\d:\d\d\s*\|\s*([^|]+?)\s*\|/gm)]
      .map((m) => m[1].replace(/\[\[|\]\]/g, '').replace(/^(自由時間|咖啡休息)：/, '').trim())
      .filter((n) => n && !/^(自由時間|咖啡休息)$/.test(n));
    const key = tripIdOf(c);
    if (!byTrip.has(key)) byTrip.set(key, { trip: key, name: tripName(c), missing: new Set() });
    for (const n of names) if (!have.has(n)) byTrip.get(key).missing.add(n);
  }
  return [...byTrip.values()].filter((t) => t.missing.size).map((t) => ({ ...t, missing: [...t.missing] }));
}

// 兩版之間的差異（用 id 對應）：新增、更新（列出改了哪些欄位）、刪除。重新查證同一個景點＝更新，不會變成新資料
const FIELD_LABEL = { verified: '資料日期', status: '狀態', text: '內容', sources: '來源', source_refs: '來源', names: '名稱', title: '名稱', region: '區域', site_ids: '網站收藏對應' };
export function diffChunks(oldChunks = [], newChunks = []) {
  const before = new Map(oldChunks.map((c) => [c.id, c]));
  const after = new Map(newChunks.map((c) => [c.id, c]));
  const added = [], updated = [], removed = [];
  for (const [id, c] of after) {
    const o = before.get(id);
    if (!o) { added.push({ id, title: c.title }); continue; }
    if (JSON.stringify(o) === JSON.stringify(c)) continue;
    const fields = new Set();
    // 證據表逐欄比對，寫出「營業時間」「費用」這種具體欄位
    const ev = (x) => new Map((x.evidence || []).map((e) => [e.field, JSON.stringify(e)]));
    const eo = ev(o), en = ev(c);
    for (const f of new Set([...eo.keys(), ...en.keys()])) if (eo.get(f) !== en.get(f)) fields.add(f);
    for (const k of new Set([...Object.keys(o), ...Object.keys(c)])) {
      if (k === 'evidence' || k === 'text') continue;
      if (JSON.stringify(o[k]) !== JSON.stringify(c[k])) fields.add(FIELD_LABEL[k] || k);
    }
    if (!fields.size) fields.add('內容');   // 只有內文改了
    updated.push({ id, title: c.title, fields: [...fields] });
  }
  for (const [id, o] of before) if (!after.has(id)) removed.push({ id, title: o.title });
  return { added, updated, removed };
}
export const noChanges = (d) => !d.added.length && !d.updated.length && !d.removed.length;
export const changesText = (d) => [
  `新增 ${d.added.length}`, `更新 ${d.updated.length}`, `刪除 ${d.removed.length}`,
].join('、');

// 行程片段標題「東京與鎌倉・江之島 5 天 4 夜・Day 1｜…」→ 行程名稱。名稱本身也有「・」，所以從最後一個切
export const tripName = (c) => { const t = String(c.title); const i = t.lastIndexOf('・'); return i > 0 ? t.slice(0, i) : t; };

// chunksDoc：data/rag/chunks.json 的內容 → { zip: Uint8Array, config }
// kind：'spots'／'trip'（沒給就看 chunksDoc.kind）；previous：上一版的 chunks（有給就算差異寫進 config.changes）
export async function packDb(chunksDoc, { name, kind, previous, images = [] } = {}) {
  const chunks = chunksDoc.chunks || [];
  kind ||= chunksDoc.kind || (chunks.every(isTrip) ? 'trip' : 'spots');
  if (kind === 'spots' && chunks.some(isTrip)) throw new Error('景點包不能放行程（先用 spotsDoc 拿掉，行程另外打行程包）。');
  if (kind === 'trip' && !chunks.every(isTrip)) throw new Error('行程包只能放行程的片段（用 tripDoc 挑）。');
  // 排版（縮排兩格）：解壓後打開資料檔每個欄位一行，看得懂；壓縮後大小幾乎不變
  const data = enc.encode(JSON.stringify(chunksDoc, null, 2));
  const index = buildIndex(chunks);
  const trips = [...new Set(chunks.filter((c) => c.type === 'trip').map(tripName))];
  const counts = {};
  for (const c of chunks) counts[c.type] = (counts[c.type] || 0) + 1;
  if (images.length && kind !== 'trip') throw new Error('只有行程包可以附圖片。');
  if (images.length > IMAGE_LIMITS.files) throw new Error(`圖片太多（最多 ${IMAGE_LIMITS.files} 張）。`);
  const imageFiles = {};
  for (const im of images) {
    if (!IMAGE_NAME.test(im.name)) throw new Error(`圖片檔名不合規則：${im.name}（只能用英文、數字、-、_，副檔名 jpg、png、webp）。`);
    if (im.data.length > IMAGE_LIMITS.bytesEach) throw new Error(`圖片 ${im.name} 太大（${(im.data.length / 1048576).toFixed(1)} MB，上限 ${IMAGE_LIMITS.bytesEach / 1048576} MB）。`);
    imageFiles[im.name] = { sha256: await sha256Hex(im.data), bytes: im.data.length };
  }
  const config = {
    format: FORMAT,
    format_version: FORMAT_VERSION,
    kind,
    name: name || (kind === 'trip' ? trips[0] : '') || '景點資料',
    built: chunksDoc.built || new Date().toISOString(),   // 收藏庫索引建立的時間
    packed: new Date().toISOString(),                     // 打包的時間（版本）
    chunk_count: chunks.length,
    counts,
    coverage: coverageText(index),
    trips,
    trip_ids: [...new Set(chunks.filter((c) => c.type === 'trip').map((c) => c.trip || String(c.id).split('#')[0]))],
    scope: kind === 'trip' ? `行程 ${chunksDoc.trip || ''}` : '收藏庫的景點資料（行程以外的全部）',
    changes: previous ? diffChunks(previous, chunks) : null,
    retrieval: 'BM25（匯入後在瀏覽器建索引）',
    files: { [DATA_FILE[kind]]: { sha256: await sha256Hex(data), bytes: data.length } },
    images: images.length ? { cover: images.find((i) => /^cover\./i.test(i.name))?.name || null, files: imageFiles } : null,
  };
  const zip = await zipFiles([
    { name: 'config.json', data: enc.encode(JSON.stringify(config, null, 2)) },
    { name: DATA_FILE[kind], data },
    ...images.map((im) => ({ name: `images/${im.name}`, data: im.data })),
  ]);
  return { zip, config };
}

// ZIP → { config, chunksDoc }。任何一項不對就丟出中文錯誤，不回傳半套資料
export async function readDbZip(bytes) {
  const files = await unzip(bytes);
  if (!files.has('config.json')) throw new Error('ZIP 裡少了 config.json，不是這個網站匯出的資料庫。');
  let config, chunksDoc;
  try { config = JSON.parse(dec.decode(files.get('config.json'))); } catch { throw new Error('config.json 不是正確的 JSON。'); }
  if (config.format !== FORMAT) throw new Error(`這不是旅遊資料庫（format 是「${config.format ?? '沒有'}」）。`);
  if (String(config.format_version).split('.')[0] === '1') {
    throw new Error('這是舊格式的整包（2026-11-24 以前打包的）。請在專案資料夾用 npm run pack -- --spots 打景點包、npm run pack -- --trip <行程 id> 打行程包，再匯入新的。');
  }
  if (String(config.format_version).split('.')[0] !== FORMAT_VERSION.split('.')[0]) {
    throw new Error(`資料庫格式版本 ${config.format_version} 這個網站不支援（支援 ${FORMAT_VERSION}）。`);
  }
  if (!KINDS[config.kind]) throw new Error(`不知道這是景點包還是行程包（kind 是「${config.kind ?? '沒有'}」）。`);
  const fname = [DATA_FILE[config.kind], 'chunks.json'].find((f) => files.has(f));
  if (!fname) throw new Error(`ZIP 裡少了 ${DATA_FILE[config.kind]}，不是這個網站匯出的資料庫。`);
  const data = files.get(fname);
  const expect = config.files?.[fname]?.sha256;
  if (!expect || (await sha256Hex(data)) !== expect) throw new Error(`${fname} 的 SHA-256 和 config.json 記錄的不一樣，檔案可能被改過或損毀。`);
  try { chunksDoc = JSON.parse(dec.decode(data)); } catch { throw new Error(`${fname} 不是正確的 JSON。`); }
  const chunks = chunksDoc?.chunks;
  if (!Array.isArray(chunks) || !chunks.length) throw new Error(`${fname} 裡沒有資料。`);
  if (chunks.length !== config.chunk_count) throw new Error(`片段數量不符：config 寫 ${config.chunk_count}，實際 ${chunks.length}。`);
  if (config.kind === 'trip' && !chunks.every(isTrip)) throw new Error('行程包裡只能有行程的片段。');
  if (config.kind === 'spots' && chunks.some(isTrip)) throw new Error('景點包裡不能有行程的片段（行程要另外打行程包）。');
  const ids = new Set();
  chunks.forEach((c, i) => {
    for (const k of REQUIRED_CHUNK_FIELDS) {
      if (typeof c?.[k] !== 'string' || !c[k]) throw new Error(`第 ${i + 1} 個片段缺少 ${k}。`);
    }
    if (ids.has(c.id)) throw new Error(`片段 id 重複：${c.id}`);
    ids.add(c.id);
  });
  // 圖片（只有行程包）：檔名、類型、大小、SHA-256 都檢查過才收
  const images = {};
  const listed = config.images?.files || {};
  if (config.kind === 'spots' && Object.keys(listed).length) throw new Error('景點包不能附圖片。');
  if (Object.keys(listed).length > IMAGE_LIMITS.files) throw new Error('圖片太多，不像是這個網站的行程包。');
  for (const [iname, meta] of Object.entries(listed)) {
    const bytes = files.get(iname);   // unzip 只留檔名（資料夾拿掉），所以 images/cover.jpg 讀出來是 cover.jpg
    if (!IMAGE_NAME.test(iname)) throw new Error(`圖片檔名不合規則：${iname}`);
    if (!bytes) throw new Error(`ZIP 裡少了圖片 ${iname}。`);
    if (bytes.length > IMAGE_LIMITS.bytesEach) throw new Error(`圖片 ${iname} 太大。`);
    if ((await sha256Hex(bytes)) !== meta.sha256) throw new Error(`圖片 ${iname} 的 SHA-256 和 config.json 記錄的不一樣，檔案可能被改過或損毀。`);
    images[iname] = { type: imageType(iname), bytes };
  }
  return { config, chunksDoc, images };
}

// 兩包的圖片一樣嗎（比檔名和 SHA-256）：內容一樣但圖片換了，也要算有更新
export function sameImages(a, b) {
  const f = (c) => JSON.stringify(Object.entries(c?.images?.files || {}).map(([n, m]) => [n, m.sha256]).sort());
  return f(a) === f(b);
}
