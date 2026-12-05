// 聊天機器人的邏輯（不碰 DOM、不呼叫 LLM，Node 與瀏覽器都能跑，可以直接測試）。
// 流程：prepare() 決定要不要回答、用哪些資料 → 頁面呼叫 LLM → checkAnswer() 檢查回答 → 來源卡與提醒由程式產生。
import { search, hasAnswer, findRoute, isTransportQuestion } from './rag.js';

export const MAX_QUESTION = 300;
export const MAX_CHUNK_CHARS = 1200; // 每個片段送給 LLM 的字數上限：Groq 免費額度每分鐘 token 有限，太長連問幾題就會 429
export const MAX_HITS = 3;

// 行程題：時刻表由網站自己畫（tripTable），LLM 只寫摘要，避免它抄錯表格
export const TRIP_NOTE = '這題是行程題：網站會在你的回答下面顯示這天的完整時刻表，你只要用 2–3 句話摘要這天去哪幾個地方、重點和要注意的事，不要逐條重抄時間與分鐘數。';

export const NO_DATA = '收藏庫目前沒有這項資訊。';
// 收錄範圍不寫死：由載入資料庫時算出的 index.coverage 決定（換一份資料庫，訊息跟著換）
export const noDataMessage = (index) => `${NO_DATA}${index?.coverage ? `目前只收${index.coverage}的資料，` : ''}你可以換個問法，或問問景點、交通、旅遊行程。`;

// 行程最多 9 天（第一天～第九天、Day 1～Day 9）
const DAY_WORD = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const DAY_NUM = Object.fromEntries([...DAY_WORD.map((w, i) => [w, i + 1]), ...DAY_WORD.map((_, i) => [String(i + 1), i + 1])]);
const TRIP_INTENT = /行程|第[一二三四五六七八九1-9]天|day\s*[1-9]|[1-9]\s*天|[二三四五六七八九]天/i;
const SPOT_TYPES = new Set(['spot', 'restaurant', 'cafe', 'event']);

// 從問句抓「第幾天」，抓不到回 null
export function dayOf(q) {
  const m = String(q).match(/第\s*([一二三四五六七八九1-9])\s*天|day\s*([1-9])/i);
  return m ? DAY_NUM[m[1] || m[2]] : null;
}

export function dateOf(c) { return c.verified || c.checked || null; }

// 證據狀態：照 wiki 原有的寫，不升級、不改寫
export function evidenceText(c) {
  if (c.evidence_state) return c.evidence_state;
  if (Array.isArray(c.evidence) && c.evidence.length) {
    return [...new Set(c.evidence.map((e) => `${e.field}：${e.state}`))].slice(0, 6).join('；');
  }
  return c.status ? `頁面狀態：${c.status}` : '未標示';
}

// 決定這個問題怎麼處理。回傳：
//   { kind: 'refuse', message, reason }  不呼叫 LLM，直接回這段話
//   { kind: 'ask', mode, hits, note }    把 hits 交給 LLM
export function prepare(index, question) {
  const q = String(question ?? '').trim();
  if (!q) return { kind: 'refuse', reason: 'empty', message: '先輸入你想問的問題。' };
  if (q.length > MAX_QUESTION) return { kind: 'refuse', reason: 'too_long', message: `問題請縮短到 ${MAX_QUESTION} 字以內。` };

  // 1. 交通題：用起點、終點名稱精確找路段頁
  if (isTransportQuestion(q)) {
    const r = findRoute(index, q);
    if (r) {
      if (!r.routes.length) {
        return { kind: 'refuse', reason: 'no_route', message: `收藏庫有「${r.from.title}」和「${r.to.title}」，但還沒有這兩點之間的實測路段，時間待查。出發前請用 Google 地圖查當天的路線。` };
      }
      // note 給 LLM 看；notice 顯示在提醒列給使用者看
      const note = r.reversedOnly ? `注意：收藏庫只有反方向（${r.to.title}→${r.from.title}）的實測時間，這個方向沒量過，只能當參考。` : '';
      return { kind: 'ask', mode: 'route', hits: r.routes.slice(0, 3).map((chunk) => ({ chunk, score: 99, coverage: 1 })), note, notice: note };
    }
  }

  // 2. 行程題：有指定第幾天就直接取那一天
  if (TRIP_INTENT.test(q)) {
    const n = dayOf(q);
    // 有好幾趟行程時，「第二天」指使用中的那趟（index.currentTrip，行程頁會設定），沒有就第一趟
    const day = n && tripChunk(index, index.currentTrip, `#day${n}`);
    if (day) return { kind: 'ask', mode: 'trip', hits: [{ chunk: day, score: 99, coverage: 1 }], note: TRIP_NOTE };
    const hits = search(index, q, { k: 2, types: ['trip'] });
    if (hasAnswer(hits)) return { kind: 'ask', mode: 'trip', hits, note: '' };
  }

  // 3. 一般題：BM25 檢索；沒有可靠命中就不呼叫 LLM
  const hits = search(index, q, { k: MAX_HITS });
  if (!hasAnswer(hits)) return { kind: 'refuse', reason: 'no_data', message: noDataMessage(index) };
  return { kind: 'ask', mode: 'general', hits, note: '' };
}

