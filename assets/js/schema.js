// 計畫格式檢查。純邏輯，不碰畫面；網頁與 scripts/check.mjs 共用。
export const TYPES = ['place', 'activity'];
export const TAGS = ['food', 'culture', 'nature', 'shopping', 'photo'];
export const CONFIDENCE = ['低', '中', '高'];
// 附近推薦的類別與推薦依據：跟旅遊收藏庫的推薦規則一樣（travel-spots-dataset/rules/workflows/recommend.md，2026-11-24 起）
export const CATEGORIES = ['景點', '美食', '咖啡廳甜點', '購物', '娛樂', '活動'];
// 2026-11-25 起：美食、咖啡廳甜點、活動，網站上的 AI 只給「類型建議」（例如「老字號天丼店」），不給具體店名
// （AI 沒有網路，店名常是編的、店也可能歇業）；具體店家只由收藏庫的推薦流程查證後產生，要確認營業中。
// 地區的寫法：使用者在表單用「,」分開國家和城市（日本,小樽），存起來統一成「・」（日本・小樽）
export const normalizeRegion = (r) => String(r || '').trim().replace(/\s*[,，、・]\s*/, '・');
export const displayRegion = (r) => String(r || '').replace('・', ',');
export const TIP_CATS = ['美食', '咖啡廳甜點', '購物', '活動'];   // 娛樂（大型遊樂設施）可以寫具體名稱，跟景點一樣能收藏
// AI 推薦理由不能有沒有根據的評價（prompts/spot-card.md 也寫了；AI 常忘，所以程式再擋一次）
// 景點本身就是店家的，不用再推薦同一類（咖啡廳推咖啡廳沒意義）。只認明確的關鍵字，避免誤擋
const SELF_CAFE = /カフェ|cafe|coffee|珈琲|コーヒー|咖啡|喫茶|甜點|スイーツ|パティスリー|ケーキ/i;
const SELF_FOOD = /レストラン|食堂|ラーメン|拉麵|寿司|壽司|居酒屋|焼肉|燒肉|餐廳|そば|蕎麥|うどん|烏龍麵|天ぷら|天婦羅/;
// 景點本身是店家（餐廳、咖啡廳甜點、購物）時，介紹裡的店內細節（菜單、裝潢、景色、付款、座位、預約）AI 不可能知道，常是編的。
// 這條規則 gpt-oss 常常違反（連續退回 4 次都過不了），所以不整張退回，改成在預覽上標警告（storeDetailWarning）；要寫要等 /spot-verify 查證過
const STORE_KINDS = ['美食', '咖啡廳甜點', '購物'];
const STORE_DETAIL = /招牌|菜單|裝潢|氛圍|昭和|復古|信用卡|現金|無線網路|Wi-?Fi|座位|預約|預訂|排隊|限定|俯瞰|眺望|景色|風景|景致|外帶|點選|品嚐|品嘗/i;
const PRAISE = /必吃|必嘗|必訪|必買|必去|最好吃|最好玩|最棒|最美味|最推薦|第一名|超好吃|人氣No\.?1/;
export const isTip = (n) => TIP_CATS.includes(n && n.category);
export const BASES = ['地理相近', '主題相近', '季節時令', '互補體驗'];
const DATE_LIKE = /\d+\s*(年|月|日|號)|\d{1,2}\s*[\/／]\s*\d{1,2}/;   // 活動不寫日期（AI 不能上網，會猜錯）

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /https?:\/\/|www\./i;
const PRICE_RE = /\d[\d,.]*\s*(元|円|日圓|日元|塊|TWD|NT\$?|JPY|USD|美元)|[¥￥$]\s*\d/i;
const HOURS_RE = /營業時間|營業中|開放時間|門票|入場費|入場券|票價|拜觀料|收費/;

const PLAN_KEYS = ['id', 'title', 'type', 'region', 'user_note', 'photos', 'center', 'summary', 'route',
  'stay_time', 'tips', 'nearby', 'fixed_fares', 'sources', 'checked_date', 'confidence'];
