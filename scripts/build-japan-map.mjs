// 產生首頁地圖的 SVG 路徑（assets/js/japan-map.js）。只在換地圖資料時跑一次，網站本身不需要這支程式。
//
// 用法：node scripts/build-japan-map.mjs <geoBoundaries-JPN-ADM1_simplified.geojson>
// 資料來源：geoBoundaries gbOpen JPN ADM1（2023-12-12 build，commit 9469f09）
//   https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/JPN/ADM1/geoBoundaries-JPN-ADM1_simplified.geojson
//   邊界來自 OpenStreetMap，授權 ODbL 1.0：網站要標「地圖資料 © OpenStreetMap contributors」，產出的路徑檔也以 ODbL 提供。
// 邊界一律照資料，不手畫；這支程式只做：投影、簡化（Douglas–Peucker）、拿掉太小的小島、把沖繩移到左上角的框裡。
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2];
if (!src) { console.error('用法：node scripts/build-japan-map.mjs <geojson>'); process.exit(1); }
const gj = JSON.parse(readFileSync(src, 'utf8'));

// 都道府縣代碼（JIS X 0401，與資料的 shapeISO「JP-13」相同）→ 繁中名稱、8 大地區。網站一律用代碼當識別值
const PREF = [
  [1, '北海道', '北海道', 'hokkaido'], [2, '青森', '青森縣', 'tohoku'], [3, '岩手', '岩手縣', 'tohoku'], [4, '宮城', '宮城縣', 'tohoku'],
  [5, '秋田', '秋田縣', 'tohoku'], [6, '山形', '山形縣', 'tohoku'], [7, '福島', '福島縣', 'tohoku'],
  [8, '茨城', '茨城縣', 'kanto'], [9, '栃木', '栃木縣', 'kanto'], [10, '群馬', '群馬縣', 'kanto'], [11, '埼玉', '埼玉縣', 'kanto'],
  [12, '千葉', '千葉縣', 'kanto'], [13, '東京', '東京都', 'kanto'], [14, '神奈川', '神奈川縣', 'kanto'],
  [15, '新潟', '新潟縣', 'chubu'], [16, '富山', '富山縣', 'chubu'], [17, '石川', '石川縣', 'chubu'], [18, '福井', '福井縣', 'chubu'],
  [19, '山梨', '山梨縣', 'chubu'], [20, '長野', '長野縣', 'chubu'], [21, '岐阜', '岐阜縣', 'chubu'], [22, '靜岡', '靜岡縣', 'chubu'], [23, '愛知', '愛知縣', 'chubu'],
  [24, '三重', '三重縣', 'kinki'], [25, '滋賀', '滋賀縣', 'kinki'], [26, '京都', '京都府', 'kinki'], [27, '大阪', '大阪府', 'kinki'],
  [28, '兵庫', '兵庫縣', 'kinki'], [29, '奈良', '奈良縣', 'kinki'], [30, '和歌山', '和歌山縣', 'kinki'],
  [31, '鳥取', '鳥取縣', 'chugoku'], [32, '島根', '島根縣', 'chugoku'], [33, '岡山', '岡山縣', 'chugoku'], [34, '廣島', '廣島縣', 'chugoku'], [35, '山口', '山口縣', 'chugoku'],
  [36, '德島', '德島縣', 'shikoku'], [37, '香川', '香川縣', 'shikoku'], [38, '愛媛', '愛媛縣', 'shikoku'], [39, '高知', '高知縣', 'shikoku'],
  [40, '福岡', '福岡縣', 'kyushu'], [41, '佐賀', '佐賀縣', 'kyushu'], [42, '長崎', '長崎縣', 'kyushu'], [43, '熊本', '熊本縣', 'kyushu'],
  [44, '大分', '大分縣', 'kyushu'], [45, '宮崎', '宮崎縣', 'kyushu'], [46, '鹿兒島', '鹿兒島縣', 'kyushu'], [47, '沖繩', '沖繩縣', 'kyushu'],
];

// ---------- 投影：等距圓柱，經度乘 cos(36°) 修正變形 ----------
const LON0 = 128.0, LAT_TOP = 46.0, K = 62, COS = Math.cos((36 * Math.PI) / 180);
const proj = ([lon, lat]) => [(lon - LON0) * COS * K, (LAT_TOP - lat) * K];

// 沖繩縣、鹿兒島縣北緯 29.5 度以南的島（奄美、吐噶喇）移到左上角的框裡，放大 INSET_SCALE 倍
const INSET_AT = [12, 26], INSET_SCALE = 1.3;
const inInset = (code, ring) => code === 47 || (code === 46 && ring.every(([, lat]) => lat < 29.5));
// 拿掉：東京都的小笠原群島（北緯 30 度以南，離本州上千公里）、沖繩縣的大東諸島（東經 130.6 度以東，會把框撐得很寬）
const dropRing = (code, ring) => (code === 13 && ring.every(([, lat]) => lat < 30))
  || (code === 47 && ring.every(([lon]) => lon > 130.6));