// 證據表裡「沒寫／待查／無來源」的欄位。實測 AI 會把「官網沒寫費用」推論成「參拜免費」，所以明白告訴它，也拿來檢查回答。
export function unknownFields(c) {
  return (c.evidence || [])
    .filter((e) => /無來源/.test(e.state || '') || /沒寫|待查|未查|不明|null/.test(String(e.value ?? 'null')))
    .map((e) => e.field);
}

// 收藏庫內文常寫「食べログ寫…」「aumo 寫…」，AI 會照抄來源名稱。交給 AI 前先換成中性說法；
// 證據狀態（單一來源、有矛盾）還在，AI 仍然知道哪裡不確定。只影響送給 AI 的文字，收藏庫本身不動。
// 「官網」換成「官方資料」而不是「另一份資料」：「官網沒寫費用」換掉後意思不能變
const SITE_WORDS = /食べログ|tabelog|aumo(?:\s*文章)?|gltjp|GOOD LUCK TRIP|LIVE JAPAN|livejapan|ことりっぷ|co-trip|いこーよ|iko-yo|Retty|GO TOKYO|gotokyo|Instagram|\bIG\b/gi;
export function scrubSources(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/src-[a-z0-9-]+(?:、src-[a-z0-9-]+)*/g, '')
    .replace(/Google\s*地圖/g, '地圖')
    .replace(/官方網站|官網/g, '官方資料')
    .replace(SITE_WORDS, '另一份資料');
}

// ---------- 行程頁 ----------
// 一份資料庫可以有好幾趟行程：行程 chunk 的 trip 欄位是行程 id（舊資料沒有這欄，就用 id 的 # 前面那段）
const tripIdOf = (c) => c.trip || String(c.id).split('#')[0];

