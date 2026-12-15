// 旅遊資料庫 ZIP 測試（npm run db:test）：景點包與行程包（2026-11-24 起）、和上一版的差異、匯入檢查、壞掉或被改過的 ZIP 要被擋下。
import { readFileSync } from 'node:fs';
import { packDb, readDbZip, tripName, FORMAT, spotsDoc, tripDoc, diffChunks, noChanges, missingForTrips, sha256Hex, sameImages } from '../assets/js/db.js';
import { listTrips } from '../assets/js/chat.js';
import { zipFiles, unzip } from '../assets/js/zip.js';

const doc = JSON.parse(readFileSync(new URL('../data/rag/chunks.json', import.meta.url), 'utf8'));
const tid = 'trip-jp-5d4n-tokyo-kamakura-202611';
// 測試只看 5 天 4 夜這一趟：收藏庫之後多排別的行程（例如 4 天 3 夜草案）不會讓測試壞掉
doc.chunks = doc.chunks.filter((c) => c.type !== 'trip' || c.trip === tid);
const enc = new TextEncoder();
let fail = 0; let n = 0;
const ok = (cond, label) => { n++; if (cond) console.log(`✓ ${label}`); else { fail++; console.log(`✗ ${label}`); } };
const rejects = async (bytes, re, label) => {
  try { await readDbZip(bytes); ok(false, `${label}（應該被擋下卻通過了）`); } catch (e) { ok(re.test(e.message), `${label}：「${e.message}」`); }
};

// 1. 景點包：行程以外的全部；打包後讀回來，內容完全一樣
const spots = spotsDoc(doc);
const { zip, config } = await packDb(spots);
ok(config.format === FORMAT && config.kind === 'spots' && config.chunk_count === spots.chunks.length && spots.chunks.every((c) => c.type !== 'trip'),
  `景點包：${config.name}，${config.chunk_count} 個片段（不含行程），${(zip.length / 1024).toFixed(0)} KB`);
ok(/東京/.test(config.coverage) && /神奈川/.test(config.coverage), `收錄範圍由資料算出：${config.coverage}`);
const back = await readDbZip(zip);
ok(JSON.stringify(back.chunksDoc) === JSON.stringify(spots), '讀回來的景點.json 和原本一模一樣');
const t0 = await packDb(tripDoc(doc, tid));
ok([...(await unzip(zip)).keys()].sort().join() === 'config.json,景點.json' && [...(await unzip(t0.zip)).keys()].sort().join() === 'config.json,行程.json', 'ZIP 裡的資料檔依種類命名：景點.json／行程.json');
ok(new TextDecoder().decode((await unzip(zip)).get('景點.json')).split('\n').length > 1000, 'ZIP 裡的景點.json 有排版（每個欄位一行）');
try { await packDb(doc, { kind: 'spots' }); ok(false, '景點包放了行程應該被擋下'); } catch (e) { ok(/不能放行程/.test(e.message), '景點包不能放行程（打包時就擋下）'); }

// 2. 行程包：只有這趟行程的片段
const trip = tripDoc(doc, tid);
const t = await packDb(trip);
ok(t.config.kind === 'trip' && trip.chunks.length === 6 && trip.chunks.every((c) => c.type === 'trip'), '行程包：只有行程的總覽與 5 天（6 個片段）');
ok(t.config.name === '東京與鎌倉・江之島 5 天 4 夜' && t.config.trip_ids.join() === tid, `行程包名稱取行程名稱（「・」不會被切掉）：${t.config.name}`);
ok(tripName({ title: '京都 3 日・Day 1｜嵐山' }) === '京都 3 日', '行程名稱從最後一個「・」切');
ok((await readDbZip(t.zip)).chunksDoc.chunks.length === 6, '行程包可以匯入');
try { tripDoc(doc, 'trip-不存在'); ok(false, '找不到行程時應該報錯'); } catch (e) { ok(/找不到行程/.test(e.message), `找不到行程時報錯：「${e.message.slice(0, 30)}…」`); }

// 3. 行程用到的地點，景點資料裡要有（景點包太舊時提醒）
ok(missingForTrips(spots.chunks, trip.chunks).length === 0, '行程用到的地點，景點包都有');
const noAsakusa = spots.chunks.filter((c) => !/淺草/.test(c.region || ''));
const miss = missingForTrips(noAsakusa, trip.chunks);
ok(miss.length === 1 && miss[0].missing.includes('淺草寺') && !miss[0].missing.includes('自由時間'), `景點包少了淺草 → 列出缺的地點：${miss[0]?.missing.slice(0, 4).join('、')}…`);

