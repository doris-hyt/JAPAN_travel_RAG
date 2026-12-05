// 把明信片畫成圖片下載（2026-11-30）：背面（橫線、你寫的字、郵票框）、正反兩面合成一張。
// wrapText 是純函式（可在 Node 測試），其餘用瀏覽器的 canvas 畫，不需要任何外部套件。
const W = 1500; const H = 1000;   // 3:2，和畫面上的卡片同比例
const PAD = 70; const LINE = 64; const FONT = 40;

// 文字換行：照換行字元分段，每一行超過 maxWidth 就折下去（中文逐字折）。measure(str) 回傳字串寬度
export function wrapText(text, measure, maxWidth) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const ch of para) {
      if (line && measure(line + ch) > maxWidth) { out.push(line); line = ch; } else line += ch;
    }
    out.push(line);
  }
  return out;
}

const loadImage = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error(`讀不到圖片 ${src}`)); im.src = src; });
const toBlob = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('產生圖片失敗'))), 'image/png'));

// 圖片填滿整個框（和畫面上的 object-fit: cover 一樣）
function drawCover(ctx, im, x, y, w, h) {
  const s = Math.max(w / im.width, h / im.height);
  const sw = w / s; const sh = h / s;
  ctx.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, y, w, h);
}

// 背面畫在 ctx 的 (x, y)，大小 W×H
async function drawBack(ctx, x, y, text, stampSrc) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#fffdf6'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#b99d6f'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, W - 4, H - 4);
  // 橫線
  ctx.strokeStyle = '#d9c9a8'; ctx.lineWidth = 2;
  const sideX = W - 330;
  for (let ly = PAD + LINE; ly < H - PAD / 2; ly += LINE) { ctx.beginPath(); ctx.moveTo(PAD, ly); ctx.lineTo(sideX - 40, ly); ctx.stroke(); }
  // 中間的直線與右邊的郵票框
  ctx.beginPath(); ctx.moveTo(sideX, PAD); ctx.lineTo(sideX, H - PAD); ctx.stroke();
  ctx.setLineDash([14, 10]); ctx.strokeStyle = '#b99d6f'; ctx.lineWidth = 4;
  ctx.strokeRect(W - PAD - 190, PAD, 190, 190); ctx.setLineDash([]);
  try { const st = await loadImage(stampSrc); drawCover(ctx, st, W - PAD - 190 + 12, PAD + 12, 166, 166); } catch { /* 郵票圖讀不到就留空框 */ }
  // 寫的字：每行落在橫線上
  try { await document.fonts.load(`${FONT}px Huninn`); } catch { /* 字型載不到就用預設字型 */ }
  ctx.font = `${FONT}px Huninn, "Noto Sans TC", sans-serif`; ctx.fillStyle = '#4a3426'; ctx.textBaseline = 'alphabetic';
  const lines = wrapText(text, (s) => ctx.measureText(s).width, sideX - 40 - PAD - 10);
  const maxLines = Math.floor((H - PAD * 1.5 - LINE) / LINE);
  lines.slice(0, maxLines).forEach((l, i) => ctx.fillText(l, PAD + 6, PAD + LINE * (i + 1) - 14));
  ctx.restore();
}

// 回傳 PNG Blob。which：'back'＝背面、'both'＝正面在上、背面在下的一張長圖
export async function postcardImage({ frontSrc, text, stampSrc, which }) {
  const both = which === 'both';
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = both ? H * 2 + 40 : H;
  const ctx = canvas.getContext('2d');
  if (both) {
    ctx.fillStyle = '#f8eed7'; ctx.fillRect(0, 0, W, canvas.height);
    drawCover(ctx, await loadImage(frontSrc), 0, 0, W, H);
  }
  await drawBack(ctx, 0, both ? H + 40 : 0, text, stampSrc);
  return toBlob(canvas);
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