// 資料庫裡的行程清單（行程列表頁用）
export function listTrips(index) {
  const seen = new Map();
  for (const c of index.chunks.filter((x) => x.type === 'trip')) {
    const id = tripIdOf(c);
    if (!seen.has(id)) seen.set(id, { id, name: c.trip_name || String(c.title).slice(0, String(c.title).lastIndexOf('・')) || c.title, prefs: c.trip_prefs || [], days: 0, status: c.status, updated: c.verified });
    if (/#day\d+$/.test(c.id)) seen.get(id).days += 1;
  }
  return [...seen.values()];
}

// 某趟行程的某一塊（#overview、#day2）；tripId 沒給就用第一趟
export function tripChunk(index, tripId, suffix) {
  const id = tripId || listTrips(index)[0]?.id;
  return index.chunks.find((c) => c.type === 'trip' && tripIdOf(c) === id && c.id.endsWith(suffix)) || null;
}

// 行程片段 → 頁籤資料：n=0 是總覽（前言與注意事項），之後每天一個。內容都直接取自收藏庫，不經過 AI
export function tripDays(index, tripId = null) {
  const pick = (suffix) => tripChunk(index, tripId, suffix);
  const out = [];
  const ov = pick('#overview');
  if (ov) out.push({ n: 0, label: '總覽', chunk: ov, heading: '前言與注意事項', blocks: mdBlocks(ov.text), table: null });
  for (let n = 1; n <= 14; n++) {
    const c = pick(`#day${n}`);
    if (!c) continue;
    const heading = (c.title.split('・').pop() || '').replace(/^Day\s*\d+｜/, '');
    out.push({ n, label: `Day ${n}`, chunk: c, heading, table: tripTable(c), blocks: mdBlocks(c.text).filter((b) => b.type === 'li') });
  }
  return out;
}

// 很小的 Markdown 解析：只認 ## 標題、- 列點、一般段落；表格與檔頭（【…】、行程性質、# 標題）略過
export function mdBlocks(text) {
  const blocks = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('|') || l.startsWith('【') || l.startsWith('行程性質：') || /^#{1,1}\s/.test(l) || /^###\s/.test(l)) continue;
    if (/^##\s/.test(l)) blocks.push({ type: 'h', text: l.replace(/^##\s*/, '') });
    else if (/^[-*]\s/.test(l)) blocks.push({ type: 'li', text: l.replace(/^[-*]\s*/, '') });
    else blocks.push({ type: 'p', text: l });
  }
  return blocks;
}

// 行程頁的問答：使用者正在看第 n 天（0＝總覽）。問題裡的「這天」「這裡」就是指它，所以把當天的行程一起交給 AI；
// 問題點名了別的景點，就再加上那個景點的資料。問的是別天或交通路段，照一般流程。
export function prepareForDay(index, question, n, tripId = null) {
  const prep = prepare({ ...index, currentTrip: tripId }, question);
  if (prep.kind === 'refuse' && prep.reason !== 'no_data') return prep; // 空白、太長、沒有路段頁
  if (prep.kind === 'ask' && (prep.mode === 'route' || (prep.mode === 'trip' && dayOf(question)))) return prep;
  const day = tripChunk(index, tripId, n ? `#day${n}` : '#overview');
  if (!day) return prep;
  const others = prep.kind === 'ask' ? prep.hits.filter((h) => h.chunk.type !== 'trip').slice(0, 2) : [];
  const where = n ? `Day ${n}` : '總覽（前言與注意事項）';
  return {
    kind: 'ask', mode: 'day',
    hits: [{ chunk: day, score: 99, coverage: 1 }, ...others],
    note: `使用者正在看行程的 ${where}，問題裡的「這天」「今天」「這裡」指的就是它。時刻表已經顯示在畫面上，不要逐條重抄時間；直接回答他的問題，例如要不要調整、哪裡要注意。行程是 AI 排的草案，調整建議只能用參考資料裡有的景點與時間。`,
  };
}

// 店家候選清單是很長的表格，照原樣截斷會只剩前面幾列（實測澀谷只截到商店街和美術館，餐廳都被切掉，AI 就回「沒有資料」）。
// 所以每列壓成「店名（類型）：特色｜營業與備註」，各欄截短，讓整張清單放得進去；來源欄不送。
export const MAX_SHOPS_CHARS = 2600;
export function condenseShops(text) {
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const cells = line.split('|').map((x) => x.trim());
    if (line.trim().startsWith('|') && cells.length >= 5 && !/^[-:\s]+$/.test(cells[1]) && cells[1] !== '店名／地點') {
      out.push(`- ${cells[1]}（${cells[2]}）：${cut(cells[3], 26)}｜${cut(cells[4], 30)}`);
    } else if (!line.trim().startsWith('|') || cells.length < 5) out.push(line);
  }
  return out.join('\n');
}

