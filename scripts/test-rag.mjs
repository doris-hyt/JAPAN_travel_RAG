// 檢索測試：用幾個真實問題驗證 data/rag/chunks.json 能找到對的頁面。
// 用法：npm run rag:test（先執行 npm run rag）
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildIndex, search, hasAnswer, findRoute, isTransportQuestion } from '../assets/js/rag.js';

const data = JSON.parse(readFileSync(fileURLToPath(new URL('../data/rag/chunks.json', import.meta.url)), 'utf8'));
const TRIP_ID = 'trip-jp-5d4n-tokyo-kamakura-202611';
// 測試只看 5 天 4 夜這一趟：收藏庫之後多排別的行程（例如 4 天 3 夜草案）不會讓測試壞掉
data.chunks = data.chunks.filter((c) => c.type !== 'trip' || c.trip === TRIP_ID);
const index = buildIndex(data.chunks);
let bad = 0;
const fail = (m) => { bad++; console.log(`✗ ${m}`); };

// 一般問題：第一名必須是 expect 之一；expectNone 表示收藏庫沒有答案，hasAnswer 必須是 false
const cases = [
  ['下北澤有哪些古著店', ['jp-tokyo-shimokitazawa#shops']],
  ['下北澤古著路線怎麼逛', ['jp-tokyo-shimokitazawa#routes']],
  ['中目黑目黑川散步怎麼走', ['jp-tokyo-nakameguro#routes']],
  ['秋葉原有哪些扭蛋和電玩店', ['jp-tokyo-akihabara#shops']],
  ['中野ブロードウェイ有什麼', ['jp-tokyo-nakano#overview', 'jp-tokyo-nakano#shops']],
  ['晴空塔門票多少錢', ['jp-tokyo-asakusa-skytree']],
  ['大黑家天麩羅營業時間', ['jp-tokyo-asakusa-daikokuya-tempura']],
  ['Naniwaya Cafe 公休日', ['jp-tokyo-azabujuban-naniwaya-cafe']],
  ['代代木公園要門票嗎', ['jp-tokyo-shibuya-yoyogi-park']],
  ['渋谷の代々木公園は何時まで', ['jp-tokyo-shibuya-yoyogi-park']],
  ['鎌倉食堂可以預約嗎', ['jp-kanagawa-kamakura-kamakura-shokudo']],
  ['鎌倉大佛拝觀料', ['jp-kanagawa-kamakura-kotokuin-daibutsu']],
  ['Windera Cafe 最後點餐', ['jp-kanagawa-kamakura-windera-cafe-shichirigahama']],
  ['江之島岩屋門票', ['jp-kanagawa-enoshima-iwaya']],
  ['淺草寺本堂幾點開', ['jp-tokyo-asakusa-sensoji']],
  ['鶴岡八幡宮開門時間', ['jp-kanagawa-kamakura-tsurugaoka-hachimangu']],
  ['明治神宮十二月幾點關門', ['jp-tokyo-shibuya-meiji-jingu']],
  ['竹下通り幾點是行人專用', ['jp-tokyo-shibuya-takeshita-street']],
  ['SHIBUYA SKY 門票多少', ['jp-tokyo-shibuya-shibuya-sky']],
  ['澀谷スクランブル交差点是什麼', ['jp-tokyo-shibuya-scramble-crossing']],
  ['第二天要去哪', ['trip-jp-5d4n-tokyo-kamakura-202611#day2']],
  ['第三天的行程', ['trip-jp-5d4n-tokyo-kamakura-202611#day3']],
  ['5天4夜行程住哪裡', ['trip-jp-5d4n-tokyo-kamakura-202611#overview']],
  ['江之島住哪一區比較好', ['jp-stay-enoshima', 'jp-stay-fujisawa-station', 'concept-enoshima-stay', 'trip-jp-5d4n-tokyo-kamakura-202611#overview']],   // 行程前言現在也寫了住宿怎麼決定（住鎌倉站周邊），所以也算對
];
for (const [q, expect] of cases) {
  const hits = search(index, q, { k: 3 });
  const top = hits[0];
  const ok = top && expect.includes(top.chunk.id);
  if (ok && hasAnswer(hits)) console.log(`✓ ${q} → ${top.chunk.id}（分數 ${top.score.toFixed(1)}，涵蓋 ${top.coverage.toFixed(2)}）`);
  else fail(`${q} → ${top ? `${top.chunk.id}（分數 ${top.score.toFixed(1)}，涵蓋 ${top.coverage.toFixed(2)}）` : '沒有命中'}；期待 ${expect.join(' 或 ')}${ok ? '，但被判成沒資料' : ''}`);
}

