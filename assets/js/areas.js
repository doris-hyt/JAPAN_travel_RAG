// 首頁地圖的資料（不碰 DOM，Node 與瀏覽器都能跑）：哪些縣市有資料、每個縣市有哪些區域、區域的簡介與代表景點。
// 全部從檢索索引（data/rag/chunks.json）算出來，不寫死；之後換一份資料庫，地圖會自動亮起那份資料的縣市。
// 縣市一律用都道府縣代碼（13＝東京都）當識別值；收藏庫的區域名稱（「東京-淺草」的「東京」）只在這裡轉一次代碼。
import { tripDays, tripRows, listTrips } from './chat.js';
import { PREFS } from './japan-map.js';

export { PREFS };
// 收藏庫寫法 → 代碼。簡稱（東京）、全名（東京都）、日文漢字（神奈川県、静岡）都認得
const CODE_BY_NAME = new Map(PREFS.flatMap((p) => [[p.name, p.code], [p.full, p.code], [p.full.replace('縣', '県'), p.code]]));
CODE_BY_NAME.set('静岡', 22); CODE_BY_NAME.set('広島', 34); CODE_BY_NAME.set('徳島', 36); CODE_BY_NAME.set('鹿児島', 46); CODE_BY_NAME.set('沖縄', 47);
export const prefCode = (name) => CODE_BY_NAME.get(String(name).trim()) ?? null;

const SPOT_TYPES = new Set(['spot', 'restaurant', 'cafe', 'event']);

// 區域頁的第一句話當簡介（去掉粗體記號；「這頁整理自攻略」這類說明不放進簡介）
export function introOf(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !l.startsWith('【') && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('- '));
  const first = (lines[0] || '').replace(/\*\*[^*]*整理自[^*]*\*\*/g, '').replace(/\*\*/g, '')
    .replace(/約\s*[\d,.]+\s*(公尺|公里|km|m)的?/g, ''); // 畫面不顯示距離（CLAUDE.md 第 6 節）
  const parts = first.split(/(?<=。)/).map((s) => s.trim()).filter(Boolean);
  // 第一句太短（例如「神奈川縣鎌倉市。」）就接下一句
  let sentence = parts[0] || '';
  if (sentence.length < 20 && parts[1]) sentence += parts[1];
  return sentence.length > 70 ? `${sentence.slice(0, 68)}…` : sentence;
}

// 區域名稱「東京-淺草」→ 縣市「東京」、區域「淺草」
export const splitRegion = (r) => { const [pref, ...rest] = String(r).split('-'); return { pref, area: rest.join('-') || pref }; };

// 收錄範圍的一句話，例如「東京（澀谷、淺草…）、神奈川（江之島、鎌倉）」。拒答訊息、聊天頁說明都用它，不寫死
export function coverageText(index, max = 3) {
  const { byCode } = areasFromIndex(index);
  if (!byCode.size) return '';
  return [...byCode.entries()].sort((a, b) => b[1].length - a[1].length).map(([code, areas]) => {
    const names = areas.map((a) => a.area).filter((n) => n !== PREFS[code - 1].name);
    const shown = names.slice(0, max).join('、');
    return `${PREFS[code - 1].name}${shown ? `（${shown}${names.length > max ? '等' : ''}）` : ''}`;
  }).join('、');
}

export function areasFromIndex(index) {
  const regionChunks = index.chunks.filter((c) => c.type === 'region' && (!c.part || c.part === 'overview'));
  // 區域卡片的「Day N」對應第一趟行程（使用中的資料庫有好幾趟時，到行程列表看其他趟）
  const tripId = listTrips(index)[0]?.id || null;
  const days = tripDays(index, tripId).filter((d) => d.n);
  // 每天去過的地點；另外看當天主題（秋葉原那天只有自由逛，沒有景點頁）
  const dayPlaces = days.map((d) => ({ n: d.n, heading: d.heading, names: new Set(tripRows(d.table).map((r) => r.name)) }));
  const areas = regionChunks.map((c) => {
    const { pref, area } = splitRegion(c.region);
    const spots = index.chunks.filter((s) => SPOT_TYPES.has(s.type) && s.region === c.region);
    // 代表景點：景點優先、再來餐廳與咖啡廳；已收藏的排前面
    const ranked = [...spots].sort((a, b) => (a.type === 'spot' ? 0 : 1) - (b.type === 'spot' ? 0 : 1) || (a.status === '已收藏' ? 0 : 1) - (b.status === '已收藏' ? 0 : 1));
    const names = new Set(spots.map((s) => s.title));
    return {
      region: c.region, pref, area, trip: tripId,
      intro: introOf(c.text),
      spots: ranked.slice(0, 4).map((s) => s.title),
      spotCount: spots.length,
      days: dayPlaces.filter((d) => d.heading.includes(area) || [...d.names].some((n) => names.has(n))).map((d) => d.n),
    };
  }).sort((a, b) => b.spotCount - a.spotCount || a.area.localeCompare(b.area, 'zh-Hant'));
  // 依代碼分組；認不出代碼的區域（收藏庫寫了不認得的縣市名）放進 unknown，畫面不顯示但測試會抓
  const byCode = new Map(); const unknown = [];
  for (const a of areas) {
    a.code = prefCode(a.pref);
    if (a.code == null) { unknown.push(a); continue; }
    byCode.set(a.code, [...(byCode.get(a.code) || []), a]);
  }
  return { areas, byCode, unknown };
}
