// 旅遊收藏庫檢索：BM25（中文用 2 字切詞），純邏輯、不碰 DOM，瀏覽器與 Node 都能用。
// 資料來自 data/rag/chunks.json（npm run rag 產生）。這裡的 search() 是唯一的檢索入口；
// 之後想換成向量檢索，只換這個函式。
export const MIN_COVERAGE = 0.34; // 問題的詞至少有這個比例出現在最佳 chunk，否則視為「沒有資料」
export const MIN_SCORE = 2.5;

// 日文漢字與繁中字形對照（索引與查詢都先轉，所以「渋谷」「澀谷」找得到彼此）
const VARIANT = { 渋: '澀', 浅: '淺', 沢: '澤', 黒: '黑', 駅: '站', 蔵: '藏', 国: '國', 広: '廣', 関: '關', 鉄: '鐵', 県: '縣', 区: '區', 気: '氣', 売: '賣', 楽: '樂', 歩: '步', 点: '點', 営: '營', 円: '圓', 価: '價', 実: '實', 験: '驗', 経: '經', 発: '發', 変: '變', 伝: '傳', 続: '續', 竜: '龍', 辺: '邊', 旧: '舊', 寿: '壽', 隠: '隱', 満: '滿', 来: '來', 当: '當', 学: '學', 医: '醫', 会: '會', 体: '體' };
// 問句裡的功能字與日文助詞：不拿來比對（索引與查詢都先拿掉，所以兩邊一致）
// 「什」也算（「什麼」的「麼」已經在裡面）：不然「鎌倉有什麼好玩的」會多一個「什」，覆蓋率掉到門檻以下被拒答（2026-11-23 首頁區域卡片實測）
const STOP = new Set([...'的了嗎呢吧是有哪些怎麼麼什要多久幾請問我你想去到在和與或也都就啊嘛のはがをにでともへや']);
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;

export function normalize(s) {
  const t = String(s ?? '').normalize('NFKC').toLowerCase();
  let out = '';
  let prev = '';
  for (const ch of t) {
    const c = ch === '々' ? prev : (VARIANT[ch] ?? ch); // 「代々木」＝「代代木」
    out += c; prev = c;
  }
  return out;
}

export function tokenize(s) {
  const t = normalize(s);
  const toks = [];
  let run = '';
  const flush = () => {
    if (run.length === 1) toks.push(run);
    else for (let i = 0; i < run.length - 1; i++) toks.push(run.slice(i, i + 2));
    run = '';
  };
  let word = '';
  const flushWord = () => { if (word) { toks.push(word); word = ''; } };
  for (const ch of t) {
    if (CJK.test(ch) && !STOP.has(ch)) { flushWord(); run += ch; }
    else if (/[a-z0-9]/.test(ch)) { flush(); word += ch; }
    else { flush(); flushWord(); }
  }
  flush(); flushWord();
  return toks;
}

// b 比一般的 0.75 低：頁面長短差很多（車站頁約 100 字、景點頁約 2,000 字），長度懲罰太重會讓短頁面搶到前面
export function buildIndex(chunks, { k1 = 1.2, b = 0.3 } = {}) {
  const docs = chunks.map((c) => {
    // 名稱與別名多算幾次，讓店名、景點名的命中更重要
    const names = (c.names || []).join(' ');
    const toks = [...tokenize(c.text), ...tokenize(c.title || ''), ...tokenize(names), ...tokenize(names)];
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    return { chunk: c, tf, len: toks.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.len, 0) / (docs.length || 1);
  return { docs, df, N: docs.length, avg, k1, b, entities: buildEntities(chunks), chunks };
}

// 區域頁分三塊（概要／逛法建議／店家候選）：問句的語氣決定哪一塊該排前面
const INTENT = [
  ['shops', /哪些|有什麼|有哪|推薦|清單|哪家|店家|有沒有|哪裡有|哪裡買/],
  ['routes', /怎麼逛|怎麼走|怎麼玩|路線|行程|順序|動線|半日|一天|逛法|散步|散策|停留|逛多久|玩多久/],
  ['overview', /是什麼|介紹|特色|簡介|怎麼去|交通|代表/],
];
const INTENT_BOOST = 1.5;
const AREA_BOOST = 3;
const NO_INTENT_PENALTY = 0.75; // 問句有明確語氣時，其他塊稍微往後排
const STATION_WORDS = /站|駅|車站|交通|電車|地鐵|線|出口|轉乘/;

// 預設不搜路段頁：路段頁又短、名稱又重複，會擠掉景點頁；交通題另用 findRoute()
export function search(index, query, { k = 5, types = null, includeRoutes = false } = {}) {
  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  // 問句點名了某個景點或店家時，區域頁的語氣加權不適用（否則區域頁的代表景點段落會蓋過該景點自己的頁面）
  const named = findEntities(index, query).some((e) => e.type !== 'station');
  const intents = new Set(named ? [] : INTENT.filter(([, re]) => re.test(String(query))).map(([name]) => name));
  const qn = normalize(query).replace(/[\s・･·]/g, '');
  const areas = index.chunks
    .filter((c) => c.type === 'region' && /^[^・]+-[^・]{2,}/.test(c.title))
    .filter((c) => qn.includes(c.title.split('・')[0].replace(/^.*-/, '')))
    .map((c) => c.id.split('#')[0]);
  const hits = [];
  for (const d of index.docs) {
    if (types ? !types.includes(d.chunk.type) : (!includeRoutes && d.chunk.type === 'route')) continue;
    let score = 0; let matched = 0;
    for (const t of q) {
      const f = d.tf.get(t);
      if (!f) continue;
      matched++;
      const n = index.df.get(t) || 0;
      const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (index.k1 + 1)) / (f + index.k1 * (1 - index.b + index.b * (d.len / index.avg))));
    }
    if (d.chunk.part && intents.size) score *= intents.has(d.chunk.part) ? INTENT_BOOST : NO_INTENT_PENALTY;
    // 問句點名了某個區域（「澀谷有什麼午餐」）：那個區域的頁面優先。否則「午餐、咖啡廳」這類字多的詞，會把別的區域的店家擠上來
    if (areas.some((a) => d.chunk.id.startsWith(a))) score *= AREA_BOOST;
    // 車站頁很短、名稱又常出現在景點的文字裡；問題沒提到車站或交通時，車站頁往後排
    if (d.chunk.type === 'station' && !STATION_WORDS.test(String(query))) score *= 0.5;
    if (score > 0) hits.push({ chunk: d.chunk, score, coverage: matched / q.length });
  }
  hits.sort((a, b2) => b2.score - a.score);
  return hits.slice(0, k);
}

