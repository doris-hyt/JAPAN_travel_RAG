// 已查證景點頁的資料整理（不碰 DOM）：把資料庫裡一個景點的片段（chunk）拆成基本資料、各段內容、來源。
// 2026-12-01 使用者決定：標「待查證」的欄位直接不顯示（沒有資料就不用說）；網站名稱不寫在內文，來源連結統一列在最後。
import { esc } from './util.js';
import { scrubSources, sourceCards, dateOf } from './chat.js';
import { linksFor } from './links.js';

const PENDING = /待查|待確認|待補|尚未取得|無來源/;
// 基本資料要顯示的欄位（資料庫景點頁開頭的「欄位：值」），依這個順序（時段備註只剩「估計值」沒有意義，不列）
const FACTS = ['最近車站', '地址', '營業時間', '公休', '費用', '預約', '座位', '建議停留（分）', '室內外', '體力備註', '標籤'];
// 內文要顯示的段落；「來源與備註」「查證狀態」是收藏庫內部用的，不顯示
const SECTIONS = ['簡介', '看點與體驗', '實用資訊', '美食與周邊', '附近景點與交通', '注意事項'];

// 去掉一段文字裡標「待查證」的片段；整段都是待查證就回空字串
export function dropPending(text) {
  const s = String(text ?? '').trim();
  if (!PENDING.test(s)) return s;
  const parts = s.split(/[；;，,。]/).map((x) => x.trim()).filter((x) => x && !PENDING.test(x));
  return parts.join('，');
}

// 內文一行 → 安全的 HTML：拿掉網址與網站名稱、連結只留文字、**粗體**
export function inline(s) {
  const t = scrubSources(String(s).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'))
    .replace(/（另一份資料[^）]*）/g, '').replace(/（\s*）|\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();   // 只剩網站名稱的括號整個拿掉
  return esc(t).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

// 片段 → { title, region, date, summary, facts: [[欄位, 值]], sections: [{ name, blocks }], sources }
// blocks：{ ul: [HTML…] } 或 { p: HTML }
export function spotView(chunk) {
  const text = String(chunk.text || '');
  const cut = text.indexOf('\n\n# ');
  const head = cut < 0 ? text : text.slice(0, cut);
  const body = cut < 0 ? '' : text.slice(cut + 2);
  const fields = new Map();
  for (const line of head.split(/\r?\n/)) {
    const m = line.match(/^([^：]{1,12})：(.*)$/);
    if (m) fields.set(m[1], m[2].trim());
  }
  const facts = FACTS.map((k) => [k === '建議停留（分）' ? '建議停留' : k, dropPending(fields.get(k))])
    .filter(([, v]) => v).map(([k, v]) => [k, inline(k === '建議停留' && /^\d+$/.test(v) ? `${v} 分鐘` : v)]);

  const sections = [];
  let cur = null;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    const h = line.match(/^##\s+(.+)$/);
    if (h) { cur = SECTIONS.includes(h[1].trim()) ? { name: h[1].trim(), blocks: [] } : null; if (cur) sections.push(cur); continue; }
    if (!cur || !line || line.startsWith('|') || line.startsWith('#')) continue;
    const li = line.match(/^[-*]\s+(.*)$/);
    const t = (li ? li[1] : line).trim();
    // 內文整行只要提到待查，整行不顯示（半句會變成亂碼）；來源另外列在頁尾
    if (!t || PENDING.test(t) || /^資料來源[:：]/.test(t)) continue;
    const last = cur.blocks[cur.blocks.length - 1];
    if (li) { if (last?.ul) last.ul.push(inline(t)); else cur.blocks.push({ ul: [inline(t)] }); }
    else cur.blocks.push({ p: inline(t) });
  }
  const card = sourceCards([{ chunk }])[0] || { sources: [] };
  // 地圖連結由程式組（AI 不寫網址）：名稱＋地址（去掉郵遞區號）；沒有地址就用名稱加地區
  const address = String(fields.get('地址') || '').replace(/（[^）]*）|\(.*?\)/g, '').trim();
  const mapUrl = linksFor(chunk.title, `${chunk.title} ${address || `日本 ${String(chunk.region || '').replace('-', ' ')}`}`.trim())[0].url;
  return {
    mapUrl,
    title: chunk.title, region: chunk.region, date: dateOf(chunk),
    summary: inline(dropPending(fields.get('摘要'))), facts, sections: sections.filter((s) => s.blocks.length),
    sources: card.sources.filter((s) => s.url),
  };
}
