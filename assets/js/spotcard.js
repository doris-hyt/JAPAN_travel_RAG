// AI 呼叫 ①：景點卡。輸入景點名稱與使用者的想法 → Groq → 解析 → schema.js 檢查。
// 通過才回傳草稿（格式見 schema.js 的 DRAFT_KEYS）；附近景點的距離由計畫頁的 geo.js 驗證。
import { chat, loadPrompt, LlmError } from './llm.js';
import { parseJsonLoose, validateAiDraft, AI_ERRORS, normalizeRegion, storeDetailWarning } from './schema.js';

export const MAX_NAME = 40;
export const MAX_NOTE = 500;

// exclude：使用者已經收藏的景點名稱，請 AI 附近推薦不要再列（程式在畫面上也會再標一次「已在景點收藏」）
export const MAX_EXCLUDE = 40;
// 表單的「類型」選項（顯示文字 → 附近推薦的類別）；餐廳在附近推薦裡叫「美食」
export const KINDS = [['景點', '景點'], ['餐廳', '美食'], ['咖啡廳甜點', '咖啡廳甜點'], ['購物', '購物'], ['娛樂', '娛樂'], ['活動', '活動']];
export const REGION_PATTERN = '.+[,，、・].+';   // 國家,城市，例如 日本,小樽（存起來會統一成 日本・小樽）
export async function generateSpotCard({ name, note = '', exclude = [], region: rawRegion = '', kind = '景點' }) {
  const region = normalizeRegion(rawRegion);
  const system = await loadPrompt('spot-card');
  const ex = [...new Set(exclude)].filter((x) => x && x !== name).slice(0, MAX_EXCLUDE);
  const kindLabel = (KINDS.find((k) => k[1] === kind) || KINDS[0])[0];
  const user = `地區：${region}
類型：${kindLabel}
景點或活動：${name}\n我的想法：${note.trim() || '（沒有）'}`
    + (ex.length ? `\n已經收藏的地方（附近推薦不要再列這些，改推薦其他的）：${ex.join('、')}` : '');
  const text = await chat([{ role: 'system', content: system }, { role: 'user', content: user }]);
  const draft = checkDraftText(text, { selfCategory: kind });
  // 地區與類型是使用者填的，以使用者為準（AI 沒有網路，會猜錯城市）
  draft.region = region.slice(0, 30);
  draft.type = kind === '活動' ? 'activity' : 'place';
  return draft;
}

// 範例資料與 AI 回應走同一條檢查
export function checkDraftText(text, opts = {}) {
  let draft;
  try { draft = parseJsonLoose(text); } catch (e) { throw new LlmError('parse', 'AI 回傳的內容不是正確的 JSON。', [e.message]); }
  const errs = validateAiDraft(draft, opts);
  if (errs.length === 1 && AI_ERRORS[errs[0]]) throw new LlmError('validate', AI_ERRORS[errs[0]]);
  if (errs.length) throw new LlmError('validate', 'AI 回傳的景點介紹格式不合格，這次先不顯示。', errs);
  const warn = storeDetailWarning(draft, opts);   // 只警告：預覽上標出來，不退回
  if (warn.length) draft.storeWarnings = warn;
  return draft;
}
