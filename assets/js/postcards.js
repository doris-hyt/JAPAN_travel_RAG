// 明信片的資料與整理（不碰 DOM，瀏覽器與 Node 測試共用）。2026-11-30 新增，同日改成「左邊地區、右邊明信片、點卡片翻面寫字」。
// 資料在 data/postcards.json：新增一張明信片＝圖檔放進 assets/img/（縮圖＋原圖）、這個檔加一筆，並寫上 region（地區）。
export const TEXT_MAX = 200;
const DATA_URL = new URL('../../data/postcards.json', import.meta.url);
const IMG_PATH = /^\.\/assets\/img\/[\w.-]+\.(jpe?g|png|webp)$/i;   // 只收網站自己的圖，不收外部網址

// 資料檢查：壞的那筆略過並說明原因，不讓整頁壞掉。回傳 { ok: [...], errors: [...] }
export function validPostcards(list) {
  const ok = []; const errors = []; const ids = new Set();
  if (!Array.isArray(list)) return { ok, errors: ['postcards.json 不是陣列'] };
  list.forEach((p, i) => {
    const why = [];
    for (const k of ['id', 'region', 'title', 'file', 'full']) if (typeof p?.[k] !== 'string' || !p[k].trim()) why.push(`缺少 ${k}`);
    if (typeof p?.file === 'string' && !IMG_PATH.test(p.file)) why.push('file 只能是 ./assets/img/ 底下的圖');
    if (typeof p?.full === 'string' && !IMG_PATH.test(p.full)) why.push('full 只能是 ./assets/img/ 底下的圖');
    if (ids.has(p?.id)) why.push('id 重複');
    if (why.length) return errors.push(`第 ${i + 1} 筆（${p?.id ?? '沒有 id'}）：${why.join('；')}`);
    ids.add(p.id);
    ok.push({ alt: p.title, download: `${p.title}.jpg`, ...p, region: p.region.trim() });
  });
  return { ok, errors };
}

export async function loadPostcards() {
  try {
    const r = await fetch(DATA_URL);
    if (!r.ok) return { ok: [], errors: ['讀不到 data/postcards.json'] };
    return validPostcards(await r.json());
  } catch (e) { return { ok: [], errors: [e.message] }; }
}

// 左邊的地區分類：[{ region, count }]，照第一次出現的順序
export function regionsOf(list) {
  const m = new Map();
  for (const p of list) m.set(p.region, (m.get(p.region) || 0) + 1);
  return [...m].map(([region, count]) => ({ region, count }));
}
export const inRegion = (list, region) => list.filter((p) => p.region === region);

// 背面寫的字：去掉控制字元、頭尾空白，最多 200 字；換行保留（最多連續兩行空行）
export function cleanText(s) {
  return typeof s === 'string'
    ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, TEXT_MAX)
    : '';
}
