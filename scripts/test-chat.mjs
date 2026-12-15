// 聊天機器人流程測試（npm run chat:test）：不呼叫 LLM，只測程式負責的部分——
// 要不要回答、用哪些資料、回答後檢查、提醒列、來源卡。
import { readFileSync, existsSync } from 'node:fs';
import { buildIndex } from '../assets/js/rag.js';
import { PREFS, areasFromIndex, prefCode, coverageText } from '../assets/js/areas.js';
import { dbChunkFor, prefStats, unverifiedRefusal, toCsv, csvRow, pickToPlan, groupNearby, collectedNames } from '../assets/js/collect.js';
import { validateAiDraft, validatePlan, isTip, normalizeRegion, displayRegion, storeDetailWarning } from '../assets/js/schema.js';
import { listTrips as listTripsForTest } from '../assets/js/chat.js';
import { wrapText } from '../assets/js/cardimage.js';
import { validPostcards, regionsOf, inRegion, cleanText, TEXT_MAX } from '../assets/js/postcards.js';
import { stampDays, cleanRec, progress, shortDate, onlyWithImages } from '../assets/js/diary.js';
import { prepare, buildMessages, checkAnswer, reminders, sourceCards, suggestions, NO_DATA, normalizeCitations, tripTable, TRIP_NOTE, fixNames, knownNames, transportLines, routeLine, scrubSources, unknownFields, tripDays, prepareForDay, tripRows, unsupportedClaims, listedNames, guessCitations, finalizeAnswer } from '../assets/js/chat.js';

const data = JSON.parse(readFileSync(new URL('../data/rag/chunks.json', import.meta.url), 'utf8'));
const TRIP_ID = 'trip-jp-5d4n-tokyo-kamakura-202611';
// 測試只看 5 天 4 夜這一趟：收藏庫之後多排別的行程（例如 4 天 3 夜草案）不會讓測試壞掉
data.chunks = data.chunks.filter((c) => c.type !== 'trip' || c.trip === TRIP_ID);
const index = buildIndex(data.chunks);
let fail = 0; let n = 0;
const ok = (cond, label) => { n++; if (cond) console.log(`✓ ${label}`); else { fail++; console.log(`✗ ${label}`); } };

// 1. 拒答：沒資料不呼叫 LLM
for (const q of ['首爾有什麼好玩的？', '幫我寫一段 Python 程式', '']) {
  const p = prepare(index, q);
  ok(p.kind === 'refuse', `「${q}」→ 不呼叫 AI（${p.reason}）`);
}
ok(prepare(index, '首爾有什麼好玩的？').message.startsWith(NO_DATA), '沒資料時回「收藏庫沒有」訊息');
index.coverage = coverageText(index);
ok(/東京（.*）、神奈川（.*）/.test(prepare(index, '首爾有什麼好玩的？').message), `拒答訊息的收錄範圍由資料算出：「${prepare(index, '首爾有什麼好玩的？').message.slice(0, 50)}…」`);
ok(prepare(index, 'あ'.repeat(301)).reason === 'too_long', '超過 300 字不處理');

// 2. 景點題
const spot = prepare(index, '淺草寺幾點開？');
ok(spot.kind === 'ask' && spot.hits[0].chunk.title === '淺草寺', '淺草寺幾點開 → 第一筆是淺草寺頁');

// 3. 交通題：走路段頁
const route = prepare(index, '鎌倉站走到鶴岡八幡宮要多久？');
ok(route.kind === 'ask' && route.mode === 'route' && route.hits[0].chunk.type === 'route', '鎌倉站到鶴岡八幡宮 → 路段頁');
ok(route.hits[0].chunk.duration_min === 10, '路段時間是實測的 10 分');
const noRoute = prepare(index, '鎌倉站到東京晴空塔要多久');
ok(noRoute.kind === 'refuse' && noRoute.reason === 'no_route', '沒有路段頁 → 回「時間待查」，不呼叫 AI');

// 4. 行程題：直接取那一天
const day2 = prepare(index, '第二天的行程是什麼？');
ok(day2.kind === 'ask' && day2.hits.length === 1 && day2.hits[0].chunk.id.endsWith('#day2'), '第二天 → 只給 Day 2 片段');
ok(prepare(index, 'Day 3 去哪').hits[0].chunk.id.endsWith('#day3'), 'Day 3 → Day 3 片段');
ok(suggestions(day2.hits, index)[0] === '第三天的行程是什麼？', 'Day 2 的追問建議是第三天');
ok(suggestions(prepare(index, '第五天的行程是什麼？').hits, index).length === 0, '最後一天（Day 5）不建議問第六天');

// 5. 送給 LLM 的內容：編號、日期、證據狀態由程式寫好
const msgs = buildMessages('SYS', '淺草寺幾點開？', spot.hits);
ok(msgs[0].content === 'SYS' && /\[S1\] 淺草寺/.test(msgs[1].content), '參考資料有 [S1] 編號');
ok(/資料日期：\d{4}-\d{2}-\d{2}/.test(msgs[1].content) && /證據狀態：/.test(msgs[1].content), '參考資料附資料日期與證據狀態');

