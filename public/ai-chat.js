// ai-chat.js —— AI 悬浮窗：与“棋”天大圣聊天。
// 主界面和对局中右下角都有悬浮按钮，点开聊天面板（可收起）。
// 只调自家 POST /api/ai/chat，请求体 { messages: [{ role, content }] }，
// 带上最近若干轮上下文；系统人设由后端注入，前端不写人设、不发越权指令。
// 与音乐窗口互斥、弹出动画统一走 dock.js。

import { registerDockPanel, openDockPanel, closeDockPanel } from './dock.js';

const CHAT_URL = '/api/ai/chat';
const MAX_CONTEXT_MESSAGES = 12; // 最近 6 轮（user+assistant 成对）
const FIRST_RESPONSE_TIP_MS = 19000; // 后端首响可能约 19s：到点仍无响应要给等待提示
const TIMEOUT_MS = 90000; // 90s 无响应算超时
const NOT_CONFIGURED_TEXT = 'AI 聊天尚未配置，请联系站长在 Cloudflare 后台添加密钥后使用';
const HISTORY_KEY = 'obg_ai_chat_history_v1'; // 对话记录存在本地浏览器（localStorage）
const MAX_SAVED_MESSAGES = 100; // 本地最多保留 100 条

let initialized = false;
let history = []; // [{ role: 'user' | 'assistant', content }]
let thinking = false;
let thinkTimerId = null;
let timeoutTimerId = null;
let thinkElapsedId = null;
let aborter = null;
let els = null;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function buildDom() {
  const fab = el('button', 'ai-fab', '♞ 聊天');
  fab.id = 'ai-chat-fab';
  fab.type = 'button';
  fab.title = '与“棋”天大圣聊天';
  fab.setAttribute('aria-label', '打开 AI 聊天');

  const panel = el('div', 'ai-panel');
  panel.id = 'ai-chat-panel';
  panel.hidden = true;

  const head = el('div', 'ai-panel-head');
  head.appendChild(el('span', 'ai-panel-title', '♞ “棋”天大圣'));
  const clearBtn = el('button', 'btn small ghost ai-clear', '清空记录');
  clearBtn.type = 'button';
  clearBtn.title = '清除本地保存的对话记录';
  head.appendChild(clearBtn);
  const collapseBtn = el('button', 'btn small ghost ai-collapse', '收起');
  collapseBtn.type = 'button';
  head.appendChild(collapseBtn);
  panel.appendChild(head);

  const log = el('div', 'ai-log');
  log.id = 'ai-chat-log';
  panel.appendChild(log);

  const status = el('div', 'ai-status muted');
  status.id = 'ai-chat-status';
  panel.appendChild(status);

  const inputRow = el('div', 'ai-input-row');
  const input = el('input', 'ai-input');
  input.id = 'ai-chat-input';
  input.maxLength = 500;
  input.placeholder = '问问棋天大圣：下法、复盘、棋理…';
  input.autocomplete = 'off';
  const sendBtn = el('button', 'btn primary small ai-send', '发送');
  sendBtn.id = 'ai-chat-send';
  sendBtn.type = 'button';
  inputRow.appendChild(input);
  inputRow.appendChild(sendBtn);
  panel.appendChild(inputRow);

  document.body.appendChild(fab);
  document.body.appendChild(panel);
  return { fab, panel, log, status, input, sendBtn, collapseBtn, clearBtn };
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((m) => m && (m.role === 'user' || m.role === 'assistant')
      && typeof m.content === 'string' && m.content.length > 0);
  } catch (e) { return []; }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-MAX_SAVED_MESSAGES)));
  } catch (e) { /* 存储满或被禁时静默跳过，不影响聊天 */ }
}

function clearHistory() {
  history = [];
  try { localStorage.removeItem(HISTORY_KEY); } catch (e) { /* 忽略 */ }
  els.log.innerHTML = '';
  addMsg('assistant', '俺是“棋”天大圣，象棋围棋五子棋都懂，问招、复盘、讲棋理都行。');
}

function addMsg(role, text) {
  const div = el('div', 'ai-msg ' + (role === 'user' ? 'mine' : 'ai'));
  div.textContent = text;
  els.log.appendChild(div);
  els.log.scrollTop = els.log.scrollHeight;
}