// 收藏庫沒有的內容：必須判成沒資料，不能亂找一頁回答
const none = ['京都金閣寺幾點開', '大阪環球影城門票', '沖繩哪裡看海龜', '怎麼學做壽司', '東京鐵塔幾點開', '築地市場推薦'];
for (const q of none) {
  const hits = search(index, q, { k: 3 });
  const top = hits[0];
  if (!hasAnswer(hits)) console.log(`✓ ${q} → 沒有資料${top ? `（最高 ${top.chunk.id}，分數 ${top.score.toFixed(1)}，涵蓋 ${top.coverage.toFixed(2)}）` : ''}`);
  else fail(`${q} 不該有答案，卻命中 ${top.chunk.id}（分數 ${top.score.toFixed(1)}，涵蓋 ${top.coverage.toFixed(2)}）`);
}

// 交通題：起點與終點精確比對路段頁
const routeCases = [
  ['鎌倉站到小町通要多久', 'jp-st-kamakura', 'jp-kanagawa-kamakura-komachi-dori', false],
  ['從長谷站走到鎌倉大佛要幾分鐘', 'jp-st-hase', 'jp-kanagawa-kamakura-kotokuin-daibutsu', false],
  ['淺草站去大黑家天麩羅怎麼走', 'jp-st-asakusa', 'jp-tokyo-asakusa-daikokuya-tempura', false],
  ['蕨餅Motoko到大黑家天麩羅走路多久', 'jp-tokyo-asakusa-daikokuya-tempura', 'jp-tokyo-asakusa-warabimochi-motoko', true],
  ['押上站到晴空塔', 'jp-st-oshiage', 'jp-tokyo-asakusa-skytree', false],
  ['東京站到鎌倉站要多久', 'jp-st-tokyo', 'jp-st-kamakura', false],
  ['新宿站到澀谷站怎麼搭', 'jp-st-shinjuku', 'jp-st-shibuya', false],
  ['從新宿到下北澤要幾分鐘', 'jp-st-shinjuku', 'jp-st-shimokitazawa', false],
  ['鎌倉站到長谷站', 'jp-st-kamakura', 'jp-st-hase', false],
  ['鎌倉站到鶴岡八幡宮要多久', 'jp-st-kamakura', 'jp-kanagawa-kamakura-tsurugaoka-hachimangu', false],
  ['原宿站走到竹下通り幾分鐘', 'jp-st-harajuku', 'jp-tokyo-shibuya-takeshita-street', false],
];
for (const [q, from, to, reversed] of routeCases) {
  const r = findRoute(index, q);
  const hit = r?.routes?.find((x) => x.from_id === from && x.to_id === to);
  if (hit && r.reversedOnly === reversed) console.log(`✓ ${q} → ${hit.title}（${hit.duration_min} 分${reversed ? '，只有反方向' : ''}）`);
  else fail(`${q} → ${r ? JSON.stringify({ routes: r.routes.map((x) => x.title), reversedOnly: r.reversedOnly }) : '沒找到兩個地點'}`);
}
for (const [q, want] of [['鎌倉站到小町通要多久', true], ['淺草的大黑家天麩羅幾點開', false], ['晴空塔門票多少錢', false]]) {
  if (isTransportQuestion(q) === want) console.log(`✓ 「${q}」${want ? '是' : '不是'}交通題`);
  else fail(`「${q}」交通題判斷錯了（應為 ${want}）`);
}
const noRoute = findRoute(index, '鎌倉站到東京晴空塔怎麼走');
if (noRoute && noRoute.routes.length === 0) console.log('✓ 鎌倉站到東京晴空塔 → 兩個地點都認得，但沒有路段頁（應回「待查」）');
else fail(`鎌倉站到東京晴空塔 應該沒有路段頁，卻得到 ${JSON.stringify(noRoute?.routes?.map((x) => x.title))}`);

console.log(bad ? `\n共 ${bad} 個問題` : `\n全部通過（${cases.length + none.length + routeCases.length + 1} 項）`);
process.exit(bad ? 1 : 0);
