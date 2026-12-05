// 網站用的資料＝1 個景點包＋所有行程包，合在一起用（2026-11-24 起）。所有頁面都從這裡載入（不要直接呼叫 rag.loadIndex）。
//   景點：有匯入景點包就用它（只會有 1 包，新的取代舊的），沒有就用內建 data/rag/chunks.json 裡行程以外的部分
//   行程：有匯入行程包就用全部的行程包（一趟一包），沒有就用內建資料裡的行程
// 舊格式的整包（2026-11-24 以前匯入的，沒有 kind）不再使用，設定頁會列出來讓使用者刪除。
import { buildIndex } from './rag.js';
import { coverageText } from './areas.js';
import { getDb, listDbs } from './store.js';
import { tripName, missingForTrips } from './db.js';
import { listTrips } from './chat.js';

export const BUILTIN = 'builtin';
const BUILTIN_URL = new URL('../../data/rag/chunks.json', import.meta.url);

// IndexedDB 裡的包：景點包 id 'spots'、行程包 id 'trip:<行程 id>'；其他（沒有 kind）是舊格式
export async function loadPacks() {
  let metas = [];
  try { metas = await listDbs(); } catch { return { spots: null, trips: [], legacy: [] }; }
  const recs = (await Promise.all(metas.map((m) => getDb(m.id)))).filter(Boolean);
  return {
    spots: recs.find((r) => r.kind === 'spots') || null,
    trips: recs.filter((r) => r.kind === 'trip').sort((a, b) => String(a.importedAt).localeCompare(String(b.importedAt))),
    legacy: recs.filter((r) => !r.kind),
  };
}

let builtinCache = null;
async function builtinChunks() {
  if (builtinCache) return builtinCache;
  const r = await fetch(BUILTIN_URL);
  if (!r.ok) throw new Error('讀不到內建資料（data/rag/chunks.json）。請用 python -m http.server 8000 開啟網站。');
  builtinCache = (await r.json()).chunks;
  return builtinCache;
}

export async function loadDataset() {
  const packs = await loadPacks();
  const needBuiltin = !packs.spots || !packs.trips.length;
  const builtin = needBuiltin ? await builtinChunks() : [];
  const spotChunks = packs.spots ? packs.spots.chunksDoc.chunks : builtin.filter((c) => c.type !== 'trip');
  const tripChunks = packs.trips.length ? packs.trips.flatMap((r) => r.chunksDoc.chunks) : builtin.filter((c) => c.type === 'trip');
  const index = buildIndex([...spotChunks, ...tripChunks]);
  // source：頁首那一行用（用哪個景點包、哪些行程包）
  index.source = {
    spots: packs.spots ? { name: packs.spots.name, packed: packs.spots.config.packed, built: packs.spots.config.built } : null,
    trips: packs.trips.map((r) => ({ name: r.name, packed: r.config.packed })),
  };
  // 行程用到、但景點資料裡沒有的地點（景點包太舊或少了某個縣市）
  const miss = missingForTrips(spotChunks, tripChunks);
  index.warning = miss.length
    ? `行程用到的地點，景點資料裡沒有：${miss.map((t) => `${t.name}（${t.missing.slice(0, 5).join('、')}${t.missing.length > 5 ? '…' : ''}）`).join('；')}。請匯入較新的景點包。`
    : '';
  index.coverage = coverageText(index);
  const trip = index.chunks.find((c) => c.type === 'trip');
  index.tripName = trip ? tripName(trip) : '';
  return index;
}

// 舊網址還帶 ?db=…：現在所有頁面用同一份合起來的資料，忽略 id
export const loadDatasetFrom = () => loadDataset();

// 行程封面網址：行程包附的 cover 圖（Blob 網址）；沒有就退回內建的 assets/img/trips/<行程 id>/cover.jpg（沒有這個檔，畫面會自己拿掉圖）
const builtinCover = (id) => new URL(`../img/trips/${encodeURIComponent(id)}/cover.jpg`, import.meta.url).href;
const coverOf = (id, rec) => {
  const im = rec?.images && rec.images[rec.config.images?.cover];
  return im ? URL.createObjectURL(im.blob) : builtinCover(id);
};
export async function tripCover(tripId) {
  const packs = await loadPacks();
  return coverOf(tripId, packs.trips.find((r) => r.config.trip_ids?.[0] === tripId));
}

// 行程列表：[{ db: { kind, name, importedAt }, trip: { id, name, days, prefs, status }, cover }]
export async function allTrips() {
  const index = await loadDataset();
  const packs = await loadPacks();
  const byTrip = new Map(packs.trips.map((r) => [r.config.trip_ids?.[0], r]));
  return listTrips(index).map((t) => {
    const r = byTrip.get(t.id);
    return { db: r ? { kind: 'imported', name: r.name, importedAt: r.importedAt, packed: r.config.packed } : { kind: 'builtin', name: '內建資料' }, trip: t, cover: coverOf(t.id, r) };
  });
}