// 6. 回答後檢查
ok(checkAnswer('早上 6 點開 [S1]。', spot.hits).ok, '有引用 → 通過');
ok(checkAnswer('早上 6 點開。', spot.hits).problems.some((p) => p.code === 'no_citation'), '沒引用 → 標警告');
ok(checkAnswer('看 [S9]', spot.hits).problems.some((p) => p.code === 'bad_citation'), '引用不存在的編號 → 標警告');
ok(checkAnswer('距離約 1.2 公里 [S1]', spot.hits).problems.some((p) => p.code === 'distance'), '提到距離 → 標警告');
ok(checkAnswer('[S1][S2] 與 [S1]', spot.hits).cited.join() === '1,2', '引用編號去重');

// 7. 提醒列由程式決定
ok(reminders(spot.hits, '6 點開 [S1]', '淺草寺幾點開？').some((r) => r.includes('官方確認')), '問營業時間 → 加「行前請再向官方確認」');
ok(!reminders(spot.hits, '是淺草的寺廟 [S1]', '淺草寺是什麼').some((r) => r.includes('官方確認')), '沒問時間或票價 → 不加');
ok(reminders(route.hits, '').some((r) => r.includes('Google 地圖')), '路段題 → 提醒以當天 Google 地圖為準');
ok(reminders(day2.hits, '').some((r) => r.includes('出發日期還沒定')), '行程題 → 提醒是草案、日期未定');