// 4. 和上一版的差異：重新查證同一個景點＝更新（列出改了哪些欄位），不是新資料
const v2 = JSON.parse(JSON.stringify(spots.chunks));
const sky = v2.find((c) => c.title === '東京晴空塔');
sky.verified = '2026-11-26'; sky.evidence.find((e) => e.field === '營業時間').value = '9:00–22:00';
v2.push({ ...v2[0], id: 'test-new-spot', title: '測試新景點', region: '北海道-測試' });
const gone = v2.splice(v2.findIndex((c) => c.title === '鶴岡八幡宮'), 1)[0];
const d = diffChunks(spots.chunks, v2);
ok(d.added.length === 1 && d.added[0].title === '測試新景點', '新增：測試新景點');
ok(d.updated.length === 1 && d.updated[0].title === '東京晴空塔' && d.updated[0].fields.includes('營業時間') && d.updated[0].fields.includes('資料日期'),
  `更新：東京晴空塔（${d.updated[0]?.fields.join('、')}）——同一個 id，不會變成兩筆`);
ok(d.removed.length === 1 && d.removed[0].title === gone.title, `刪除：${gone.title}`);
ok(noChanges(diffChunks(spots.chunks, JSON.parse(JSON.stringify(spots.chunks)))), '內容一樣 → 沒有差異（打包時不產生新版本）');
const withPrev = await packDb({ ...spots, chunks: v2, count: v2.length }, { previous: spots.chunks });
ok(withPrev.config.changes.added.length === 1 && withPrev.config.changes.updated.length === 1, 'config.json 記下和上一版的差異');

// 5. 被改過、格式不對的要擋下
const files = await unzip(zip);
const cfg = JSON.parse(new TextDecoder().decode(files.get('config.json')));
const chunks = files.get('景點.json');
const mk = (c, data = chunks, extra = []) => zipFiles([{ name: 'config.json', data: enc.encode(JSON.stringify(c)) }, { name: '景點.json', data }, ...extra]);
const tampered = enc.encode(new TextDecoder().decode(chunks).replace('淺草寺', '淺草寺X'));
await rejects(await mk(cfg, tampered), /SHA-256/, '景點.json 被改過');
// 2026-11-24 稍早打的包，資料檔叫 chunks.json，照樣能匯入
const oldName = await zipFiles([{ name: 'config.json', data: enc.encode(JSON.stringify({ ...cfg, files: { 'chunks.json': cfg.files['景點.json'] } })) }, { name: 'chunks.json', data: chunks }]);
ok((await readDbZip(oldName)).chunksDoc.chunks.length === spots.chunks.length, '資料檔叫 chunks.json 的包（稍早打的）也能匯入');
await rejects(await mk({ ...cfg, format: 'something-else' }), /不是旅遊資料庫/, 'format 不對');
await rejects(await mk({ ...cfg, format_version: '1.0' }), /舊格式的整包/, '舊格式的整包（2026-11-24 以前）');
await rejects(await mk({ ...cfg, format_version: '3.0' }), /不支援/, '格式版本太新');
await rejects(await mk({ ...cfg, kind: undefined }), /景點包還是行程包/, '沒寫是景點包還是行程包');
await rejects(await mk({ ...cfg, chunk_count: 3 }), /數量不符/, '片段數量和 config 不符');
await rejects(await zipFiles([{ name: '景點.json', data: chunks }]), /少了 config\.json/, '少了 config.json');
await rejects(enc.encode('這不是 ZIP'), /不是 ZIP/, '不是 ZIP 檔');
await rejects(await zipFiles([{ name: '../config.json', data: enc.encode('{}') }]), /不安全的檔名/, '檔名有 ../（路徑穿越）');
const bad = JSON.parse(new TextDecoder().decode(chunks)); bad.chunks[0].text = '';
const badBytes = enc.encode(JSON.stringify(bad));
await rejects(await mk({ ...cfg, files: { '景點.json': { sha256: await sha256Hex(badBytes) } } }, badBytes), /缺少 text/, '片段缺少內容');
const mixed = enc.encode(JSON.stringify({ ...spots, chunks: [...spots.chunks, trip.chunks[0]] }));
await rejects(await mk({ ...cfg, chunk_count: spots.chunks.length + 1, files: { '景點.json': { sha256: await sha256Hex(mixed) } } }, mixed), /不能有行程/, '景點包裡混了行程');
const broken = zip.slice(); broken[60] ^= 0xff; // 改壞壓縮資料
await rejects(broken, /損毀|不一致|壞掉|incorrect|invalid/i, 'ZIP 內容損毀（CRC 對不上）');

