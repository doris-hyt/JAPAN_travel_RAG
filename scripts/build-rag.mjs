// 把旅遊收藏庫（travel-spots-dataset/wiki）轉成聊天機器人檢索用的索引：data/rag/chunks.json
// 用法：npm run rag　　或　node scripts/build-rag.mjs [wiki 資料夾路徑]
// 規則：一頁一個 chunk；東京區域頁（有「逛法建議」「店家候選清單」章節）切成三塊。
// 收錄：景點、餐廳、咖啡廳、活動、車站、路段、住宿地區、區域、國家、概念。行程頁（trip）每天一個 chunk、前言一個 chunk。不收錄：來源頁（只當 metadata）、待查證清單。
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const wikiDir = process.argv[2] && !process.argv[2].startsWith('--')
  ? process.argv[2]
  : fileURLToPath(new URL('../travel-spots-dataset/wiki', import.meta.url));
const OUT = root + 'data/rag/chunks.json';
const INDEXED = new Set(['spot', 'restaurant', 'cafe', 'event', 'station', 'route', 'stay_area', 'region', 'country', 'concept', 'trip']);

if (!existsSync(wikiDir)) { console.error(`找不到 wiki 資料夾：${wikiDir}\n請用 node scripts/build-rag.mjs <wiki 路徑> 指定（有 index.md 的那個 wiki/）。`); process.exit(1); }

// ---------- 讀檔 ----------
function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p)); else if (n.endsWith('.md')) out.push(p);
  }
  return out;
}

function parseScalar(raw) {
  let v = raw.trim();
  if (v.startsWith('[') && v.endsWith(']')) return splitList(v.slice(1, -1)).map(unquote).filter((x) => x !== '');
  v = v.replace(/\s+#\s.*$/, '').trim();
  v = unquote(v);
  if (v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}
function splitList(s) {
  const out = []; let cur = ''; let q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; }
    else if (ch === '"' || ch === "'") { q = ch; cur += ch; }
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim());
}
const unquote = (s) => (/^(".*"|'.*')$/.test(s) ? s.slice(1, -1) : s);

function parsePage(file) {
  const text = readFileSync(file, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const fm = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length;) {
    const km = /^([A-Za-z_]\w*):\s*(.*)$/.exec(lines[i]);
    if (!km) { i++; continue; }
    if (km[2].trim() === '') {
      const block = []; i++;
      while (i < lines.length && /^\s/.test(lines[i])) block.push(lines[i++]);
      fm[km[1]] = block;
    } else { fm[km[1]] = parseScalar(km[2]); i++; }
  }
  return { file, fm, body: m[2], fmRaw: m[1] };
}

const pages = walk(wikiDir).map(parsePage).filter(Boolean);
const idName = new Map();
for (const p of pages) if (p.fm.id && p.fm.name) idName.set(p.fm.id, p.fm.name);

const sourceInfo = new Map();
for (const p of pages) {
  if (p.fm.type !== 'source') continue;
  sourceInfo.set(p.fm.id, { id: p.fm.id, name: p.fm.name, url: p.fm.url, reliability: p.fm.reliability, provided_by: p.fm.provided_by, retrieved: p.fm.retrieved });
}

// ---------- 文字整理 ----------
const cleanBody = (b) => b
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/!\[\[[^\]]*\]\]/g, '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
  .replace(/\[\[([^\]]*)\]\]/g, '$1')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const LABELS = [
  ['name_original', '原文名'], ['name_en', '英文名'], ['summary', '摘要'], ['region', '區域'], ['address', '地址'],
  ['opening_hours', '營業時間'], ['closed_days', '公休'], ['admission', '費用'], ['estimated_cost_note', '預估花費'],
  ['cuisine', '菜系'], ['reservation', '預約'], ['last_order', '最後點餐'], ['seats', '座位'], ['visit_note', '到訪備註'],
  ['category', '分類'], ['best_season', '適合季節'], ['seasonal_notes', '季節備註'], ['suggested_duration_min', '建議停留（分）'],
  ['best_time_note', '時段備註'], ['physical_note', '體力備註'], ['indoor_outdoor', '室內外'], ['tags', '標籤'],
];

function evidenceRows(body) {
  const m = /^## 查證狀態\s*\n([\s\S]*?)(?=\n## |(?![\s\S]))/m.exec(body);
  if (!m) return [];
  const rows = [];
  for (const ln of m[1].split('\n')) {
    if (!ln.startsWith('|') || /^\|[\s:|-]+\|?\s*$/.test(ln) || ln.startsWith('| 欄位')) continue;
    const c = ln.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    if (c.length >= 4) rows.push({ field: c[0], value: cleanBody(c[1]), source: cleanBody(c[2]), state: cleanBody(c[3]) });
  }
  return rows;
}