// ---------- 簡化 ----------
function dp(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = -1, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1e-9;
    const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [a, b];
  return [...dp(pts.slice(0, idx + 1), eps).slice(0, -1), ...dp(pts.slice(idx), eps)];
}
// 封閉的環頭尾是同一點，直接丟給 dp 會整圈塌掉；先從離起點最遠的點切成兩半，各自簡化再接回來
function simplifyRing(ring, eps) {
  const pts = ring.slice(0, -1);
  if (pts.length < 4) return pts;
  let far = 1, best = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > best) { best = d; far = i; } }
  const a = dp(pts.slice(0, far + 1), eps);
  const b = dp([...pts.slice(far), pts[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const EPS = 0.6, MIN_AREA = 1.5;

// 第一輪：投影、標出哪些環要放進框裡，並算出框裡那些島原本的範圍
const feats = gj.features.map((f) => {
  const code = Number(String(f.properties.shapeISO).replace('JP-', ''));
  const meta = PREF.find((p) => p[0] === code);
  if (!meta) throw new Error(`不認得的代碼：${f.properties.shapeISO}`);
  const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
  // 只用外圈（湖泊等內圈在這個比例看不出來）
  const rings = polys.map((poly) => poly[0]).filter((outer) => !dropRing(code, outer))
    .map((outer) => ({ pts: outer.map(proj), ins: inInset(code, outer) }));
  return { code, meta, rings };
});
const raw0 = { x: Infinity, y: Infinity };
for (const f of feats) for (const g of f.rings) if (g.ins) for (const [x, y] of g.pts) { raw0.x = Math.min(raw0.x, x); raw0.y = Math.min(raw0.y, y); }
const toInset = ([x, y]) => [INSET_AT[0] + (x - raw0.x) * INSET_SCALE, INSET_AT[1] + (y - raw0.y) * INSET_SCALE];

const out = [];
let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
const insetBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
for (const { code, meta, rings: src } of feats) {
  const rings = [];
  for (const g of src) {
    const r = simplifyRing(g.ins ? g.pts.map(toInset) : g.pts, EPS);
    if (r.length < 3) continue;
    rings.push({ r, a: area(r), ins: g.ins });
  }
  rings.sort((x, y) => y.a - x.a);
  const kept = rings.filter((x, i) => i === 0 || x.a >= MIN_AREA);   // 每縣至少留最大的那塊
  const toD = (list) => list.map(({ r }) => `M${r.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`).join('');
  const d = toD(kept);
  // 框裡的小島另外給一份，網站拿來描一圈細線，不然淡色的小島幾乎看不見
  const dInset = toD(kept.filter((x) => x.ins));
  for (const { r, ins } of kept) for (const [x, y] of r) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    if (ins) { insetBox.minX = Math.min(insetBox.minX, x); insetBox.minY = Math.min(insetBox.minY, y); insetBox.maxX = Math.max(insetBox.maxX, x); insetBox.maxY = Math.max(insetBox.maxY, y); }
  }
  // 標籤位置：最大那塊的中心
  const big = kept[0].r;
  const cx = big.reduce((s, p) => s + p[0], 0) / big.length, cy = big.reduce((s, p) => s + p[1], 0) / big.length;
  out.push({ code, name: meta[1], full: meta[2], region: meta[3], d, ...(dInset ? { dInset } : {}), cx: +cx.toFixed(1), cy: +cy.toFixed(1) });
}
out.sort((a, b) => a.code - b.code);
const pad = 8;
const viewBox = [minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2].map((v) => +v.toFixed(1));
const inset = [insetBox.minX - 6, insetBox.minY - 6, insetBox.maxX - insetBox.minX + 12, insetBox.maxY - insetBox.minY + 12].map((v) => +v.toFixed(1));

const js = `// 自動產生（scripts/build-japan-map.mjs），不要手改。
// 地圖資料 © OpenStreetMap contributors，經 geoBoundaries（gbOpen JPN ADM1）取得，授權 ODbL 1.0；本檔為簡化後的衍生資料，同樣以 ODbL 提供。
// 沖繩縣與奄美等南方島嶼移到左上角的框（INSET）裡並放大 ${INSET_SCALE} 倍；東京都的小笠原群島、沖繩縣的大東諸島沒有畫。
export const VIEWBOX = ${JSON.stringify(viewBox)};
export const INSET = ${JSON.stringify(inset)};
export const REGIONS = [
  ['hokkaido', '北海道'], ['tohoku', '東北'], ['kanto', '關東'], ['chubu', '中部'],
  ['kinki', '近畿'], ['chugoku', '中國'], ['shikoku', '四國'], ['kyushu', '九州・沖繩'],
];
export const PREFS = ${JSON.stringify(out)};
`;
const dest = new URL('../assets/js/japan-map.js', import.meta.url);
writeFileSync(dest, js);
console.log(`寫入 assets/js/japan-map.js：${out.length} 個都道府縣，${(js.length / 1024).toFixed(0)} KB，viewBox ${viewBox.join(' ')}`);
