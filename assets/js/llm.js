// 瀏覽器直接呼叫 Groq（沒有後端）。金鑰由使用者在設定頁貼上，只存在這個瀏覽器。
// 失敗時丟出 LlmError，stage 說明停在哪一步；訊息一律遮蔽金鑰；不自動重試。
import { getKey } from './store.js';

export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const MODEL = 'openai/gpt-oss-120b';

export const STAGES = {
  key: '檢查金鑰', network: '連線到 Groq', http: 'Groq 回應', empty: '讀取 AI 回應',
  parse: '解析 JSON', validate: '檢查格式', template: '讀取 Prompt 模板',
};

export class LlmError extends Error {
  constructor(stage, message, details = []) {
    super(message);
    this.stage = stage;
    this.details = details; // 額外說明（例如格式錯誤清單）
  }
}

export function maskKey(text, key = getKey()) {
  let s = String(text ?? '');
  if (key) s = s.split(key).join('[金鑰已遮蔽]');
  return s.replace(/gsk_[A-Za-z0-9]{6,}/g, '[金鑰已遮蔽]');
}

// 畫面用：只顯示開頭與最後 4 碼
export const keyHint = (k) => (k ? `${k.slice(0, 4)}••••${k.slice(-4)}` : '');

function httpMessage(status, code) {
  if (code === 'json_validate_failed') return 'AI 回傳的不是合法的 JSON，再試一次通常就會好。';
  if (status === 401) return '金鑰無效或已被刪除，請到「設定」頁重新貼上。';
  if (status === 403) return 'Groq 拒絕這個請求（金鑰權限或帳號狀態），請到 Groq 後台確認。';
  if (status === 404) return `找不到模型 ${MODEL}，可能已下架，請告訴開發者。`;
  if (status === 413) return '這次送出的內容太長了，縮短你的想法再試。';
  if (status === 429) return '額度或每分鐘次數用完了，等一下再試，或到 Groq 後台看額度。';
  if (status >= 500) return 'Groq 服務暫時有問題，等一下再試。';
  return `Groq 拒絕了這次請求（HTTP ${status}）。`;
}

// 回傳 AI 的文字內容。json=true 時要求 Groq 只回傳 JSON 物件。
export async function chat(messages, { key = getKey(), json = true, maxTokens = 3000, temperature = 0.4 } = {}) {
  key = String(key || '').trim();
  if (!key) throw new LlmError('key', '還沒設定 Groq 金鑰，先到「設定」頁貼上你的金鑰。');
  const body = {
    model: MODEL, messages, temperature, reasoning_effort: 'low', max_completion_tokens: maxTokens,
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  };
  let res;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new LlmError('network', '連不到 Groq：可能是網路斷了，或瀏覽器擋住連線。', [maskKey(e.message, key)]);
  }
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = JSON.parse(text); } catch { /* 下面處理 */ }
  if (!res.ok) {
    const err = data && data.error ? data.error : {};
    const e = new LlmError('http', httpMessage(res.status, err.code), [maskKey(err.message || text.slice(0, 300), key)]);
    e.status = res.status; // 呼叫端用來分辨「金鑰壞了」和「額度用完」
    throw e;
  }
  const content = data?.choices?.[0]?.message?.content;
  if (!content || !String(content).trim()) {
    const why = data?.choices?.[0]?.finish_reason === 'length' ? '（回應太長被截斷）' : '';
    throw new LlmError('empty', `AI 這次沒有回傳內容${why}，再試一次。`);
  }
  return String(content);
}

// 讀 prompts/<name>.md，把 {變數} 換成值；沒提供的變數保留原樣
export async function loadPrompt(name, vars = {}) {
  let tpl;
  try {
    const r = await fetch(new URL(`../../prompts/${name}.md`, import.meta.url));
    if (!r.ok) throw new Error(String(r.status));
    tpl = await r.text();
  } catch {
    throw new LlmError('template', `讀不到 prompts/${name}.md，請用 python -m http.server 8000 開網站。`);
  }
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