// 有沒有可靠的命中；沒有的話，聊天頁不呼叫 LLM，直接回「收藏庫沒有這項資訊」
export function hasAnswer(hits) {
  const top = hits[0];
  return !!top && top.coverage >= MIN_COVERAGE && top.score >= MIN_SCORE;
}

// ---------- 交通題：用起點、終點的名稱精確找路段頁，不靠關鍵字排名 ----------
const ENTITY_TYPES = new Set(['station', 'spot', 'restaurant', 'cafe', 'event']);

function buildEntities(chunks) {
  const ents = [];
  for (const c of chunks) {
    if (!ENTITY_TYPES.has(c.type)) continue;
    let names = (c.names || []).map(normalize).map((n) => n.replace(/[\s・･·]/g, ''));
    // 車站的別名：使用者常省略「站」（「新宿到下北澤」）
    if (c.type === 'station') names = [...names, ...names.map((n) => n.replace(/站$/, ''))];
    names = [...new Set(names.filter((n) => n.length >= 2))];
    ents.push({ id: c.id, type: c.type, title: c.title, names });
  }
  return ents;
}

// 回傳問題裡出現的地點（較長的名稱優先，被長名稱蓋住的短名稱不算）
export function findEntities(index, query) {
  const q = normalize(query).replace(/[\s・･·]/g, '');
  const found = [];
  for (const e of index.entities) {
    let best = null;
    for (const n of e.names) {
      const pos = q.indexOf(n);
      if (pos >= 0 && (!best || n.length > best.len)) best = { pos, len: n.length };
    }
    if (best) found.push({ ...e, ...best });
  }
  found.sort((a, b2) => b2.len - a.len);
  const taken = []; const out = [];
  for (const f of found) {
    if (taken.some((t) => f.pos < t.pos + t.len && t.pos < f.pos + f.len)) continue;
    taken.push(f); out.push(f);
  }
  return out.sort((a, b2) => a.pos - b2.pos);
}

// 問句是不是在問「怎麼去、要多久」。只有這種問題才該呼叫 findRoute()，否則「淺草的大黑家幾點開」會被誤當交通題。
export const isTransportQuestion = (q) => /到|去|從|往|走|搭|坐|乘|轉乘|移動|車程|步行|多久|幾分|分鐘|交通/.test(String(q));

// 問題裡有兩個地點時，找它們之間的路段頁（先出現的當起點，後出現的當終點，例如「A 到 B」）。
// 回傳 { from, to, routes, reversedOnly }：routes 是同方向的路段；只有反方向時 reversedOnly 為 true
// （路段頁一個方向一筆，反方向沒查過不補，由呼叫端提醒）；兩者都沒有時 routes 是空陣列，應回「時間待查」。
export function findRoute(index, query) {
  const ents = findEntities(index, query);
  if (ents.length < 2) return null;
  const routes = index.chunks.filter((c) => c.type === 'route');
  const between = (a, b2) => routes.filter((r) => r.from_id === a.id && r.to_id === b2.id);
  for (let i = 0; i < ents.length; i++) {
    for (let j = i + 1; j < ents.length; j++) {
      const direct = between(ents[i], ents[j]);
      if (direct.length) return { from: ents[i], to: ents[j], routes: direct, reversedOnly: false };
    }
  }
  for (let i = 0; i < ents.length; i++) {
    for (let j = i + 1; j < ents.length; j++) {
      const rev = between(ents[j], ents[i]);
      if (rev.length) return { from: ents[i], to: ents[j], routes: rev, reversedOnly: true };
    }
  }
  return { from: ents[0], to: ents[1], routes: [], reversedOnly: false };
}

// 瀏覽器端載入索引（Node 端測試直接傳 chunks）
export async function loadIndex(url = new URL('../../data/rag/chunks.json', import.meta.url)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`讀不到檢索索引（HTTP ${res.status}）。請先執行 npm run rag，並用 python -m http.server 8000 開網站。`);
  const data = await res.json();
  return buildIndex(data.chunks);
}
