// 很小的 ZIP 讀寫（不用外部函式庫）：壓縮用瀏覽器與 Node 都內建的 CompressionStream('deflate-raw')。
// 只支援這個專案需要的：幾個檔案、不加密、不分卷。讀的時候會檢查 CRC、檔名、大小上限，壞掉或可疑的 ZIP 直接拒絕。

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
const deflate = (b) => pipe(b, new CompressionStream('deflate-raw'));
const inflate = (b) => pipe(b, new DecompressionStream('deflate-raw'));

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

// files：[{ name, data: Uint8Array }] → ZIP 的 Uint8Array（檔名用 UTF-8，旗標第 11 位元）
export async function zipFiles(files, date = new Date()) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const locals = []; const centrals = []; let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const comp = await deflate(f.data);
    const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 8, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, comp.length, true); lh.setUint32(22, f.data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 8, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, comp.length, true); ch.setUint32(24, f.data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    locals.push(new Uint8Array(lh.buffer), name, comp);
    centrals.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return concat([...locals, ...centrals, new Uint8Array(end.buffer)]);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}

export const LIMITS = { files: 20, totalBytes: 30 * 1024 * 1024 };

// ZIP 的 Uint8Array → Map(檔名 → Uint8Array)。資料夾、__MACOSX、隱藏檔略過；檔名有 .. 或開頭是 / 的整包拒絕
export async function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('這不是 ZIP 檔（找不到 ZIP 結尾）。');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  if (count > LIMITS.files) throw new Error(`ZIP 裡的檔案太多（${count} 個），不像是這個網站的資料庫。`);
  const out = new Map(); let total = 0;
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 的目錄壞掉了。');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = (flags & 0x0800 ? dec : new TextDecoder('utf-8')).decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (flags & 1) throw new Error('ZIP 有加密，不支援。');
    // 先檢查不安全的檔名，再略過隱藏檔（不然「../config.json」會被當成隱藏檔默默略過）
    if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) throw new Error(`ZIP 裡有不安全的檔名：${name}`);
    if (name.endsWith('/') || name.split('/').some((s) => s.startsWith('.') || s === '__MACOSX')) continue;
    total += usize;
    if (total > LIMITS.totalBytes) throw new Error('ZIP 解開後太大，不像是這個網站的資料庫。');
    if (v.getUint32(local, true) !== 0x04034b50) throw new Error(`ZIP 裡的 ${name} 壞掉了。`);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) {
      // 解壓縮失敗時瀏覽器丟出的錯誤常常沒有文字，換成看得懂的說明
      try { data = await inflate(raw); } catch { throw new Error(`${name} 解壓縮失敗，檔案可能損毀。`); }
    }
    else throw new Error(`${name} 用了不支援的壓縮方式（${method}）。`);
    if (data.length !== usize || crc32(data) !== crc) throw new Error(`${name} 的內容和 ZIP 記錄的不一致（檔案可能損毀）。`);
    // 使用者常把檔案放在資料夾裡再壓縮，所以只看檔名；同名檔出現兩次就拒絕，免得不知道該用哪個
    const base = name.split('/').pop();
    if (out.has(base)) throw new Error(`ZIP 裡有兩個 ${base}，不知道該用哪一個。`);
    out.set(base, data);
  }
  return out;
}