function setStatus(text) {
  els.status.textContent = text || '';
}

function clearThinkTimers() {
  if (thinkTimerId) { clearTimeout(thinkTimerId); thinkTimerId = null; }
  if (timeoutTimerId) { clearTimeout(timeoutTimerId); timeoutTimerId = null; }
  if (thinkElapsedId) { clearInterval(thinkElapsedId); thinkElapsedId = null; }
}

function setThinking(on) {
  thinking = on;
  els.sendBtn.disabled = on;
  els.input.disabled = on;
  if (!on) {
    clearThinkTimers();
    setStatus('');
  }
}

async function sendMessage() {
  const text = els.input.value.trim();
  if (!text || thinking) return;
  els.input.value = '';
  history.push({ role: 'user', content: text });
  addMsg('user', text);
  saveHistory();

  setThinking(true);
  setStatus('思考中…');
  const startedAt = Date.now();
  // 计时显示：让用户知道已经等了多久
  thinkElapsedId = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    setStatus(`思考中…已等待 ${s}s`);
  }, 1000);
  // 后端首响可能约 19s：到点仍无响应，提示“首响较慢请稍等”
  thinkTimerId = setTimeout(() => {
    setStatus('后端首响较慢，请稍等…');
  }, FIRST_RESPONSE_TIP_MS);

  aborter = new AbortController();
  timeoutTimerId = setTimeout(() => {
    if (aborter) aborter.abort();
  }, TIMEOUT_MS);

  try {
    const res = await fetch(CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history.slice(-MAX_CONTEXT_MESSAGES) }),
      signal: aborter.signal,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if ((res.status === 503 && data && data.error === 'ai_not_configured')
      || res.status === 404) {
      // 503 ai_not_configured：后端代理已就绪但没配密钥；
      // 404：/api/ai/chat 路由根本不存在，后端代理未部署——都显示未配置提示，不报错白屏。
      addMsg('assistant', NOT_CONFIGURED_TEXT);
      return;
    }
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || ('HTTP ' + res.status);
      addMsg('assistant', 'AI 暂时没回应（' + msg + '），请稍后再试。');
      return;
    }
    // 兼容几种常见返回形状：{ reply } / { message } / OpenAI 式 { choices[0].message.content }
    const reply = (data && (data.reply || data.message))
      || (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content)
      || '';
    if (!String(reply).trim()) {
      addMsg('assistant', 'AI 返回了空回复，请换个问法再试。');
      return;
    }
    history.push({ role: 'assistant', content: String(reply) });
    addMsg('assistant', String(reply));
    saveHistory();
  } catch (e) {
    if (e && e.name === 'AbortError') {
      addMsg('assistant', '等待超时（超过 90s 未响应），请稍后再试。');
    } else {
      addMsg('assistant', '网络异常，AI 没回应，请检查网络后重试。');
    }
  } finally {
    setThinking(false);
  }
}

function togglePanel(force) {
  const show = force !== undefined ? force : els.panel.hidden;
  if (show) openDockPanel('ai-chat'); // 会自动关掉音乐窗
  else closeDockPanel('ai-chat');
  els.fab.textContent = show ? '✕ 关闭' : '♞ 聊天';
  if (show) els.input.focus();
}

export function initAiChat() {
  if (initialized) return;
  initialized = true;
  els = buildDom();
  els.panel.classList.add('dock-panel');
  registerDockPanel('ai-chat', els.panel, () => { els.fab.textContent = '♞ 聊天'; });
  els.fab.addEventListener('click', () => togglePanel());
  els.collapseBtn.addEventListener('click', () => togglePanel(false));
  els.clearBtn.addEventListener('click', () => { clearHistory(); });
  els.sendBtn.addEventListener('click', () => { void sendMessage(); });
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void sendMessage();
  });
  // 恢复本地保存的对话记录；没有记录时才打招呼（招呼语本身不存）
  history = loadHistory();
  if (history.length > 0) {
    for (const m of history) addMsg(m.role, m.content);
  } else {
    addMsg('assistant', '俺是“棋”天大圣，象棋围棋五子棋都懂，问招、复盘、讲棋理都行。');
  }
}
