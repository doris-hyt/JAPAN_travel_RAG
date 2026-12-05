// 旅行足跡的資料邏輯（不碰 DOM，瀏覽器與 Node 測試共用）。2026-11-30 新增。
// 一趟行程裡去的每個景點、餐廳、咖啡廳、活動各一張卡：去過就蓋章、打星星。
// 卡片從行程的時刻表取地點（只收收藏庫有資料的，車站、「自由時間」不算），同一個地點出現兩次只算一張。
import { tripDays, tripRows } from './chat.js';

const KINDS = {
  spot: { icon: '📍', label: '景點' }, restaurant: { icon: '🍜', label: '餐廳' },
  cafe: { icon: '☕', label: '咖啡廳' }, event: { icon: '🎪', label: '活動' },
};

// → [{ day, heading, items: [{ name, type, icon, label, region }] }]（沒有地點的天不列）
export function stampDays(index, tripId) {
  const byName = new Map();
  for (const c of index.chunks) {
    if (!KINDS[c.type]) continue;
    for (const n of [c.title, ...(c.names || [])]) if (n && !byName.has(n)) byName.set(n, c);
  }
  const seen = new Set();
  const out = [];
  for (const d of tripDays(index, tripId).filter((x) => x.n)) {
    const items = [];
    for (const r of tripRows(d.table)) {
      const c = byName.get(r.name);
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      items.push({ name: c.title, type: c.type, ...KINDS[c.type], region: String(c.region || '').split('-').pop() });
    }
    if (items.length) out.push({ day: d.n, heading: d.heading, items });
  }
  return out;
}

// 旅行足跡只列「有圖」的地點（2026-11-30 使用者決定，之後有更多景點圖再加進 data/spot-images.json）。
// images：{ 地點名稱: { file, alt } }。沒有任何圖片時退回全部顯示，免得整頁是空的
export function onlyWithImages(days, images = {}) {
  if (!Object.keys(images).length) return days;
  return days.map((d) => ({ ...d, items: d.items.filter((i) => images[i.name]) })).filter((d) => d.items.length);
}

// 存起來的一筆：{ done: 'YYYY-MM-DD'｜'', rating: 0–5 }（2026-11-30 使用者決定不寫感想，舊資料裡的 note 讀進來就丟掉）。壞資料一律洗成合法的，不信任瀏覽器裡存的東西
export function cleanRec(r) {
  const done = typeof r?.done === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.done) ? r.done : '';
  const rating = Number.isInteger(r?.rating) && r.rating >= 1 && r.rating <= 5 ? r.rating : 0;
  return { done, rating: done ? rating : 0 };   // 沒蓋章就沒有分數
}

// 進度：{ done, total }
export function progress(days, recs = {}) {
  const items = days.flatMap((d) => d.items);
  return { done: items.filter((i) => cleanRec(recs[i.name]).done).length, total: items.length };
}

// 日期顯示成「11/30」
export const shortDate = (iso) => (/^\d{4}-(\d{2})-(\d{2})$/.test(iso) ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}` : '');
