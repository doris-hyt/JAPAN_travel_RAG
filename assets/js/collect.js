// 我的收藏（新增景點收藏的景點卡）和旅遊資料庫的對照：哪些已查證（AI 旅遊助手能回答）、哪些還待查證。
// 首頁地圖、縣市頁、景點收藏、聊天頁都用這裡。上半部是純函式（Node 測試得到），下半部才讀瀏覽器的收藏與連網查縣市。
//
// 已查證＝使用中資料庫裡的景點、餐廳、咖啡廳、活動頁（照收藏庫規則查證過）
// 待查證＝景點收藏裡收藏、但資料庫還沒有的景點（名稱對不到資料庫的任何一頁）
// 收藏有兩種：整張景點卡（新增景點、計畫頁的「加入景點收藏」），和附近推薦單獨收藏的景點（pick，只有名稱與位置）。
// pick 轉成和景點卡同樣的形狀（pickToPlan），後面的統計、拒答、CSV 都不用分兩套。
import { getTrip, getMyPlans, getPicks } from './store.js';
import { geocode, cachedGeo, cachedLookup } from './geo.js';
import { prefCode, splitRegion, PREFS } from './areas.js';
import { CATEGORIES } from './schema.js';

export const PLACE_TYPES = new Set(['spot', 'restaurant', 'cafe', 'event']);
const norm = (s) => String(s || '').replace(/[\s・·()（）]/g, '').toLowerCase();

// 附近推薦的收藏 → 景點卡形狀（只有名稱、位置、推薦理由；沒有路線與簡介，不是 AI 整理的卡）
export const pickToPlan = (p) => ({
  id: p.id, title: p.name, type: 'place', region: p.region || '', user_note: '', center: { name: p.name, query: p.query },
  summary: p.reason || '', nearby: [], checked_date: p.added || '',
});

// 靈感清單收藏的說明：從哪個景點推薦、類別與推薦依據（2026-11-24 起網站不驗證距離，不再有距離標籤）
export const pickFrom = (p) => `「${p.from_title}」的靈感清單${p.category ? `・${p.category}` : ''}${p.basis ? `（${p.basis}）` : ''}`;

// 靈感清單（AI 的附近推薦，2026-11-24 起只當靈感、不驗證距離）依類別分組：[[類別, [推薦…]], …]
// 舊的景點介紹沒有類別，全部放在「推薦」一組
export function groupNearby(nearby) {
  const groups = new Map([...CATEGORIES, '推薦'].map((c) => [c, []]));
  for (const n of nearby || []) groups.get(CATEGORIES.includes(n.category) ? n.category : '推薦').push(n);
  return [...groups.entries()].filter(([, list]) => list.length);
}

// 景點的三種狀態（2026-11-24 起畫面只用這一個標籤，不再分「景點卡／附近推薦／收藏庫」）：
//   draft 待補充＝只有名稱和推薦理由（附近推薦收藏的）；pending 待查證＝有 AI 寫的介紹；verified 已查證＝收藏庫有這頁，AI 旅遊助手能回答
export const STAGE = { draft: ['badge-warn', '待補充'], pending: ['badge-mute', '待查證'], verified: ['badge-ok', '已查證'] };
export const stageOf = (index, { plan, pick }) => (dbChunkFor(index, plan) ? 'verified' : pick ? 'draft' : 'pending');
// 待補充的景點：到新增景點頁請 AI 補介紹（名稱帶過去，收藏後這筆待補充會被換掉）
export const fillUrl = (pick) => `./add.html?name=${encodeURIComponent(pick.name)}&pick=${encodeURIComponent(pick.id)}`;

// 景點的所有名稱（標題、地圖用的中心名稱、查詢字串逗號前那段）
export const planNames = (p) => [...new Set([p.title, p.center?.name, String(p.center?.query || '').split(',')[0]].map((s) => String(s || '').trim()).filter((s) => s.length >= 2))];