// 把檢索結果編號（[S1]、[S2]…）交給 LLM；日期與證據狀態由程式寫進去，不讓 LLM 自己猜
export function buildContext(hits, note = '') {
  // 不把來源名稱交給 AI：回答不該提來源名稱（使用者決定，2026-11-23），連結由網站自己列在下面
  const blocks = hits.map((h, i) => {
    const c = h.chunk;
    const text = c.part === 'shops' ? condenseShops(scrubSources(c.text)) : scrubSources(c.text);
    const unknown = unknownFields(c);
    const max = c.part === 'shops' ? MAX_SHOPS_CHARS : MAX_CHUNK_CHARS;
    return `[S${i + 1}] ${c.title}（${c.type}）\n資料日期：${dateOf(c) || '未標示'}\n證據狀態：${scrubSources(evidenceText(c))}\n${unknown.length ? `還沒查到（不可推論成免費、沒有、不用）：${unknown.join('、')}\n` : ''}內容：\n${text.length > max ? `${text.slice(0, max)}…（後略）` : text}`;
  });
  return (note ? `${note}\n\n` : '') + blocks.join('\n\n---\n\n');
}

export function buildMessages(systemPrompt, question, hits, note = '') {
  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `【參考資料】\n${buildContext(hits, note)}\n\n【使用者問題】\n${question.trim()}` },
  ];
}

// AI 常把出處寫成【S1】、［S1］或沒括號的 S1，統一成 [S1] 再檢查與顯示
export function normalizeCitations(text) {
  return String(text ?? '')
    .replace(/[​-‍⁠﻿]/g, '') // 看不見的字元（實測 AI 會寫出「[​S1]」）
    .replace(/[【［[（(]\s*S\s*(\d+)\s*[】］\]）)]/g, '[S$1]')
    .replace(/(^|[^\[A-Za-z0-9])S(\d{1,2})(?![\d\]A-Za-z])/g, '$1[S$2]');
}

// 專有名詞校正：AI 偶爾會抄錯一個字（實測把「鶴岡八幡宮」寫成「鶴岡八幹宮」）。
// 用收藏庫裡的正確名稱比對，同長度、只差一個字、而且至少 4 個字的才改，避免誤改一般用語。
// 名稱要取整個收藏庫的（行程片段本身不帶景點名稱，只看檢索結果會漏）。
export function knownNames(index) {
  return [...new Set(index.chunks.filter((c) => SPOT_TYPES.has(c.type) || c.type === 'station')
    .flatMap((c) => [c.title, ...(c.names || [])]))]
    .filter((n) => n && [...n].length >= 4 && !/\s/.test(n));
}

export function fixNames(answer, names) {
  let out = String(answer ?? '');
  for (const name of names) {
    if (out.includes(name)) continue;
    const chars = [...name];
    let fixed = '';
    const src = [...out];
    for (let i = 0; i < src.length; i++) {
      const win = src.slice(i, i + chars.length);
      const diff = win.length === chars.length ? win.reduce((d, c, j) => d + (c !== chars[j]), 0) : 99;
      // 只差一個字，而且頭尾都對（避免把相鄰的別的詞接起來）
      if (diff === 1 && win[0] === chars[0] && win[win.length - 1] === chars[chars.length - 1]) {
        fixed += name; i += chars.length - 1;
      } else fixed += src[i];
    }
    out = fixed;
  }
  return out;
}

// 回答後檢查：有沒有引用、引用的編號是不是真的在檢索結果裡、有沒有講到座標或距離
export function checkAnswer(answer, hits) {
  answer = normalizeCitations(answer);
  const problems = [];
  const nums = [...String(answer).matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]));
  const cited = [...new Set(nums.filter((n) => n >= 1 && n <= hits.length))];
  if (!nums.length) problems.push({ code: 'no_citation', text: 'AI 的回答沒有標出處，下面的來源卡是檢索到的資料，請自己對照。' });
  if (nums.some((n) => n < 1 || n > hits.length)) problems.push({ code: 'bad_citation', text: 'AI 引用了不存在的編號，這段回答不可信。' });
  if (/\d+(\.\d+)?\s*(公里|公尺|km|KM)|緯度|經度|北緯|東經|\blat\b|\blng\b/.test(answer)) problems.push({ code: 'distance', text: '回答提到距離或座標，但這部分不由機器人回答，請以 Google 地圖為準。' });
  // 資料沒查到費用，AI 卻說免費：「沒寫」不等於「沒有」
  const feeUnknown = hits.some((h) => unknownFields(h.chunk).some((f) => /費用|門票|票價|拜觀/.test(f)));
  if (feeUnknown && /免費|不用錢|不收費|沒收費|不需要門票|不用門票|免門票|無需購票|不須購票/.test(answer)) {
    problems.push({ code: 'free_claim', text: '回答說「免費」，但收藏庫其實還沒查到費用，這句不可信，請到官網確認。' });
  }
  problems.push(...unsupportedClaims(answer, hits));
  return { ok: problems.length === 0, cited, problems };
}