// 8. 來源卡
const cards = sourceCards(spot.hits, [1]);
ok(cards.length === 1 && cards[0].date && cards[0].evidence && cards[0].sources.length, '來源卡有日期、證據狀態、來源');
ok(sourceCards(spot.hits, []).length === spot.hits.length, '沒引用時列出全部檢索結果');
ok(cards[0].sources.every((s) => s.url === null || /^https?:\/\//.test(s.url)), '來源連結只放 http(s)');

// 9. 實測時發現的問題（2026-11-23 用 Groq 跑 5 題示範）
ok(normalizeCitations('6 點開【S1】，也見［S2］與 (S3)') === '6 點開[S1]，也見[S2]與 [S3]', '【S1】［S2］(S3) → [S1][S2][S3]');
ok(normalizeCitations('約 10 分 S1。') === '約 10 分 [S1]。', '沒括號的 S1 → [S1]');
ok(normalizeCitations('已經是 [S1]') === '已經是 [S1]', '[S1] 不重複加括號');
ok(normalizeCitations('到 18:00 [​S1]。') === '到 18:00 [S1]。', '夾了看不見字元的 [​S1] 也認得');
ok(!/來源：/.test(buildMessages('SYS', 'q', spot.hits)[1].content), '交給 AI 的資料不含來源名稱那一行');
const mCtx = buildMessages('SYS', 'q', prepare(index, '蕨餅Motoko淺草店幾點開？').hits)[1].content;
ok(!/食べログ|aumo|tabelog|官網|https?:\/\/|src-/.test(mCtx), '交給 AI 的內文不含網站名稱、網址、來源 id');
ok(/有矛盾/.test(mCtx) && /11:00/.test(mCtx), '證據狀態與營業時間還在');
ok(scrubSources('費用：官網沒寫境內參拜費') === '費用：官方資料沒寫境內參拜費', '「官網沒寫」換掉後意思不變');
const hachi = prepare(index, '鶴岡八幡宮要門票嗎？');
ok(hachi.hits[0].chunk.title === '鶴岡八幡宮' && unknownFields(hachi.hits[0].chunk).includes('費用'), '鶴岡八幡宮的費用標為「還沒查到」');
ok(/還沒查到（不可推論成免費、沒有、不用）：費用/.test(buildMessages('S', 'q', hachi.hits)[1].content), '交給 AI 時明白寫出「費用還沒查到」');
ok(checkAnswer('參拜區是免費的 [S1]', hachi.hits).problems.some((p) => p.code === 'free_claim'), '資料沒查到費用卻說免費 → 標警告（實測抓到的錯）');
ok(checkAnswer('要不要收費我這邊還沒查到 [S1]', hachi.hits).ok, '說「還沒查到」→ 通過');
ok(checkAnswer('開門時間 6:00【S1】', spot.hits).ok, '全形括號的出處也算有標');
ok(!reminders(spot.hits, '6 點開 [S1]', '淺草寺幾點開？', [1]).some((r) => r.includes('草案')), '只引用淺草寺頁 → 不跳「行程草案」提醒');
ok(reminders(day2.hits, '鎌倉食堂 11:00 開', '第二天的行程是什麼？', [1]).some((r) => r.includes('官方確認')), '行程回答提到營業時間 → 也加官方確認提醒');
const table = tripTable(day2.hits[0].chunk);
ok(table && table.head[0] === '預估時間' && table.rows.length >= 8, `第二天時刻表由程式解析（${table?.rows.length} 列）`);
ok(table.rows.some((r) => r[1] === '新江之島水族館'), '時刻表地點照原文（新江之島水族館）');
ok(day2.note === TRIP_NOTE, '行程題告訴 LLM 只寫摘要、不重抄時刻表');
ok(!day2.notice, '給 LLM 的說明不會顯示在提醒列');

const names = knownNames(index);
ok(fixNames('步行到鶴岡八幹宮約 10 分 [S1]', names) === '步行到鶴岡八幡宮約 10 分 [S1]', '鶴岡八幹宮 → 鶴岡八幡宮（只差一字的專有名詞校正）');
ok(fixNames('再到鶴岡八幹宮參觀 [S1]', names) === '再到鶴岡八幡宮參觀 [S1]', '行程回答也校正（名稱取整個收藏庫）');
ok(fixNames('鶴岡八幡宮很大', names) === '鶴岡八幡宮很大', '正確的名稱不動');
ok(fixNames('今天天氣很好，小町通り多店週二到四休，晚餐 15:00–21:00 [S1]', names) === '今天天氣很好，小町通り多店週二到四休，晚餐 15:00–21:00 [S1]', '一般句子不動');

// 10. Google 地圖來源不給連結，改文字
const routeCard = sourceCards(route.hits, [1])[0];
ok(routeCard.sources.length && routeCard.sources.every((s) => s.url === null && /^Google 地圖實測/.test(s.name)), `路段出處只寫文字：「${routeCard.sources[0]?.name}」`);
const spotSrc = sourceCards(spot.hits, [1])[0].sources;
ok(spotSrc.some((s) => s.url && s.url.includes('senso-ji.jp')), '官網來源仍保留連結');
ok(!spotSrc.some((s) => /Google 地圖/.test(s.name)), '景點題的出處不列地圖量測（回答沒講交通）');
const allSrc = index.chunks.flatMap((c) => sourceCards([{ chunk: c }], [1])[0].sources);
ok(allSrc.every((s) => !s.url || !/google\.[a-z.]+\/maps|maps\.google\./.test(s.url)), `整個收藏庫的出處都沒有地圖連結（${allSrc.length} 筆）`);

const motoko = prepare(index, '蕨餅Motoko淺草店幾點開？');
const mSrc = sourceCards(motoko.hits, [1])[0].sources;
ok(mSrc.some((s) => s.url?.includes('aumo.jp')) && mSrc.some((s) => s.url?.includes('tabelog')), `頁面另記的參考網址也列出來（${mSrc.map((s) => s.name).join('、')}）`);
ok(new Set(mSrc.map((s) => s.url)).size === mSrc.length, '出處連結不重複');

// 11. 交通用文字說出來（程式從路段資料寫）
const tr = transportLines(index, route.hits, [1]);
ok(tr.length === 1 && tr[0].text === '鎌倉站 → 鶴岡八幡宮：步行 10 分', `路段題：「${tr[0]?.text}」`);
const st = transportLines(index, spot.hits, [1]);
ok(st.length === 1 && /淺草站 → 淺草寺：步行 \d+ 分/.test(st[0].text), `景點題附「從車站怎麼去」：「${st[0]?.text}」`);
const transit = transportLines(index, prepare(index, '七里ヶ浜站到新宿站要多久').hits, []);
ok(transit[0]?.text.includes('大眾運輸 90 分') && transit[0].memo.startsWith('也可以搭江之島電鐵線'), `大眾運輸附備註（搭哪條線）：「${transit[0]?.memo}」`);
const routes = index.chunks.filter((c) => c.type === 'route');
const memos = routes.map((c) => routeLine(c).memo).filter(Boolean);
ok(memos.every((m) => !/座標|解析|公尺|查詢出發時間|\d{1,2}:\d{2}/.test(m)), `備註只留旅客看得懂的（${memos.length} 筆：${memos.join('／')}）`);
ok(routes.filter((c) => !/Google 地圖實測/.test(c.evidence_state || '')).every((c) => routeLine(c).text.includes('沒有實測')), '不是實測的路段會標「沒有實測」');
ok(transportLines(index, day2.hits, [1]).length === 0, '行程片段不另外列交通（時刻表已經有）');

// 12. 行程頁
const days = tripDays(index);
ok(days.map((d) => d.n).join() === '0,1,2,3,4,5', '行程頁有總覽與 Day 1–5 六個頁籤');
ok(days[0].blocks.some((b) => b.type === 'h' && b.text === '注意事項') && !days[0].blocks.some((b) => /^行程性質|^【/.test(b.text)), '總覽有「注意事項」段落，沒有檔頭雜訊');
ok(days[1].heading.startsWith('鎌倉半日') && days[1].table.rows.length >= 5, `Day 1 標題「${days[1].heading.slice(0, 8)}…」與時刻表`);
ok(days[2].heading.startsWith('江之島一日') && days[2].table.rows.length >= 8, `Day 2 標題「${days[2].heading.slice(0, 8)}…」與時刻表`);
ok(days[3].table.rows.some((r) => r[1] === '咖啡休息') && days[3].table.rows.some((r) => r[1] === '自由時間'), '重排後的行程有咖啡休息與自由時間（2026-11-23 新規則）');
ok(days[2].blocks.some((b) => b.text.startsWith('雨天備案')), 'Day 2 有雨天備案');
const here = prepareForDay(index, '這天下雨怎麼辦？', 3);
ok(here.kind === 'ask' && here.mode === 'day' && here.hits[0].chunk.id.endsWith('#day3') && /Day 3/.test(here.note), '在 Day 3 問「這天下雨怎麼辦」→ 帶 Day 3 的行程');
const spotOnDay = prepareForDay(index, '鶴岡八幡宮要門票嗎？', 1);
ok(spotOnDay.hits[0].chunk.id.endsWith('#day1') && spotOnDay.hits.some((h) => h.chunk.title === '鶴岡八幡宮'), '在 Day 1 問景點 → 當天行程＋該景點的資料');
ok(prepareForDay(index, '第四天去哪？', 2).hits[0].chunk.id.endsWith('#day4'), '在 Day 2 問「第四天」→ 照問的那天');
ok(prepareForDay(index, '鎌倉站走到鶴岡八幡宮要多久？', 2).mode === 'route', '在行程頁問交通 → 照一般路段流程');
ok(prepareForDay(index, '', 2).kind === 'refuse', '空白問題不處理');
ok(prepareForDay(index, '哪幾天最累？', 0).hits[0].chunk.id.endsWith('#overview'), '總覽頁問 → 帶前言與注意事項');

// 13. 時刻表精簡版：時段、下一站寫出目的地，說明另外放
const d2 = tripRows(days[2].table);
const aq = d2.find((r) => r.name === '新江之島水族館');
ok(aq && /^\d\d:\d\d–\d\d:\d\d$/.test(aq.time), `停留點顯示時段：「${aq?.time}」`);
ok(d2[0].time === '09:00', 'Day 2 從鎌倉站 09:00 出發（車站只顯示時間點）');
ok(aq.next && aq.next.to === '江之島弁財天仲見世通' && aq.next.short === '步行 17 分', `下一站寫出目的地：「→ ${aq.next?.to}｜${aq.next?.short}」`);
const back = d2.find((r) => r.next?.how.includes('反方向'));
ok(back && back.next.short === '搭車 33 分（參考）', `反方向的路段在表格縮短成「${back?.next.short}」，完整說法留在說明`);
ok(d2.some((r) => r.kind === 'free' && r.name === '江之島弁財天仲見世通'), '自由時間的停留點認得出來');
ok(!d2[d2.length - 1].next, '最後一站沒有下一站');

// 14. 首頁地圖（areas.js）
const { areas, byCode, unknown } = areasFromIndex(index);
ok(PREFS.length === 47 && PREFS.map((p) => p.code).join() === Array.from({ length: 47 }, (_, i) => i + 1).join(), '地圖有 47 個都道府縣，代碼 1–47 各一個');
ok(PREFS.every((p) => /^M[\d.,LMZ-]+$/.test(p.d) && p.d.length > 200), '每個縣市都有邊界路徑');
ok(new Set(PREFS.map((p) => p.region)).size === 8, '分成 8 大地區');
ok(unknown.length === 0, `收藏庫的縣市名稱都認得出代碼${unknown.length ? `（認不出：${unknown.map((a) => a.pref).join('、')}）` : ''}`);
// 收藏庫加了縣市就會多（2026-11-24 起有北海道），這裡只確認東京、神奈川一定在、而且每個代碼都對得上縣市
ok(byCode.has(13) && byCode.has(14) && [...byCode.keys()].every((c) => PREFS[c - 1]), `有資料的縣市由收藏庫決定：${[...byCode.keys()].map((c) => PREFS[c - 1].full).join('、')}`);
ok(prefCode('東京') === 13 && prefCode('神奈川県') === 14 && prefCode('大阪府') === 27 && prefCode('沖縄') === 47, '縣市名稱（簡稱、全名、日文）都轉得到同一個代碼');
ok(byCode.get(13)?.some((a) => a.area === '淺草' && a.days.includes(4)), '東京都有淺草，連到 Day 4');
ok(areas.find((a) => a.area === '秋葉原')?.days.includes(5), '秋葉原連到 Day 5（那天沒有景點頁，看主題）');
ok(areas.every((a) => a.intro && !/\d\s*(公尺|公里)/.test(a.intro)), '每個區域都有簡介，簡介不顯示距離');
for (const a of areas) ok(prepare(index, `${a.area}有什麼好玩的？`).kind === 'ask', `區域卡片的問題「${a.area}有什麼好玩的？」找得到資料`);

// 收藏的景點：已查證／待查證、首頁縣市統計、聊天拒答、CSV 匯出（assets/js/collect.js）
const kinkaku = JSON.parse(readFileSync(new URL('../data/plans/kyoto-kinkakuji.json', import.meta.url), 'utf8'));
const skytree = { ...kinkaku, id: 'tokyo-skytree', title: '東京晴空塔', center: { name: '東京スカイツリー', query: '東京スカイツリー, 墨田区' } };
const collected = [{ plan: kinkaku, own: false, pref: 26 }, { plan: skytree, own: true, pref: 13 }];
ok(!dbChunkFor(index, kinkaku) && dbChunkFor(index, skytree)?.title === '東京晴空塔', '收藏的金閣寺資料庫沒有（待查證）、晴空塔用日文名稱對到資料庫（已查證）');
const ps = prefStats(index, collected);
ok(ps.get(26)?.pending.length === 1 && !ps.get(26).verified.length, '京都府：1 個待查證、0 個已查證');
ok(ps.get(13).verified.length > 5 && !ps.get(13).pending.length, `東京都：${ps.get(13).verified.length} 個已查證，晴空塔不重複算成待查證`);
ok(!prefStats(index, collected, { mine: false }).get(26), '「只看已查證」勾選時（mine:false），京都府不算');
const ur = unverifiedRefusal(index, '金閣寺幾點開？', collected);
ok(ur?.kind === 'refuse' && ur.reason === 'unverified' && /還沒查證/.test(ur.message), `問到待查證的景點 → 程式說明、不呼叫 AI：「${ur?.message.slice(0, 24)}…」`);
ok(unverifiedRefusal(index, '東京晴空塔幾點開？', collected) === null, '問到已查證的景點 → 照常檢索');
ok(unverifiedRefusal(index, '金閣寺幾點開？', []) === null && prepare(index, '金閣寺幾點開？').reason === 'no_data', '沒收藏的景點 → 一般的「收藏庫沒有」');
const csv = toCsv(collected.map((it) => csvRow(index, it, it.pref === 26 ? { lat: 35.0394, lng: 135.7292, pref: 26 } : null)));
const csvLines = csv.split('\r\n');
ok(csv.startsWith('\uFEFFid,名稱') && csvLines.length === 4, 'CSV 有 BOM（Excel 不亂碼）、標題列＋2 筆');
ok(/^kyoto-kinkakuji,金閣寺,"金閣寺, 京都市",日本・京都,京都府,35\.039400,135\.729200,待查證,地點,/.test(csvLines[1]), `CSV 欄位：${csvLines[1].slice(0, 60)}…`);
ok(/,已查證,/.test(csvLines[2]) && /,,,已查證/.test(csvLines[2]), '沒查到座標的留空、已查證的標已查證');

const pick = { id: 'kyoto-kinkakuji::龍安寺', name: '龍安寺', query: '龍安寺, 京都市', from: 'kyoto-kinkakuji', from_title: '金閣寺', region: '日本・京都', reason: '以枯山水石庭聞名。', tags: ['culture'], added: '2026-11-24' };
const withPick = [...collected, { plan: pickToPlan(pick), own: true, pick, pref: 26 }];
ok(prefStats(index, withPick).get(26).pending.length === 2, '附近推薦單獨收藏的龍安寺也算進京都府的待查證');
ok(unverifiedRefusal(index, '龍安寺幾點開？', withPick)?.reason === 'unverified', '問到附近推薦收藏的景點 → 一樣說還沒查證');
const pickCsv = toCsv([csvRow(index, withPick[2], null)]).split('\r\n')[1];
ok(/^kyoto-kinkakuji::龍安寺,龍安寺,"龍安寺, 京都市",.*,待補充,.*「金閣寺」的靈感清單/.test(pickCsv), `附近推薦的收藏在 CSV 標「待補充」並記下收藏方式：${pickCsv.slice(-40)}`);

const catPick = { ...pick, category: '景點', basis: '互補體驗' };
ok(csvRow(index, { plan: pickToPlan(catPick), pick: catPick }, null).收藏方式.startsWith('「金閣寺」的靈感清單・景點（互補體驗）：'), 'CSV 記下從哪個景點的靈感清單、類別與推薦依據');
// 靈感清單的 AI 規則：分類別、寫推薦依據、活動不寫日期（schema.js）
const draft = JSON.parse(readFileSync(new URL('../data/samples/spot-draft.json', import.meta.url), 'utf8'));
ok(validateAiDraft(draft).length === 0 && groupNearby(draft.nearby).map(([c]) => c).join() === '景點,美食,咖啡廳甜點,活動', '範例的靈感清單分四類：景點、美食、咖啡廳甜點、活動');
ok(draft.nearby.filter((n) => n.category === '景點').every((n) => !isTip(n)) && draft.nearby.filter((n) => n.category !== '景點').every(isTip), '美食、咖啡廳甜點、活動是「類型建議」（isTip），景點才能收藏');
const praised = { ...draft, nearby: draft.nearby.map((n, i) => (i === 0 ? { ...n, reason: '這間是當地必吃的名店，一定要來嘗嘗看。' } : n)) };
ok(validateAiDraft(praised).some((e) => /必吃/.test(e)), 'AI 推薦理由寫「必吃」這類沒有根據的評價 → 不合格');
const cafeSelf = { ...draft, title: '北菓楼 カフェ', center: { name: '北菓楼 カフェ', query: '北菓楼 カフェ, 小樽市' } };
ok(validateAiDraft(cafeSelf).some((e) => /咖啡廳甜點/.test(e)), '景點本身是咖啡廳，還推薦「咖啡廳甜點」→ 不合格');
const cafeOk = { ...cafeSelf, nearby: cafeSelf.nearby.filter((n) => n.category !== '咖啡廳甜點'), summary: '這是小樽運河附近的一家咖啡店，從小樽站出發沿著運河走過去就到，適合在散步的中途進去歇腳，再繼續逛運河周邊的老街。', route: ['從小樽站出發', '沿著運河走到店', '休息後繼續逛運河'], tips: [] };
ok(validateAiDraft(cafeOk).length === 0, '景點本身是咖啡廳，改推景點、美食、活動 → 合格');
const kindCafe = { ...draft, title: '某某店', center: { name: '某某店', query: '某某店, 小樽市' } };
ok(validateAiDraft(kindCafe, { selfCategory: '咖啡廳甜點' }).some((e) => /咖啡廳甜點/.test(e)), '表單選「咖啡廳甜點」，標題沒關鍵字也擋得到');
ok(validateAiDraft(kindCafe, { selfCategory: '景點' }).length === 0, '表單選「景點」→ 不影響原本的檢查');
ok(isTip({ category: '購物' }) && !isTip({ category: '娛樂' }) && !isTip({ category: '景點' }), '購物是類型建議、娛樂可以寫具體名稱（和景點一樣能收藏）');
const extra = [
  { name: '伴手禮專賣店', query: '伴手禮 鎌倉', category: '購物', basis: '主題相近', reason: '想帶禮物回家可以來這類店找找。', tags: ['shopping'] },
  { name: '水族館', query: '水族館 藤沢', category: '娛樂', basis: '互補體驗', reason: '想換個室內行程的時候可以去。', tags: ['nature'] },
];
const withExtra = { ...draft, nearby: [...draft.nearby.slice(0, 6), ...extra] };
ok(validateAiDraft(withExtra).length === 0, '附近推薦可以有「購物」「娛樂」類別');
ok(validateAiDraft(withExtra, { selfCategory: '購物' }).some((e) => /購物/.test(e)), '類型選「購物」，還推薦「購物」→ 不合格');
ok(normalizeRegion('日本,小樽') === '日本・小樽' && normalizeRegion(' 日本，小樽 ') === '日本・小樽' && normalizeRegion('日本・小樽') === '日本・小樽', '地區可以用「,」「，」「・」分開，存起來統一成「・」');
ok(displayRegion('日本・小樽') === '日本,小樽', '表單顯示地區時用「,」');
const storeBad = { ...draft, title: '某某咖啡', center: { name: '某某咖啡', query: '某某咖啡, 小樽市' }, summary: '小樽運河旁的咖啡店，招牌是抹茶大福，店內裝潢很復古，適合散步後休息，也能慢慢坐一下。' };
ok(storeDetailWarning(storeBad, { selfCategory: '咖啡廳甜點' }).join() === '招牌,裝潢,復古' && validateAiDraft(storeBad, { selfCategory: '咖啡廳甜點' }).every((e) => !/店內細節/.test(e)), '店家的介紹寫招牌、裝潢、復古 → 只標警告，不退回');
const storeOk = { ...storeBad, nearby: storeBad.nearby.filter((n) => n.category !== '咖啡廳甜點'), summary: '這是小樽運河附近的一家咖啡店，從小樽站出發沿著運河走過去就到，適合在散步的中途進去歇腳，再繼續逛運河周邊的老街。', route: ['從小樽站出發', '沿著運河走到店', '休息後繼續逛運河'], tips: [] };
ok(storeDetailWarning(storeOk, { selfCategory: '咖啡廳甜點' }).length === 0, '店家的介紹只寫類型、位置、怎麼走 → 沒有警告');
ok(storeDetailWarning({ ...draft, summary: draft.summary + '招牌的景色很棒。' }, { selfCategory: '景點' }).length === 0, '類型是景點 → 不套用店家規則');
const noCat = { ...draft, nearby: draft.nearby.map(({ category, ...n }) => n) };
ok(validateAiDraft(noCat).some((e) => /category/.test(e)), 'AI 推薦沒寫類別 → 不合格');
const twoBasis = { ...draft, nearby: draft.nearby.map((n) => (n.category === '景點' ? { ...n, basis: '地理相近' } : n)) };
ok(validateAiDraft(twoBasis).some((e) => /最多 2 個/.test(e)), '同一類同一種推薦依據用了 3 次 → 不合格');
const dated = { ...draft, nearby: draft.nearby.map((n) => (n.category === '活動' ? { ...n, reason: '每年 9 月在參道舉辦，場面很有氣勢。' } : n)) };
ok(validateAiDraft(dated).some((e) => /不要寫日期/.test(e)), '活動寫了日期 → 不合格');
ok(validatePlan(kinkaku).length === 0, '舊的景點介紹沒有類別也照樣合格');
ok(!prefStats(index, [{ plan: pickToPlan(pick), pick, pref: 0 }]).get(26), '地圖查不到位置（pref 0）的收藏不算進任何縣市');

// 查證後的對應：CSV 讀回來、先用 site_ids 對、再用名稱對（scripts/check-collect.mjs，和網站同一套 dbChunkFor）
const { parseCsv, checkRows } = await import('./check-collect.mjs');
const csvBack = parseCsv(toCsv(withPick.map((it) => csvRow(index, it, null))));
ok(csvBack.length === 3 && csvBack[0]['查詢用名稱'] === '金閣寺, 京都市' && csvBack[2].id === 'kyoto-kinkakuji::龍安寺', 'CSV 讀得回來（含逗號的欄位、BOM）');
const fakePage = { id: 'jp-kyoto-rokuonji', type: 'spot', title: '鹿苑寺', region: '京都-北山', names: ['鹿苑寺', 'Rokuon-ji'], site_ids: ['kyoto-kinkakuji'], text: 'x' };
const idx2 = { chunks: [...index.chunks, fakePage] };
const res = checkRows(idx2, csvBack);
ok(res[0].chunk?.id === 'jp-kyoto-rokuonji' && res[0].how === 'id', '收藏庫寫「鹿苑寺」、名稱對不上，但 site_ids 有 kyoto-kinkakuji → 用 id 對上，變已查證');
ok(res[1].chunk?.title === '東京晴空塔' && res[1].how === '名稱', '晴空塔用名稱對上（沒有 site_ids 也行）');
ok(res[2].chunk === null, '還沒查證的龍安寺 → 對不上，檢查程式會列出來');
ok(dbChunkFor(idx2, kinkaku)?.title === '鹿苑寺', '網站用同一套規則：金閣寺顯示已查證（對到鹿苑寺）');

// 已收藏的景點不要再推薦：交給 AI 的排除清單、畫面標「已在景點收藏」（collectedNames）
const mineNames = collectedNames(withPick);
ok(mineNames.names.includes('金閣寺') && mineNames.names.includes('龍安寺'), `排除清單有景點介紹和靈感清單收藏：${mineNames.names.join('、')}`);
ok(mineNames.has({ name: '龍安寺', query: '龍安寺, 京都市' }) && mineNames.has({ name: '鹿苑寺', query: '金閣寺, 京都市' }), '名稱或查詢名稱對得上 → 標已在景點收藏');
ok(!mineNames.has({ name: '仁和寺', query: '仁和寺, 京都市' }), '沒收藏的 → 照常可以收藏');

// 資料裡沒有的說法：編的店名、編的評價、「附近有不少」（2026-11-27）
const shibuya = prepare(index, '澀谷有什麼午餐、咖啡廳推薦？');
const shops = shibuya.hits.filter((h) => h.chunk.id === 'jp-tokyo-shibuya#shops');
ok(shops.length === 1, '問澀谷午餐、咖啡 → 檢索到澀谷店家候選清單（區域名稱優先）');
const good = ['午餐可以考慮：', '・麵屋武藏 武骨外傳（拉麵）11:30–22:30', '・名曲喫茶 LION（古典音樂喫茶）13:00–20:00 [S1]'].join('\n');
ok(listedNames(good).join('|') === '麵屋武藏 武骨外傳|名曲喫茶 LION', `列點店名抓得出來：${listedNames(good).join('、')}`);
ok(!unsupportedClaims(good, shops).length, '清單裡真的有的店 → 不標警告');
ok(unsupportedClaims('・鮨 銀座本店（壽司）', shops).some((p) => p.code === 'unknown_name'), '清單裡沒有的店名 → 標「可能是 AI 編的」');
ok(unsupportedClaims('這家味道好又不會太遠', shops).some((p) => p.code === 'embellish'), '資料沒寫的「味道好」→ 標警告');
ok(!unsupportedClaims('MIYASHITA PARK 有商店和餐廳', shops).some((p) => p.code === 'embellish'), '一般敘述不誤判');
ok(unsupportedClaims('新宿附近都有不少壽司店可以選', shops).some((p) => p.code === 'vague_claim'), '「附近都有不少」→ 標沒有根據');
const noCite = '澀谷站旁有麵屋武藏 武骨外傳和燒肉 牛宮城 別邸，營業到 22:30。';
ok(guessCitations(noCite, shibuya.hits).length >= 1 && shibuya.hits[guessCitations(noCite, shibuya.hits)[0] - 1].chunk.id === 'jp-tokyo-shibuya#shops', 'AI 漏標出處 → 比對內容找到澀谷店家清單');
const fin = finalizeAnswer(noCite, shibuya.hits);
ok(/\[S\d+\]/.test(fin.text) && fin.check.cited.length >= 1 && fin.check.problems.some((p) => p.code === 'auto_citation') && !fin.check.problems.some((p) => p.code === 'no_citation'), '補上出處後不再說「沒標出處」，但註明是程式補的');
ok(guessCitations('今天天氣真好，祝你旅途愉快', shibuya.hits).length === 0, '內容對不上任何資料 → 不亂補出處');

// 旅行足跡（2026-11-30）：地點取自行程時刻表，只收收藏庫有資料的
const stamp = stampDays(index, listTripsForTest(index)[0].id);
const stampNames = stamp.flatMap((d) => d.items.map((i) => i.name));
ok(stamp.length >= 3 && stamp.every((d) => d.items.length), `旅行足跡依天數分組，每天都有地點（${stamp.map((d) => `Day${d.day}:${d.items.length}`).join(' ')}）`);
ok(stampNames.includes('明治神宮') && stampNames.includes('SHIBUYASKY'), '行程裡去的景點都在（明治神宮、SHIBUYASKY）');
ok(!stampNames.some((n) => /站$|自由時間|咖啡休息/.test(n)), '車站、自由時間、咖啡休息不列成卡片');
ok(new Set(stampNames).size === stampNames.length, '同一個地點只出現一次');
ok(cleanRec({ done: '2026-11-30', rating: 4 }).rating === 4 && cleanRec({ done: '2026-11-30', rating: 9 }).rating === 0 && cleanRec({ done: '2026-11-30', rating: 2.5 }).rating === 0, '星星只收 1–5 的整數，超出或小數變 0');
ok(cleanRec({ done: 'abc', rating: 5 }).done === '' && cleanRec({ done: '', rating: 5 }).rating === 0, '日期壞掉或沒蓋章 → 沒有分數');
ok(!('note' in cleanRec({ done: '2026-11-30', rating: 3, note: '舊資料裡的感想' })), '不再有感想：舊資料裡的 note 讀進來就丟掉');
ok(cleanRec(null).done === '' && cleanRec('壞').rating === 0, '存的東西不是物件也不會出錯');
const pr = progress(stamp, { [stampNames[0]]: { done: '2026-11-30' }, [stampNames[1]]: { done: 'xx' } });
ok(pr.done === 1 && pr.total === stampNames.length, `進度只算有效的日期：${pr.done}/${pr.total}`);
ok(shortDate('2026-11-05') === '11/5' && shortDate('') === '', '日期顯示成 11/5');

// 旅行足跡只列有圖的地點
const imgs = JSON.parse(readFileSync(new URL('../data/spot-images.json', import.meta.url), 'utf8'));
const shown = onlyWithImages(stamp, imgs);
ok(shown.length === 1 && shown[0].day === 3 && shown[0].items.length === 1 && shown[0].items[0].name === 'SHIBUYASKY', '有圖的地點才列：只剩 Day 3 的 SHIBUYASKY');
ok(Object.values(imgs).every((v) => existsSync(new URL(`../${v.file}`, import.meta.url))), 'data/spot-images.json 裡的圖檔都存在');
ok(onlyWithImages(stamp, {}).length === stamp.length, '沒有任何圖片資料時退回全部顯示');

// 明信片（2026-11-30）：左邊地區、右邊明信片、背面寫字。資料檔要合規、圖檔要存在，壞的一筆不拖垮整頁
const pcData = JSON.parse(readFileSync(new URL('../data/postcards.json', import.meta.url), 'utf8'));
const pcs = validPostcards(pcData);
ok(pcs.errors.length === 0 && pcs.ok.length === 2, `data/postcards.json 全部合規，只留 2 張（${pcs.ok.map((p) => p.title).join('、')}）`);
ok(pcs.ok.every((p) => existsSync(new URL(`../${p.file}`, import.meta.url)) && existsSync(new URL(`../${p.full}`, import.meta.url))), '每張明信片的縮圖和原圖檔都存在');
const regs = regionsOf(pcs.ok);
ok(regs.map((r) => `${r.region}${r.count}`).join(',') === '神奈川1,東京1' && inRegion(pcs.ok, '東京')[0].id === 'postcard-3', `地區分類：${regs.map((r) => `${r.region}（${r.count}）`).join('、')}，點東京只看到澀谷那張`);
const bad = validPostcards([{ id: 'a', region: '東京', title: 'x', file: 'https://evil.example/x.jpg', full: './assets/img/a.jpg' }, { id: 'b', title: 'y', file: './assets/img/b.jpg', full: './assets/img/b.jpg' }, { id: 'c', region: ' 京都 ', title: 'z', file: './assets/img/c.jpg', full: './assets/img/c.jpg' }, { id: 'c', region: '京都', title: 'z2', file: './assets/img/c2.jpg', full: './assets/img/c2.jpg' }]);
ok(bad.ok.length === 1 && bad.ok[0].id === 'c' && bad.errors.length === 3, `外部網址、沒寫地區、重複 id 都被擋，好的那筆留下（${bad.errors.length} 筆錯）`);
ok(bad.ok[0].region === '京都' && bad.ok[0].download === 'z.jpg', '地區去掉頭尾空白，沒寫的下載檔名有預設值');
ok(!validPostcards('壞').ok.length, '資料不是陣列也不會出錯');
const dirty = ['  嗨', String.fromCharCode(0), '你好', String.fromCharCode(13, 10, 10, 10, 10), '再見  '].join('');
ok(cleanText(dirty) === ['嗨你好', '', '再見'].join(String.fromCharCode(10)) && cleanText(null) === '' && cleanText(123) === '', '背面的字：去掉控制字元、整理換行與頭尾空白，不是文字就是空字串');
ok([...cleanText('あ'.repeat(500))].length === TEXT_MAX, `背面最多 ${TEXT_MAX} 字`);

// 明信片背面畫成圖：換行規則（純函式）
const measure = (str) => [...str].length * 10;   // 每個字寬 10
ok(wrapText('一二三四五六七八九十ABC', measure, 50).join('|') === '一二三四五|六七八九十|ABC', '超過寬度就折行（每行最多 5 個字）');
const NL = String.fromCharCode(10);
ok(wrapText(['嗨', '', '再見'].join(NL), measure, 50).join('|') === '嗨||再見', '使用者按的換行和空白行保留');
ok(wrapText('', measure, 50).join('|') === '' && wrapText(null, measure, 50).length === 1, '空字串也不會出錯');
ok(wrapText('x'.repeat(200), measure, 50).every((l) => [...l].length <= 5), '很長的一串字也全部折在寬度內');

// 已查證景點頁（spot.html）：標待查證的不顯示、網站名稱不寫在內文、每個景點都有基本資料與簡介
import { spotView, dropPending, inline } from '../assets/js/spot.js';
ok(dropPending('大人 200 日圓；參拜費用待查證') === '大人 200 日圓', '待查證的片段拿掉、其他留下');
ok(dropPending('待查證') === '' && dropPending('') === '', '整段都是待查證就不顯示');
ok(!/gltjp|tabelog|https?:/i.test(inline('參拜 8:30（gltjp，標示官方確認）[連結](https://example.com)')), '內文不出現網站名稱與網址');
const placeChunks = data.chunks.filter((c) => ['spot', 'restaurant', 'cafe', 'event'].includes(c.type));
const views = placeChunks.map((c) => spotView(c));
ok(views.length > 0 && views.every((v) => v.facts.length && v.sections.some((s) => s.name === '簡介')), `${views.length} 個已查證景點都有基本資料與簡介`);
ok(views.every((v) => /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=.+/.test(v.mapUrl)), '每個已查證景點頁都有 Google 地圖連結（程式組的，名稱加地址）');
ok(decodeURIComponent(views.find((v) => v.title === '江島神社邊津宮').mapUrl).includes('藤澤市江の島2丁目3番8號'), '地圖連結帶地址、不帶郵遞區號');
ok(views.every((v) => !/待查|待補|待確認|待確認|gltjp|tabelog|食べログ|https?:/i.test(JSON.stringify({ s: v.summary, f: v.facts, x: v.sections }))), '所有景點頁的內容都沒有待查證與網站名稱');

console.log(fail ? `\n${fail} 項失敗（共 ${n} 項）` : `\n全部通過（${n} 項）`);
process.exit(fail ? 1 : 0);
