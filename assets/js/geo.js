// Nominatim 查座標（排隊＋快取）、Haversine 距離、景點驗證與分類。
import { KEYS, read, write } from './store.js';

export const THRESHOLD_KM = { walk: 1.5, transit: 3 }; // 距離門檻（依問卷交通偏好）
export const DEFAULT_KM = 3;
export const MAX_SHOWN = 3;
const MIN_GAP_MS = 1100; // Nominatim 規定每秒最多 1 次

let chain = Promise.resolve();
let lastAt = 0;
function enqueue(fn) {
  const run = chain.then(async () => {
    const wait = lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await fn(); } finally { lastAt = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

// 回傳 {lat,lng,pref,cc}；查不到回傳 null；網路錯誤丟出例外，且不寫入快取。
// pref：日本都道府縣代碼（Nominatim 的 ISO3166-2-lvl4「JP-26」→ 26），不在日本是 0；cc：國家代碼
// needPref：快取是舊版（沒有 pref）時重查一次，給首頁地圖算縣市用
export async function geocode(query, { needPref = false } = {}) {
  const key = query.trim().toLowerCase();
  const cache = read(KEYS.geocache, {});
  if (key in cache && (cache[key].nf || !needPref || 'pref' in cache[key])) return cache[key].nf ? null : cache[key];
  const data = await enqueue(async () => {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&accept-language=zh-TW&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Nominatim ${res.status}`);
    return res.json();
  });
  const c = read(KEYS.geocache, {});
  if (!data.length) { c[key] = { nf: 1 }; write(KEYS.geocache, c); return null; }
  const a = data[0].address || {};
  const iso = /^JP-(\d\d)$/.exec(a['ISO3166-2-lvl4'] || '');
  const pt = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), pref: iso ? Number(iso[1]) : 0, cc: a.country_code || '' };
  c[key] = pt; write(KEYS.geocache, c);
  return pt;
}

// 只看快取、不連網（匯出清單時用）
export function cachedGeo(query) {
  const v = read(KEYS.geocache, {})[String(query).trim().toLowerCase()];
  return v && !v.nf ? v : null;
}
// 只看快取：undefined＝還沒查過、null＝查過但地圖上找不到、{lat,lng,…}＝找到
export function cachedLookup(query) {
  const v = read(KEYS.geocache, {})[String(query).trim().toLowerCase()];
  return v === undefined ? undefined : v.nf ? null : v;
}

// 兩個地點的距離狀態（只看快取、不連網）：unchecked 還沒驗證／not_found 查不到位置／verified 範圍內／too_far 距離較遠
export function distanceState(centerQuery, query, thresholdKm) {
  const c = cachedLookup(centerQuery), p = cachedLookup(query);
  if (p === null) return 'not_found';
  if (!c || !p) return 'unchecked';
  return haversineKm(c, p) <= thresholdKm ? 'verified' : 'too_far';
}

// 計畫頁打開時：中心與附近景點都查過了，就直接用快取的結果（不用再按一次驗證）；有一個沒查過就回傳 null
export function rawFromCache(plan) {
  const center = cachedLookup(plan.center.query);
  if (center === undefined) return null;
  const items = [];
  for (const n of plan.nearby) {
    const p = cachedLookup(n.query);
    if (p === undefined && center) return null;
    items.push(!center ? { ...n, lookup: 'error' } : p ? { ...n, lookup: 'found', km: haversineKm(center, p) } : { ...n, lookup: 'not_found' });
  }
  return center ? { centerOk: true, items } : null;
}

export function haversineKm(a, b) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

// 查中心點與 4 個景點，回傳原始結果（不含門檻判斷，換門檻不必重查）。
// 中心點查不到或出錯 → 整區視為未驗證。
export async function lookupNearby(plan, onProgress = () => {}) {
  let center = null;
  try { center = await geocode(plan.center.query); } catch { center = null; }
  const items = [];
  for (const n of plan.nearby) {
    let r;
    if (!center) r = { ...n, lookup: 'error' };
    else {
      try {
        const p = await geocode(n.query);
        r = p ? { ...n, lookup: 'found', km: haversineKm(center, p) } : { ...n, lookup: 'not_found' };
      } catch { r = { ...n, lookup: 'error' }; }
    }
    items.push(r);
    onProgress(items.length);
  }
  return { centerOk: !!center, items };
}

// 依距離門檻分成 verified / too_far / not_found / unverified
export function classify(raw, thresholdKm) {
  return raw.items.map((i) => {
    if (!raw.centerOk || i.lookup === 'error') return { ...i, state: 'unverified' };
    if (i.lookup === 'not_found') return { ...i, state: 'not_found' };
    return { ...i, state: i.km <= thresholdKm ? 'verified' : 'too_far' };
  });
}