// 景點卡在資料庫裡有沒有對應的頁（id 或名稱完全相同才算，不做模糊比對，免得把沒查證的算成已查證）
// 先用 id 對：/spot-verify 查證時把網站收藏的 id 寫進景點頁的 site_ids，名稱寫法不同（金閣寺／鹿苑寺）也對得上
export function dbChunkFor(index, plan) {
  const byId = index.chunks.find((c) => PLACE_TYPES.has(c.type) && (c.site_ids || []).includes(plan.id));
  if (byId) return byId;
  const want = new Set(planNames(plan).map(norm));
  return index.chunks.find((c) => PLACE_TYPES.has(c.type) && [c.title, ...(c.names || [])].some((n) => want.has(norm(n)))) || null;
}

// 已收藏的景點名稱（給 AI 排除、畫面標「已在景點收藏」用）：names＝顯示用名稱，has(推薦)＝這個推薦是不是已經收藏過
export function collectedNames(collected) {
  const names = [...new Set(collected.map((it) => it.plan.title))];
  const keys = new Set(collected.flatMap((it) => planNames(it.plan).map(norm)));
  return { names, has: (n) => [n.name, String(n.query || '').split(',')[0]].some((x) => x && keys.has(norm(x))) };
}

// 每個縣市的統計：Map(code → { verified: [chunk], pending: [{ plan, own }] })
// collected：[{ plan, own, pref }]（pref 是縣市代碼，查不到或不在日本是 0／null）；mine=false 時不算收藏
export function prefStats(index, collected = [], { mine = true } = {}) {
  const out = new Map();
  const slot = (code) => { if (!out.has(code)) out.set(code, { verified: [], pending: [] }); return out.get(code); };
  for (const c of index.chunks) {
    if (!PLACE_TYPES.has(c.type)) continue;
    const code = prefCode(splitRegion(c.region).pref);
    if (code) slot(code).verified.push(c);
  }
  if (mine) for (const it of collected) if (it.pref && !dbChunkFor(index, it.plan)) slot(it.pref).pending.push(it);
  return out;
}

// 聊天：問題提到「已收藏、還沒查證」的景點 → 程式直接說明，不呼叫 AI（CLAUDE.md 第 11.1 節：沒查證的資料不給 AI 引用）
export function unverifiedRefusal(index, q, collected = []) {
  const text = norm(q);
  for (const { plan } of collected) {
    if (dbChunkFor(index, plan)) continue;
    if (planNames(plan).some((n) => text.includes(norm(n)))) {
      return {
        kind: 'refuse', reason: 'unverified',
        message: `「${plan.title}」你已經收藏了，但還沒查證，所以還不能回答它的營業時間、票價這些。到「景點收藏」匯出清單，查證並匯入新的資料庫後就可以問了。`,
        why: '這個景點還沒查證，所以沒有呼叫 AI。',
      };
    }
  }
  return null;
}