const NEARBY_KEYS = ['name', 'query', 'reason', 'tags'];
const NEARBY_OPTIONAL = ['category', 'basis'];   // 舊的景點沒有，新的 AI 推薦一定要有（validateAiDraft 檢查）
const PHOTO_KEYS = ['file', 'caption'];
const PHOTO_FILE = /^[a-z0-9][a-z0-9._-]*\.(jpe?g|png|webp)$/i;
export const MAX_PHOTOS = 8;

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

function sameKeys(obj, keys, label, errs) {
  const extra = Object.keys(obj).filter((k) => !keys.includes(k));
  const missing = keys.filter((k) => !(k in obj));
  if (extra.length) errs.push(`${label} 有多餘欄位：${extra.join('、')}（欄位固定，不可自行增減）`);
  if (missing.length) errs.push(`${label} 缺少欄位：${missing.join('、')}`);
}

// ---- AI 草稿：聊天 AI 或範例檔輸出，格式＝計畫去掉由程式補的欄位，id 換成 slug ----
const DRAFT_KEYS = ['slug', 'title', 'type', 'region', 'center', 'summary', 'route', 'stay_time', 'tips', 'nearby'];
export const AI_ERRORS = {
  off_topic: '這段內容好像和旅遊無關，換一個景點或活動再試試。',
};

