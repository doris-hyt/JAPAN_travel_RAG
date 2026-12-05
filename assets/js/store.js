// localStorage 讀寫。所有 key 都在這裡定義，格式：atq.<名稱>.v<版本>
export const KEYS = {
  geocache: 'atq.geocache.v1', // Nominatim 查詢快取
  answers: 'atq.answers.v1',   // 問卷答案
  plans: 'atq.plans.v1',       // 每個計畫的已加入景點
  myplans: 'atq.myplans.v1',   // 使用者用 AI 產生的景點卡（格式同計畫檔）
  covers: 'atq.covers.v1',     // 封面圖（縮小後的 dataURL，以計畫 id 為 key）
  groqKey: 'atq.groqkey.v1',   // 使用者自備的 Groq 金鑰（只存在這個瀏覽器）
  trip: 'atq.trip.v1',         // 景點收藏：收藏的景點卡 id 清單（目前只有一個計畫）
  activeDb: 'atq.activedb.v1', // 使用中的旅遊資料庫 id（null＝內建資料）；資料庫本身存在 IndexedDB
  onlyVerified: 'atq.onlyverified.v1', // 首頁地圖「只看已查證」開關（true＝不算待查證、待補充；預設 false＝全部都算）。舊的 atq.showmine.v1（意思相反）不再讀
  picks: 'atq.picks.v1',       // 從景點卡的附近推薦單獨收藏的景點
  cardtext: 'atq.cardtext.v1', // 明信片背面寫的字：{ 明信片 id: 文字 }
  stamps: 'atq.stamps.v1',     // 旅行足跡：{ 行程 id: { 地點名稱: { done, rating } } }
};
// 附近推薦單獨收藏的景點（只有程式驗證過距離的才能收）：[{ id, name, query, from, from_title, region, reason, tags, added }]
export const getPicks = () => read(KEYS.picks, []);
export const pickId = (from, name) => `${from}::${name}`;
export const hasPick = (id) => getPicks().some((p) => p.id === id);
export const addPick = (p) => write(KEYS.picks, [...getPicks().filter((x) => x.id !== p.id), p]);
export const removePicks = (ids) => write(KEYS.picks, getPicks().filter((p) => !ids.includes(p.id)));
// 明信片背面寫的字（整理規則在 postcards.js 的 cleanText）
export const getCardText = (id) => { const t = read(KEYS.cardtext, {})[id]; return typeof t === 'string' ? t : ''; };
export function setCardText(id, text) {
  const all = read(KEYS.cardtext, {});
  if (text) all[id] = text; else delete all[id];
  return write(KEYS.cardtext, all);
}
// 旅行足跡（資料洗過的規則在 diary.js 的 cleanRec）
export const getStamps = (tripId) => read(KEYS.stamps, {})[tripId] || {};
export function setStamp(tripId, name, rec) {
  const all = read(KEYS.stamps, {});
  all[tripId] = { ...(all[tripId] || {}), [name]: rec };
  return write(KEYS.stamps, all);
}
export function clearStamps(tripId) {
  const all = read(KEYS.stamps, {});
  delete all[tripId];
  return write(KEYS.stamps, all);
}
export const getOnlyVerified = () => read(KEYS.onlyVerified, false) === true;
export const setOnlyVerified = (on) => write(KEYS.onlyVerified, !!on);

// ---------- 匯入的旅遊資料庫（IndexedDB：一份約 0.5 MB，localStorage 放不下好幾份）----------
export const IDB = { name: 'atq-db', version: 1, store: 'databases' };

function idb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('這個瀏覽器不能存資料庫（沒有 IndexedDB）。'));
    const req = indexedDB.open(IDB.name, IDB.version);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB.store, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('打不開瀏覽器的資料庫（可能是無痕模式或瀏覽器擋住儲存）。'));
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB.store, mode);
    const req = fn(tx.objectStore(IDB.store));
    tx.oncomplete = () => { db.close(); resolve(req?.result); };
    tx.onerror = () => { db.close(); reject(new Error('存取瀏覽器資料庫失敗（空間可能不夠）。')); };
  });
}
// 紀錄格式：{ id, name, config, chunksDoc, images?: { 檔名: { type, blob } }, importedAt }
export const listDbs = () => idbDo('readonly', (s) => s.getAll()).then((xs) => (xs || []).map(({ chunksDoc, images, ...meta }) => meta));
export const getDb = (id) => idbDo('readonly', (s) => s.get(id));
export const putDb = (rec) => idbDo('readwrite', (s) => s.put(rec));
export const deleteDb = (id) => idbDo('readwrite', (s) => s.delete(id));
export const getActiveDbId = () => read(KEYS.activeDb, null);
export const setActiveDbId = (id) => write(KEYS.activeDb, id ?? null);

export function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
export function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export const getAnswers = () => ({ interests: [], transport: 'transit', ...read(KEYS.answers, {}) });
export const setAnswers = (a) => write(KEYS.answers, a);
export const getMyPlans = () => read(KEYS.myplans, []);
export function saveMyPlan(plan) {
  return write(KEYS.myplans, [...getMyPlans().filter((p) => p.id !== plan.id), plan]);
}
export function deleteMyPlan(id) {
  removeFromTrip([id]);
  return write(KEYS.myplans, getMyPlans().filter((p) => p.id !== id));
}
export const getCover = (id) => read(KEYS.covers, {})[id] || null;
export function setCover(id, dataUrl) {
  const all = read(KEYS.covers, {});
  all[id] = dataUrl;
  return write(KEYS.covers, all); // 空間滿了會回傳 false
}

export const getPlanState = (id) => read(KEYS.plans, {})[id] || null;
export function setPlanState(id, state) {
  const all = read(KEYS.plans, {});
  all[id] = state;
  return write(KEYS.plans, all);
}

// 金鑰：只存在 localStorage，不寫進程式碼或檔案
export const getKey = () => read(KEYS.groqKey, '');
export const setKey = (k) => write(KEYS.groqKey, k);
export function clearKey() { try { localStorage.removeItem(KEYS.groqKey); } catch { /* 無法存取就算了 */ } }

// 景點收藏（收藏清單）
export const getTrip = () => ({ ids: [], ...read(KEYS.trip, {}) });
export const inTrip = (id) => getTrip().ids.includes(id);
export function addToTrip(id) {
  const t = getTrip();
  if (!t.ids.includes(id)) t.ids.push(id);
  return write(KEYS.trip, t);
}
export function removeFromTrip(ids) {
  const t = getTrip();
  t.ids = t.ids.filter((x) => !ids.includes(x));
  return write(KEYS.trip, t);
}