// ---------- 資料裡沒有的說法（2026-11-27）：實測 AI 會編店名、編評價、編「附近有不少」 ----------
const squash = (s) => String(s ?? '').replace(/[\s　・･·、，,。.「」『』（）()\-－–—~〜]/g, '').toLowerCase();
// 資料裡沒寫、AI 卻常自己加的評價與設施字眼；資料裡真的有寫才放行
const EMBELLISH = ['好吃', '美味', '味道好', '味道很好', '氣氛佳', '氣氛很好', '人氣', '必吃', '必去', '必訪', '最棒', '最推薦', '划算', '超值', '座位', '咖啡座', '不錯的選擇', '值得一試'];
// 沒有根據的「附近有很多」
const VAGUE = /附近(都)?有(不少|很多|好幾家|許多)|應該有|到處都是|隨處可見|不少.{0,6}(店|餐廳).{0,4}(可以|能)(選|找)/;

// 回答列點裡的店名（「・麵屋武藏 武骨外傳（拉麵）11:30…」→「麵屋武藏 武骨外傳」）
export function listedNames(answer) {
  return String(answer ?? '').split(/\r?\n/)
    .map((l) => l.match(/^\s*[・\-*•]\s*(.+)$/)?.[1])
    .filter(Boolean)
    .map((t) => t.replace(/\[S\d+\]/g, '').split(/[（(：:，,]/)[0].replace(/\s+\d{1,2}[:：].*$/, '').replace(/\*\*/g, '').trim())
    .filter((n) => squash(n).length >= 2);
}

export function unsupportedClaims(answer, hits) {
  const text = String(answer ?? '');
  const pool = squash(hits.map((h) => `${h.chunk.title}\n${h.chunk.text}`).join('\n'));
  const out = [];
  const miss = listedNames(text).filter((n) => !pool.includes(squash(n)));
  if (miss.length) out.push({ code: 'unknown_name', text: `回答列了收藏庫資料裡找不到的名字（${miss.join('、')}），可能是 AI 編的，請不要照單全收。` });
  const fluff = EMBELLISH.filter((w) => text.includes(w) && !pool.includes(squash(w)));
  if (fluff.length) out.push({ code: 'embellish', text: `回答用了資料裡沒寫的形容（${fluff.join('、')}），這部分是 AI 自己加的，不可信。` });
  const vague = text.match(VAGUE);
  if (vague && !pool.includes(squash(vague[0]))) out.push({ code: 'vague_claim', text: `回答說「${vague[0]}」，但資料裡沒有這樣的內容，這句沒有根據。` });
  return out;
}

// AI 漏標 [S1] 時，用內容比對補上：回答裡連續 4 個字出現在某筆資料裡的次數最多的那幾筆（至少 3 處）
export function guessCitations(answer, hits) {
  const a = squash(String(answer ?? '').replace(/\[S\d+\]/g, ''));
  const grams = new Set();
  for (let i = 0; i + 4 <= a.length; i++) grams.add(a.slice(i, i + 4));
  const scores = hits.map((h) => { const t = squash(`${h.chunk.title}\n${h.chunk.text}`); let s = 0; for (const g of grams) if (t.includes(g)) s++; return s; });
  const best = Math.max(0, ...scores);
  if (best < 3) return [];
  return scores.map((s, i) => (s >= Math.max(3, best * 0.6) ? i + 1 : 0)).filter(Boolean);
}

// 回答後的一站式處理：統一出處寫法、漏標就補、再檢查。補上的出處要在檢查列說清楚是程式比對的
export function finalizeAnswer(answer, hits) {
  let text = normalizeCitations(answer).trim();
  let auto = false;
  if (!/\[S\d+\]/.test(text) && hits.length) {
    const ids = guessCitations(text, hits);
    if (ids.length) { text = `${text} ${ids.map((n) => `[S${n}]`).join('')}`; auto = true; }
  }
  const check = checkAnswer(text, hits);
  if (auto) check.problems.push({ code: 'auto_citation', text: '出處編號是程式比對內容補上的（AI 漏標了），請對照下面的來源卡。' });
  check.ok = check.problems.length === 0;
  return { text, check };
}

// 提醒列：由程式依檢索到的資料決定，不靠 LLM 記得加
// 只看問題與回答（景點頁的內容幾乎都有營業時間，拿它來判斷會每次都跳提醒）
// 有引用時只看被引用的資料（檢索結果裡沒用到的行程片段，不該跳出「行程草案」提醒）
export function reminders(hits, answer = '', question = '', cited = []) {
  const out = [];
  const used = cited.length ? cited.map((n) => hits[n - 1]).filter(Boolean) : hits;
  const types = used.map((h) => h.chunk.type);
  // 關鍵字，或「11:00–22:00」「11:00 開」這種時間寫法
  if (/營業|開放|開門|公休|休館|休息|幾點|票|費用|價|日圓|円|\d{1,2}[:：]\d{2}\s*(開|[–~〜-]\s*\d)/.test(`${question}\n${answer}`)) {
    out.push('營業時間、公休日、票價可能變動，行前請再向官方確認。');
  }
  if (types.includes('route')) out.push('路段時間是 Google 地圖實測（不含班次），請以當天 Google 地圖為準。');
  if (types.includes('trip')) out.push('這是 AI 排的行程草案，出發日期還沒定；順序與停留時間只是建議。');
  return out;
}

// 來源卡資料：優先顯示 AI 有引用的，沒引用就顯示全部檢索到的
export function sourceCards(hits, cited = []) {
  const picked = cited.length ? cited.map((n) => ({ n, h: hits[n - 1] })) : hits.map((h, i) => ({ n: i + 1, h }));
  return picked.map(({ n, h }) => ({
    n,
    title: h.chunk.title,
    page: h.chunk.page,
    date: dateOf(h.chunk),
    evidence: evidenceText(h.chunk),
    // 地圖量測只在路段資料裡才是回答的依據；景點頁的地圖來源只是量座標用的，列出來反而讓人以為回答講了交通
    sources: dedupe([
      ...(h.chunk.sources || []).filter((s) => h.chunk.type === 'route' || !isMapUrl(s.url)).map(sourceItem),
      ...extraRefs(h.chunk),
    ]),
  }));
}

// 頁面另外記下的參考網址（source_refs）：查證時看過、但沒有建成來源頁的，例如 aumo 文章。
// AI 會看到這些內容，所以連結也要列出來，不然回答裡提到的事在出處找不到。
const SITE_NAME = {
  'aumo.jp': 'aumo 文章', 'www.senso-ji.jp': '淺草寺官網', 'www.meijijingu.or.jp': '明治神宮官網',
  'www.hachimangu.or.jp': '鶴岡八幡宮官網', 'www.shibuya-scramble-square.com': '澀谷 Scramble Square 官網',
  'kanagawa-kankou.or.jp': '神奈川縣觀光網站', 'iko-yo.net': 'いこーよ', 'co-trip.jp': 'ことりっぷ',
};
function extraRefs(c) {
  const known = new Set((c.sources || []).map((s) => s.url));
  return (c.source_refs || [])
    .filter((u) => /^https?:\/\//.test(u) && !isMapUrl(u) && !known.has(u))
    .map((u) => {
      const host = new URL(u).hostname;
      return { name: SITE_NAME[host] || host.replace(/^www\./, ''), url: u, reliability: null, byUser: false };
    });
}

// ---------- 交通文字：由程式從路段資料寫，AI 不碰時間 ----------
const STATION_ROUTE = (index) => {
  const stations = new Set(index.chunks.filter((c) => c.type === 'station').map((c) => c.id));
  return index.chunks.filter((c) => c.type === 'route' && stations.has(c.from_id));
};

// 路段備註大多是量測時的內部紀錄（座標點、解析位置、公尺數），只留大眾運輸「搭哪條線」這類對旅客有用的話
const MEMO_INTERNAL = /座標|解析|公尺|Google|gltjp|舊頁面|尚未|上限|食べログ|官網|網頁|起點|終點|未讀|發車|\d{1,2}:\d{2}/;
function travelerMemo(c) {
  if (c.mode !== '大眾運輸') return '';
  const m = (String(c.text || '').match(/^備註：(.+)$/m)?.[1] || '')
    .replace(/（整理）/g, '')
    .replace(/查詢出發時間[^；]*；?/, '')       // 量測用的查詢時間，不是給旅客的
    .replace(/同時段另有/g, '也可以搭')
    .replace(/（[^）]*\d{1,2}:\d{2}[^）]*）/g, '') // 量測當天的班次時間
    .replace(/；?轉乘次數待確認/g, '')
    .trim();
  return !m || MEMO_INTERNAL.test(m) ? '' : m;
}

// 一條路段 → 「鎌倉站 → 鶴岡八幡宮：步行 10 分」＋旅客看得懂的備註（例如搭哪條線）
export function routeLine(c) {
  const measured = /Google 地圖實測/.test(c.evidence_state || '');
  return {
    text: `${c.from_name} → ${c.to_name}：${c.mode} ${c.duration_min} 分${measured ? '' : '（網頁寫的時間，沒有實測）'}`,
    memo: travelerMemo(c),
    measured,
    date: c.checked || c.verified || '',
    // 畫面拆開顯示用（交通資訊卡）
    from: c.from_name, to: c.to_name, mode: c.mode, minutes: c.duration_min,
  };
}

// 回答用到的資料 → 交通說明。路段題直接列那條路段；景點題列「從最近車站怎麼去」（最短的步行路段優先）
export function transportLines(index, hits, cited = []) {
  const used = cited.length ? cited.map((n) => hits[n - 1]).filter(Boolean) : hits;
  const fromStation = STATION_ROUTE(index);
  const out = [];
  for (const { chunk: c } of used) {
    if (c.type === 'route') { out.push(routeLine(c)); continue; }
    if (!SPOT_TYPES.has(c.type)) continue;
    const best = fromStation.filter((r) => r.to_id === c.id)
      .sort((a, b) => (a.mode === '步行' ? 0 : 1) - (b.mode === '步行' ? 0 : 1) || a.duration_min - b.duration_min)[0];
    if (best) out.push(routeLine(best));
  }
  const seen = new Set();
  return out.filter((l) => !seen.has(l.text) && seen.add(l.text));
}

const isMapUrl = (u) => /^https?:\/\/(www\.)?google\.[a-z.]+\/maps|^https?:\/\/maps\.google\./.test(u || '');

// Google 地圖的來源只是「我們在地圖上量過」，連過去只會看到一張空地圖，所以改成文字、不給連結
function sourceItem(s) {
  const base = { reliability: s.reliability, byUser: s.provided_by === 'user' };
  if (isMapUrl(s.url)) return { ...base, name: `Google 地圖實測${s.retrieved ? `（${s.retrieved} 查詢）` : ''}`, url: null };
  return { ...base, name: s.name, url: /^https?:\/\//.test(s.url || '') ? s.url : null };
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((s) => { const k = `${s.name}|${s.url}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// 行程片段裡的 Markdown 時刻表 → { head, rows }，由網站直接畫表，不經過 LLM
export function tripTable(chunk) {
  const lines = String(chunk?.text || '').split(/\r?\n/).filter((l) => /^\s*\|/.test(l));
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((s) => s.trim());
  const rows = lines.filter((l) => !/^\s*\|\s*:?-{2,}/.test(l)).map(cells);
  if (rows.length < 2) return null;
  return { head: rows[0], rows: rows.slice(1) };
}

// 時刻表 → 畫面用的列：時段（到達–離開）、地點、下一站（去哪、怎麼去、幾分）、說明。
// 收藏庫的表格是「預估時間｜地點｜停留｜到下一站｜說明」，「到下一站」沒寫目的地，所以從下一列補上。
export function tripRows(t) {
  if (!t) return [];
  const toMin = (s) => { const m = String(s).match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const fmt = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  const clean = (s) => String(s ?? '').replace(/\*\*/g, '').replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1').trim();
  const rows = t.rows.map((r) => {
    const start = toMin(r[0]);
    const stay = Number(String(r[2]).match(/(\d+)/)?.[1] || 0);
    const place = clean(r[1]);
    return {
      start: r[0], end: start != null && stay ? fmt(start + stay) : null, stay,
      place, name: place.replace(/^(自由時間|咖啡休息)：/, ''),
      kind: /^自由時間/.test(place) ? 'free' : /^咖啡休息/.test(place) ? 'cafe' : null,
      leg: clean(r[3]) === '—' ? '' : clean(r[3]), note: clean(r[4]),
    };
  });
  return rows.map((r, i) => ({
    ...r,
    time: r.end ? `${r.start}–${r.end}` : r.start,
    next: rows[i + 1] && r.leg ? { to: rows[i + 1].name, how: r.leg, short: shortLeg(r.leg) } : null,
  }));
}

// 表格用的短說法：「大眾運輸 反方向 67 分（參考，這個方向沒量）」→「搭車 67 分（參考）」；完整說法放在旁邊的說明
function shortLeg(s) {
  const ref = /反方向/.test(s);
  const t = s.replace(/（[^）]*）/g, '').replace('反方向 ', '').replace('大眾運輸', '搭車').replace('（路段頁沒有）', '').trim();
  return ref ? `${t}（參考）` : t;
}

// 聊天頁的建議問題：先用頁面給的（內建資料的示範題），但只留這份資料答得出來的；不夠就從資料裡補
// （換一份資料庫時，示範題不會指向不存在的景點）。「首爾有什麼好玩的？」這種示範拒答的題目保留
export function exampleQuestions(index, preferred = [], max = 5) {
  const out = preferred.filter((q) => /首爾/.test(q) || prepare(index, q).kind === 'ask');
  const add = (q) => { if (q && out.length < max && !out.includes(q) && prepare(index, q).kind === 'ask') out.push(q); };
  const spots = index.chunks.filter((c) => c.type === 'spot' && c.status === '已收藏');
  for (const s of spots.slice(0, 2)) add(`${s.title}幾點開？`);
  const route = index.chunks.find((c) => c.type === 'route' && c.mode === '步行' && /站$/.test(c.from_name || ''));
  if (route) add(`${route.from_name}走到${route.to_name}要多久？`);
  if (index.chunks.some((c) => c.type === 'trip' && c.id.endsWith('#day2'))) add('第二天的行程是什麼？');
  return out.slice(0, max);
}

// 追問建議：按鈕本身就是完整問題，所以不需要改寫追問
export function suggestions(hits, index = null) {
  const c = hits[0]?.chunk;
  if (!c) return [];
  if (c.type === 'trip') {
    const m = c.id.match(/#day(\d)$/);
    const n = m ? Number(m[1]) : 0;
    // 下一天存在才建議
    const next = index ? tripChunk(index, tripIdOf(c), `#day${n + 1}`) : n < 5;
    return next ? [`第${DAY_WORD[n]}天的行程是什麼？`] : [];
  }
  if (SPOT_TYPES.has(c.type)) return [`${c.title}幾點開？`];
  return [];
}