function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 把可能夾帶說明文字或 ``` 圍欄的 AI 回應解析成物件；失敗會丟出 Error
export function parseJsonLoose(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('找不到 JSON，請確認貼上的是完整的回應');
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { throw new Error(`JSON 格式不正確：${e.message}`); }
}

// 補上程式負責的欄位。slug 與既有 id 重複就加 -2、-3…
export function draftToPlan(draft, { userNote = '', existingIds = [] }) {
  let id = draft.slug, n = 2;
  while (existingIds.includes(id)) id = `${draft.slug}-${n++}`;
  return {
    id, title: draft.title, type: draft.type, region: draft.region, user_note: userNote, photos: [],
    center: draft.center, summary: draft.summary, route: draft.route, stay_time: draft.stay_time, tips: draft.tips,
    nearby: draft.nearby, fixed_fares: [], sources: ['使用者提供的資料與 AI 整理'], checked_date: localDate(), confidence: '低',
  };
}

// 回傳錯誤陣列；{"error":"off_topic"} 等回傳該代碼（單一元素，對應 AI_ERRORS）
export function validateAiDraft(d, opts = {}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['草稿必須是 JSON 物件'];
  if (typeof d.error === 'string' && AI_ERRORS[d.error]) return [d.error];
  const errs = [];
  sameKeys(d, DRAFT_KEYS, '草稿', errs);
  if (errs.length) return errs;
  const out = validatePlan(draftToPlan(d, {}));
  // AI 推薦一定要分類別、寫推薦依據；活動最多 1 個；同一類裡同一種依據最多 2 個（收藏庫的規則）
  if (Array.isArray(d.nearby)) {
    if (d.nearby.length < 4) out.push(`附近推薦至少 4 個（目前 ${d.nearby.length} 個）`);
    d.nearby.forEach((n, i) => {
      if (!n) return;
      if (!CATEGORIES.includes(n.category)) out.push(`nearby[${i}].category 要是：${CATEGORIES.join('、')}`);
      if (!BASES.includes(n.basis)) out.push(`nearby[${i}].basis 要是：${BASES.join('、')}`);
      const praise = String(n.reason || '').match(PRAISE);
      if (praise) out.push(`nearby[${i}].reason 有沒有根據的評價「${praise[0]}」，不能寫`);
    });
    if (d.nearby.filter((n) => n && n.category === '活動').length > 1) out.push('活動最多推薦 1 個');
    const self = `${d.title || ''} ${(d.center && d.center.name) || ''}`;
    // opts.selfCategory：使用者在表單選的類型，比標題關鍵字準；選「景點」或沒選時才靠關鍵字猜是不是咖啡廳、餐廳
    const picked = opts.selfCategory && opts.selfCategory !== '景點' ? opts.selfCategory : '';
    const selfCat = picked || (SELF_CAFE.test(self) ? '咖啡廳甜點' : SELF_FOOD.test(self) ? '美食' : '');
    if (selfCat && d.nearby.some((n) => n && n.category === selfCat)) out.push(`這個景點本身就是「${selfCat}」，附近推薦不要再推薦「${selfCat}」`);
    const seen = {};
    for (const n of d.nearby) if (n) seen[`${n.category}|${n.basis}`] = (seen[`${n.category}|${n.basis}`] || 0) + 1;
    for (const [k, c] of Object.entries(seen)) if (c > 2) out.push(`「${k.split('|')[0]}」裡「${k.split('|')[1]}」用了 ${c} 次（同一類同一種依據最多 2 個）`);
  }
  return out;
}

// 店家介紹裡有哪些沒確認的店內細節字眼（回傳字眼陣列，空陣列＝沒有）。只警告、不退回
export function storeDetailWarning(d, opts = {}) {
  const selfText = `${d.title || ''} ${(d.center && d.center.name) || ''}`;
  const isStore = STORE_KINDS.includes(opts.selfCategory) || ((!opts.selfCategory || opts.selfCategory === '景點') && (SELF_CAFE.test(selfText) || SELF_FOOD.test(selfText)));
  if (!isStore) return [];
  const body = [d.summary, ...(Array.isArray(d.route) ? d.route : []), ...(Array.isArray(d.tips) ? d.tips : [])].join(' ');
  return [...new Set(body.match(new RegExp(STORE_DETAIL.source, 'gi')) || [])];
}

// 回傳錯誤陣列，空陣列＝通過
export function validatePlan(p) {
  const errs = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['計畫必須是 JSON 物件'];
  sameKeys(p, PLAN_KEYS, '計畫', errs);
  if (!KEBAB.test(p.id || '')) errs.push('id 必須是英文小寫 kebab-case，例如 kyoto-kinkakuji');
  if (!isStr(p.title)) errs.push('title 不可空白');
  if (!TYPES.includes(p.type)) errs.push('type 必須是 place 或 activity');
  if (!isStr(p.region) || p.region.trim().length > 30) errs.push('region 要寫「國家・城市」，例如 日本・京都、韓國・首爾（最多 30 字）');
  if (typeof p.user_note !== 'string' || p.user_note.length > 500) errs.push('user_note 必須是字串，最多 500 字');
  if (!Array.isArray(p.photos) || p.photos.length > MAX_PHOTOS) errs.push(`photos 必須是陣列，最多 ${MAX_PHOTOS} 張`);
  else p.photos.forEach((ph, i) => {
    const L = `photos[${i}]`;
    if (!ph || typeof ph !== 'object') return errs.push(`${L} 必須是物件`);
    sameKeys(ph, PHOTO_KEYS, L, errs);
    if (!isStr(ph.file) || !PHOTO_FILE.test(ph.file)) errs.push(`${L}.file 只能是 assets/img/ 裡的檔名（jpg、png、webp），不可含路徑`);
    if (typeof ph.caption !== 'string' || ph.caption.length > 40) errs.push(`${L}.caption 必須是字串，最多 40 字（可留空）`);
  });
  if (!p.center || !isStr(p.center.name) || !isStr(p.center.query)) errs.push('center 必須有 name 與 query');
  else if (Object.keys(p.center).length !== 2) errs.push('center 只能有 name 與 query（不要寫經緯度）');
  if (!isStr(p.summary)) errs.push('summary 不可空白');
  else if (p.summary.length < 40 || p.summary.length > 150) errs.push(`簡介（summary）要 40–150 字（目前 ${p.summary.length} 字）`);
  if (!Array.isArray(p.route) || p.route.length < 3 || p.route.length > 6 || !p.route.every(isStr)) errs.push('route 要 3–6 步，每步一句');
  if (!isStr(p.stay_time)) errs.push('stay_time 不可空白');
  if (!Array.isArray(p.tips) || p.tips.length > 3 || !p.tips.every(isStr)) errs.push('tips 最多 3 則');
  if (!Array.isArray(p.nearby) || p.nearby.length < 3 || p.nearby.length > 8) errs.push('nearby 要 3–8 個');
  else p.nearby.forEach((n, i) => {
    const L = `nearby[${i}]`;
    if (!n || typeof n !== 'object') return errs.push(`${L} 必須是物件`);
    const extra = Object.keys(n).filter((k) => !NEARBY_KEYS.includes(k) && !NEARBY_OPTIONAL.includes(k));
    const missing = NEARBY_KEYS.filter((k) => !(k in n));
    if (extra.length) errs.push(`${L} 有多餘欄位：${extra.join('、')}（欄位固定，不可自行增減）`);
    if (missing.length) errs.push(`${L} 缺少欄位：${missing.join('、')}`);
    if ('category' in n && !CATEGORIES.includes(n.category)) errs.push(`${L}.category 要是：${CATEGORIES.join('、')}`);
    if ('basis' in n && !BASES.includes(n.basis)) errs.push(`${L}.basis 要是：${BASES.join('、')}`);
    if (n.category === '活動' && DATE_LIKE.test(String(n.reason || ''))) errs.push(`${L} 是活動，不要寫日期（日期要查證後才寫）`);
    if (!isStr(n.name) || !isStr(n.query)) errs.push(`${L} 需要 name 與 query`);
    if (!isStr(n.reason) || n.reason.trim().length < 10) errs.push(`${L}.reason 要具體說明為什麼推薦（至少 10 字）`);
    if (!Array.isArray(n.tags) || n.tags.length < 1 || n.tags.length > 3 || !n.tags.every((t) => TAGS.includes(t)))
      errs.push(`${L}.tags 要 1–3 個，只能用：${TAGS.join('、')}`);
  });
  if (!Array.isArray(p.fixed_fares)) errs.push('fixed_fares 必須是陣列');
  else p.fixed_fares.forEach((f, i) => {
    if (!f || !isStr(f.label) || !(f.one_way > 0) || typeof f.round_trip !== 'boolean' || !isStr(f.source) || !DATE.test(f.checked || ''))
      errs.push(`fixed_fares[${i}] 需要 label、one_way、round_trip、source、checked`);
  });
  if (!Array.isArray(p.sources) || !p.sources.every(isStr)) errs.push('sources 必須是字串陣列');
  if (!DATE.test(p.checked_date || '')) errs.push('checked_date 格式要 YYYY-MM-DD');
  if (!CONFIDENCE.includes(p.confidence)) errs.push('confidence 必須是 低／中／高');

  // 全文檢查：網址、價格、營業時間／門票（user_note 是使用者自己的話，不檢查）
  const { user_note, ...rest } = p;
  if (URL_RE.test(JSON.stringify(rest))) errs.push('不可出現網址（資訊連結由程式依名稱產生）');
  const texts = [p.summary, ...(Array.isArray(p.route) ? p.route : []), ...(Array.isArray(p.tips) ? p.tips : []), p.stay_time,
    ...(Array.isArray(p.nearby) ? p.nearby.map((n) => n && n.reason) : []),
    ...(Array.isArray(p.photos) ? p.photos.map((ph) => ph && ph.caption) : [])];
  if (texts.some((t) => typeof t === 'string' && PRICE_RE.test(t))) errs.push('不可出現價格（價格只來自參數表）');
  if (texts.some((t) => typeof t === 'string' && HOURS_RE.test(t))) errs.push('不可出現營業時間或門票（畫面會標示「待確認」）');
  return errs;
}