// 6. 使用者把檔案放在資料夾裡再壓縮也能匯入
const inFolder = await zipFiles([
  { name: '我的資料庫/config.json', data: files.get('config.json') },
  { name: '我的資料庫/景點.json', data: chunks },
  { name: '__MACOSX/._景點.json', data: enc.encode('x') },
]);
ok((await readDbZip(inFolder)).chunksDoc.chunks.length === spots.chunks.length, '檔案放在資料夾裡、含 __MACOSX 也能匯入');

// 7. 行程列表
const trips = listTrips({ chunks: doc.chunks });
ok(trips.length === 1 && trips[0].id === tid && trips[0].days === 5 && trips[0].prefs.join() === '神奈川,東京', `行程列表：${trips.map((x) => `${x.name}（${x.days} 天，${x.prefs.join('、')}）`).join('；')}`);
const two = { chunks: [...doc.chunks, ...doc.chunks.filter((c) => c.type === 'trip').map((c) => ({ ...c, id: c.id.replace(tid, 'trip-test'), trip: 'trip-test', trip_name: '測試行程' }))] };
ok(listTrips(two).length === 2, '景點包＋兩個行程包合在一起時，列表列出兩趟');

// 行程包附圖片（2026-11-30）：封面圖跟著 ZIP 走，匯入時檢查檔名、大小、SHA-256
{
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const withImg = await packDb(tripDoc(doc, tid), { kind: 'trip', images: [{ name: 'cover.png', data: png }] });
  ok(withImg.config.images?.cover === 'cover.png' && withImg.config.images.files['cover.png'].bytes === png.length, '行程包 config 記了封面圖與大小');
  const back = await readDbZip(withImg.zip);
  ok(back.images['cover.png']?.type === 'image/png' && back.images['cover.png'].bytes.length === png.length, '匯入讀回圖片，類型是 image/png');
  ok(sameImages(withImg.config, back.config) && !sameImages(withImg.config, t0.config), '圖片一樣／不一樣分得出來（沒附圖的包和附圖的包不同）');
  const png2 = new Uint8Array([137, 80, 78, 71, 9, 9, 9]);
  const other = await packDb(tripDoc(doc, tid), { kind: 'trip', images: [{ name: 'cover.png', data: png2 }] });
  ok(!sameImages(withImg.config, other.config), '換了一張圖（內容不同）→ 算有更新');
  // 壞掉的：圖片被改過、少了圖片、檔名不安全、景點包不能附圖
  const files = await unzip(withImg.zip);
  const tamper = new Map(files); tamper.set('cover.png', new Uint8Array([1, 2, 3]));
  const zipOf = (m) => zipFiles([...m].map(([name, data]) => ({ name, data })));
  try { await readDbZip(await zipOf(tamper)); ok(false, '圖片被改過應該拒絕'); } catch (e) { ok(/cover\.png.*SHA-256/.test(e.message), `圖片被改過 → 拒絕：${e.message.slice(0, 28)}…`); }
  const missing = new Map(files); missing.delete('cover.png');
  try { await readDbZip(await zipOf(missing)); ok(false, '少了圖片應該拒絕'); } catch (e) { ok(/少了圖片/.test(e.message), '少了圖片 → 拒絕'); }
  try { await packDb(tripDoc(doc, tid), { kind: 'trip', images: [{ name: '../x.png', data: png }] }); ok(false, '不安全的圖片檔名應該拒絕'); } catch (e) { ok(/檔名不合規則/.test(e.message), '圖片檔名有 ../ → 拒絕'); }
  try { await packDb(spotsDoc(doc), { kind: 'spots', images: [{ name: 'cover.png', data: png }] }); ok(false, '景點包不能附圖'); } catch (e) { ok(/只有行程包/.test(e.message), '景點包不能附圖片'); }
  try { await packDb(tripDoc(doc, tid), { kind: 'trip', images: [{ name: 'big.png', data: new Uint8Array(4 * 1024 * 1024) }] }); ok(false, '太大的圖片應該拒絕'); } catch (e) { ok(/太大/.test(e.message), '圖片超過 3 MB → 拒絕'); }
}

console.log(fail ? `\n${fail} 項失敗（共 ${n} 項）` : `\n全部通過（${n} 項）`);
process.exit(fail ? 1 : 0);
