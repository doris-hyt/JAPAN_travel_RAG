// 查證後的對應檢查（npm run collect:check -- 檔案.csv）：/spot-verify 寫完收藏庫、跑完 npm run rag 之後用。
// 讀網站「景點收藏」匯出的 CSV，拿每一列（id、名稱、查詢用名稱）跟新的檢索索引比對，
// 用的是和網站完全相同的對應規則（assets/js/collect.js 的 dbChunkFor：先比 site_ids，再比名稱）。
// 列出「網站會顯示已查證」與「還是待查證」的景點；有對不上的就回傳失敗，提醒把 id 寫進景點頁的 site_ids。
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dbChunkFor } from '../assets/js/collect.js';

// CSV 解析（只處理網站匯出的格式：逗號分隔、雙引號包住含逗號或換行的欄位、"" 代表一個 "）
export function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some((c) => c !== '')) rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// CSV 一列 → dbChunkFor 要的形狀（id、名稱、地圖名稱、查詢名稱）
export const rowToPlan = (r) => ({ id: r.id, title: r['名稱'], center: { name: r['名稱'], query: r['查詢用名稱'] } });

export function checkRows(index, rows) {
  return rows.map((r) => {
    const c = dbChunkFor(index, rowToPlan(r));
    const how = !c ? null : (c.site_ids || []).includes(r.id) ? 'id' : '名稱';
    return { row: r, chunk: c, how };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) { console.error('用法：npm run collect:check -- 我的收藏.csv'); process.exit(1); }
  const rows = parseCsv(readFileSync(file, 'utf8'));
  const index = { chunks: JSON.parse(readFileSync(new URL('../data/rag/chunks.json', import.meta.url), 'utf8')).chunks };
  const res = checkRows(index, rows);
  const ok = res.filter((x) => x.chunk), miss = res.filter((x) => !x.chunk);
  console.log(`讀到 ${rows.length} 個收藏，對照 data/rag/chunks.json（${index.chunks.length} 個片段）`);
  for (const x of ok) console.log(`  ✓ ${x.row['名稱']} → ${x.chunk.title}（${x.chunk.page}，用${x.how}對上）`);
  for (const x of miss) console.log(`  ✗ ${x.row['名稱']}：網站還會顯示「待查證」（id ${x.row.id}）`);
  if (miss.length) {
    console.log(`\n${miss.length} 個對不上。寫進收藏庫的話，把 id 加進那一頁的 site_ids（例如 site_ids: ["${miss[0].row.id}"]），再跑 npm run rag；沒寫進收藏庫（查不到）的就照實回報。`);
    process.exitCode = 1;
  } else console.log('\n全部對得上：網站重新整理後都會顯示「已查證」。');
}