// 匯出清單（CSV，Excel 直接打開；前面加 BOM 才不會亂碼）
const CSV_HEAD = ['id', '名稱', '查詢用名稱', '國家・城市', '縣市', '緯度', '經度', '狀態', '類型', '你的想法', 'AI 推薦的附近景點', '整理日期', '收藏方式'];
const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(rows) {
  return '﻿' + [CSV_HEAD, ...rows.map((r) => CSV_HEAD.map((h) => r[h]))].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
// geo：{ lat, lng, pref } 或 null（座標只寫程式查到的，AI 不寫座標）
// 縣市用退一步查到的結果（it.pref）；座標只寫真的查到這個景點的（geo）
export function csvRow(index, { plan, pick, pref: code }, geo) {
  const c = code || geo?.pref;
  const pref = c ? PREFS[c - 1].full : '';
  return {
    id: plan.id, 名稱: plan.title, 查詢用名稱: plan.center.query, '國家・城市': plan.region, 縣市: pref,
    緯度: geo ? geo.lat.toFixed(6) : '', 經度: geo ? geo.lng.toFixed(6) : '',
    狀態: STAGE[stageOf(index, { plan, pick })][1],
    類型: plan.type === 'activity' ? '活動' : '地點',
    你的想法: plan.user_note, 'AI 推薦的附近景點': plan.nearby.map((n) => n.name).join('、'), 整理日期: plan.checked_date,
    收藏方式: pick ? `${pickFrom(pick)}：${pick.reason}` : '景點介紹',
  };
}

// ---------- 以下只在瀏覽器用 ----------
const dataUrl = (p) => new URL(`../../data/${p}`, import.meta.url).href;

// 景點收藏裡的景點卡：內建計畫從 data/plans 讀，自己用 AI 整理的從 localStorage 讀。讀不到的略過
export async function loadCollected() {
  let builtin = [];
  try { builtin = await (await fetch(dataUrl('plans/index.json'))).json(); } catch { builtin = []; }
  const mine = getMyPlans();
  const items = await Promise.all(getTrip().ids.map(async (id) => {
    if (builtin.includes(id)) {
      try { const r = await fetch(dataUrl(`plans/${id}.json`)); return r.ok ? { plan: await r.json(), own: false } : null; } catch { return null; }
    }
    const plan = mine.find((p) => p && p.id === id);
    return plan ? { plan, own: true } : null;
  }));
  // 同一個景點從兩張卡都收藏過、或已經有整張卡時，只算一次
  const seen = new Set(items.filter(Boolean).flatMap((it) => planNames(it.plan).map(norm)));
  const picks = getPicks().filter((p) => !seen.has(norm(p.name)) && seen.add(norm(p.name)))
    .map((p) => ({ plan: pickToPlan(p), own: true, pick: p }));
  return [...items.filter(Boolean), ...picks].map((it) => ({ ...it, pref: cachedPref(it) }));
}

// 景點在哪個縣市（首頁地圖用）：地圖服務常查不到小店或 AI 寫的名稱，所以依序退一步查（2026-11-24 起，收藏的都要上地圖）
//   1. 景點自己的查詢名稱  2. 推薦它的景點（靈感清單收藏的）  3. 景點的城市（region「日本・小樽」→「小樽, 日本」）
// 座標只用第 1 個（真的查到這個景點）；後兩個只拿來決定縣市
const regionQuery = (plan) => { const [country, city] = String(plan.region || '').split('・'); return city ? `${city.trim()}, ${country.trim()}` : ''; };
export const prefQueries = (it) => [it.plan.center.query, it.pick?.from_query, regionQuery(it.plan)].filter(Boolean);
// 只看快取：查到縣市就回代碼；全部都查過但都沒有就回 0（不在日本或真的查不到）；還有沒查過的回 null
export function cachedPref(it) {
  if (it.pick?.pref) return it.pick.pref;   // 從「資料庫已查證」頁籤收藏的，縣市已經知道，不用再向地圖查
  for (const q of prefQueries(it)) {   // 照順序：前面的還沒查過就先別下結論（第 1 個查到才有真的座標）
    const g = cachedLookup(q);
    if (g === undefined || (g && !('pref' in g))) return null;
    if (g && g.pref) return g.pref;
  }
  return 0;
}

// 還沒決定縣市的收藏，一個一個查（Nominatim 每秒一次，結果快取）；每查完一個呼叫 onEach 讓畫面更新
export async function fillPrefs(collected, onEach = () => {}) {
  for (const it of collected) {
    it.pref = cachedPref(it);
    if (it.pref != null) continue;
    try {
      for (const q of prefQueries(it)) {
        const g = await geocode(q, { needPref: true });
        if (g && g.pref) { it.pref = g.pref; break; }
      }
      it.pref ??= 0;
    } catch { it.pref = null; }   // 網路有問題：下次打開再查
    onEach(it);
  }
  return collected;
}