function sourcesOf(rawText, fm) {
  const ids = new Set([...rawText.matchAll(/\[\[(src-[\w-]+)\]\]/g)].map((x) => x[1]));
  if (Array.isArray(fm.sources) && fm.sources.every((s) => typeof s === 'string' && /^src-/.test(s))) fm.sources.forEach((s) => ids.add(s));
  return [...ids].map((id) => sourceInfo.get(id)).filter(Boolean);
}

function refsOf(fm) {
  if (!Array.isArray(fm.sources)) return [];
  return fm.sources.map((l) => /ref:\s*(.+)$/.exec(l)).filter(Boolean).map((x) => x[1].trim());
}

function baseChunk(p, extra = {}) {
  const fm = p.fm;
  const names = [fm.name, fm.name_original, fm.name_en, ...(Array.isArray(fm.aliases) ? fm.aliases : [])].filter(Boolean);
  const c = {
    id: fm.id, page: relative(wikiDir, p.file).split(sep).join('/'), title: fm.name, type: fm.type,
    region: fm.type === 'region' ? fm.name : (fm.region || null), status: fm.status || null,
    verified: fm.verified || fm.checked || fm.updated || null, names, ...extra,
  };
  // 網站收藏的 id（/spot-verify 查證時寫進景點頁）：網站先用 id 對應「已查證」，名稱寫法不同也對得上
  // （後面有「# 註解」時解析器會當成字串，這裡去掉註解再解析一次）
  let sids = fm.site_ids;
  if (typeof sids === 'string') sids = parseScalar(sids.replace(/\]\s+#.*$/, ']'));
  if (Array.isArray(sids) && sids.length) c.site_ids = sids.map((x) => unquote(String(x)));
  return c;
}

function headerText(p) {
  const fm = p.fm;
  const out = [`【${fm.type}】${fm.name}${fm.name_original && fm.name_original !== fm.name ? `（${fm.name_original}）` : ''}`];
  if (Array.isArray(fm.aliases) && fm.aliases.length) out.push(`別名：${fm.aliases.join('、')}`);
  if (fm.nearest_station) out.push(`最近車站：${idName.get(fm.nearest_station) || fm.nearest_station}`);
  if (fm.status) out.push(`狀態：${fm.status}`);
  for (const [k, label] of LABELS) {
    const v = fm[k];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    out.push(`${label}：${Array.isArray(v) ? v.join('、') : v}`);
  }
  return out.join('\n');
}

// ---------- 切塊 ----------
const chunks = [];
for (const p of pages) {
  const fm = p.fm;
  if (!INDEXED.has(fm.type) || !fm.id || (fm.type !== 'route' && !fm.name)) continue; // 路段頁沒有 name 欄位

  if (fm.type === 'route') {
    const fromName = idName.get(fm.from) || fm.from; const toName = idName.get(fm.to) || fm.to;
    const dur = fm.duration_min === null || fm.duration_min === undefined ? '時間待查' : `${fm.mode || ''} ${fm.duration_min} 分`.trim();
    const text = [`【路段】${fromName} → ${toName}`, `交通方式：${fm.mode || '未標示'}；${dur}；查詢日 ${fm.checked || '未知'}；證據狀態：${fm.evidence || '未標示'}`,
      fm.note ? `備註：${fm.note}` : '', fm.distance_note ? `距離備註：${fm.distance_note}` : ''].filter(Boolean).join('\n');
    chunks.push(baseChunk(p, { title: `${fromName} → ${toName}`, from_id: fm.from, to_id: fm.to, from_name: fromName, to_name: toName, mode: fm.mode, duration_min: fm.duration_min ?? null, checked: fm.checked || null, evidence_state: fm.evidence || null,
      names: [fromName, toName], sources: sourcesOf(`[[${fm.source}]]`, {}), text }));
    continue;
  }

  // 「推薦候選（未收藏）」是還沒勾選、沒完整查證的候選，不進問答索引（2026-12-03）
  const bodyRaw = p.body.replace(/^## 推薦候選[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, '');
  const head = headerText(p);

  // 行程頁：前言與注意事項一塊，每天一塊（問「第二天去哪」要直接命中那一天）
  if (fm.type === 'trip') {
    // 來源：行程用到的路段頁各自的來源（不寫死某一份行程的來源）
    // 行程頁的檔頭由 build_trip.py 用 PyYAML 寫，清單沒有縮排、days 是巢狀結構，上面的簡易解析讀不到，所以直接從原文抓
    const routeIds = new Set([...p.fmRaw.matchAll(/route_to_next:\s*(route-\S+)/g)].map((x) => x[1]));
    const regionList = [...p.fmRaw.matchAll(/^-\s*'?\[\[([^\]]+)\]\]'?\s*$/gm)].map((x) => x[1]);
    const routeSrc = pages.filter((x) => x.fm.type === 'route' && routeIds.has(x.fm.id)).map((x) => `[[${x.fm.source}]]`).join(' ');
    const tripSrc = sourcesOf(routeSrc, {});
    const month = fm.month ? `營業與日落時間以 ${fm.month} 月資料為準` : '營業時間以收集資料時為準';
    const note = `行程性質：${fm.status || '草案'}，出發日期${fm.start_date || '還沒定'}（沒有具體日期，${month}）；順序與停留時間是 AI 的建議，路段時間是 Google 地圖實測，營業時間請看各景點頁並以官網為準。`;
    const parts = bodyRaw.split(/^(?=##+ )/m);
    const days = parts.filter((x) => /^### Day \d/.test(x));
    const rest = parts.filter((x) => !/^### Day \d/.test(x) && !/^## 每日時間軸/.test(x));
    const cn = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const n = Number(fm.days_count) || days.length;
    // 每個行程 chunk 都帶行程 id、名稱、天數、縣市（行程列表、只打包一趟行程時用）
    const prefs = [...new Set(regionList.map((r) => r.split('-')[0]))];
    const base = { region: null, status: fm.status || null, verified: fm.updated || null, sources: tripSrc, evidence_state: 'AI 排的草案；路段時間為 Google 地圖實測',
      trip: fm.id, trip_name: fm.name, trip_days: n, trip_prefs: prefs, trip_stay: fm.stay || null, trip_stays: Array.isArray(fm.stays) ? fm.stays : (fm.stay ? [fm.stay] : []) };
    chunks.push(baseChunk(p, { ...base, id: `${fm.id}#overview`, part: 'overview', title: `${fm.name}・前言與注意事項`, names: [fm.name, '行程', `${n}天${n - 1}夜`, `${cn[n]}天${cn[n - 1]}夜`],
      text: [`【行程・前言與注意事項】${fm.name}`, note, cleanBody(rest.join('\n'))].join('\n') }));
    for (const d of days) {
      const n = Number(/^### Day (\d)/.exec(d)[1]);
      const heading = d.split('\n')[0].replace(/^### /, '');
      chunks.push(baseChunk(p, { ...base, id: `${fm.id}#day${n}`, part: `day${n}`, title: `${fm.name}・${heading}`, day: n,
        names: [`第${cn[n]}天`, `第${n}天`, `Day ${n}`, `Day${n}`, `第${cn[n]}日`], text: [`【行程・第 ${n} 天】${fm.name}`, note, cleanBody(d)].join('\n') }));
    }
    continue;
  }

  if (fm.type === 'region' && /^## (逛法建議|店家候選清單)/m.test(bodyRaw)) {
    const parts = bodyRaw.split(/^(?=## )/m);
    const find = (re) => parts.filter((s) => re.test(s.split('\n')[0]));
    const intro = parts.filter((s) => !/^## (逛法建議|店家候選清單|來源與備註|列表)/.test(s));
    const routes = find(/^## 逛法建議/); const shops = find(/^## 店家候選清單/);
    const note = find(/^## 來源與備註/);
    const mk = (suffix, label, segs) => {
      const own = segs.join('\n');
      chunks.push(baseChunk(p, { id: `${fm.id}#${suffix}`, part: suffix, title: `${fm.name}・${label}`, sources: sourcesOf(own, fm),
        text: `【區域頁・${label}】${fm.name}\n${cleanBody(own)}` }));
    };
    mk('overview', '概要與代表景點', intro);
    if (routes.length) mk('routes', '逛法建議', routes);
    if (shops.length) mk('shops', '店家候選清單', shops);
    continue;
  }

  const sources = sourcesOf(bodyRaw, fm);
  chunks.push(baseChunk(p, { evidence: evidenceRows(bodyRaw), source_refs: refsOf(fm), sources, text: `${head}\n\n${cleanBody(bodyRaw)}` }));
}

for (const c of chunks) { if (!c.evidence?.length) delete c.evidence; if (!c.source_refs?.length) delete c.source_refs; if (!c.sources?.length) delete c.sources; }

const out = { format_version: 1, built: new Date().toISOString().slice(0, 10), wiki: 'travel-spots-dataset/wiki', count: chunks.length, chunks };
mkdirSync(root + 'data/rag', { recursive: true });
writeFileSync(OUT, JSON.stringify(out) + '\n');

const byType = {};
for (const c of chunks) byType[c.type] = (byType[c.type] || 0) + 1;
const size = Buffer.byteLength(JSON.stringify(out)) / 1024;
console.log(`已產生 data/rag/chunks.json：${chunks.length} 個 chunk，${size.toFixed(0)} KB`);
console.log(Object.entries(byType).map(([k, v]) => `${k} ${v}`).join('、'));
