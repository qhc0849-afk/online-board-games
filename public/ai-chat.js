// ai-chat.js —— AI 悬浮窗：与“棋”天大圣聊天。
// 主界面和对局中右下角都有悬浮按钮，点开聊天面板（可收起）。
// 只调自家 POST /api/ai/chat，请求体 { messages: [{ role, content }] }，
// 带上最近若干轮上下文；系统人设由后端注入，前端不写人设、不发越权指令。
// 与音乐窗口互斥、弹出动画统一走 dock.js。
// 面板/按钮半透明玻璃底由 dock.js + 本文件注入 style 实现（不改 style.css）。
// 界面文案走 i18n.js 的 t(key)，语言切换时重渲染（字典由主代理维护）。

import { registerDockPanel, openDockPanel, closeDockPanel } from './dock.js?v=20261219c';
import { t, onLangChange, getLang } from './i18n.js?v=20270102m';

// 带占位符的文案：字典里写 {s} / {msg}，t(key, vars) 负责替换
function tf(key, vars) { return t(key, vars); }

const CHAT_URL = '/api/ai/chat';
const MAX_CONTEXT_MESSAGES = 12; // 最近 6 轮（user+assistant 成对）
const FIRST_RESPONSE_TIP_MS = 19000; // 后端首响可能约 19s：到点仍无响应要给等待提示
const TIMEOUT_MS = 90000; // 90s 无响应算超时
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
let panelOpen = false;
let greetingEl = null; // 无历史时的招呼语气泡（不存本地，语言切换时可重渲染）
let statusState = null; // { key, vars } 当前状态文案，语言切换时按新语言重渲染

// ---- 面板内部半透明样式（注入 style 覆盖 style.css，幂等；外壳底色在 dock.js）----
const AI_GLASS_STYLE_ID = 'obg-ai-glass-style';
function injectAiGlassStyle() {
  if (document.getElementById(AI_GLASS_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = AI_GLASS_STYLE_ID;
  style.textContent = `
    body .ai-panel .ai-panel-head { border-bottom-color: rgba(212, 162, 78, 0.3); }
    body .ai-panel .ai-panel-title { color: #f0c268; }
    body .ai-panel .ai-msg {
      background: rgba(28, 21, 10, 0.45); color: #fff6e0;
      border-color: rgba(212, 162, 78, 0.3);
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .ai-panel .ai-msg.mine {
      background: rgba(74, 52, 19, 0.55); border-color: rgba(169, 124, 46, 0.55);
    }
    body .ai-panel .ai-status { color: #e8d5ae; }
    body .ai-panel .ai-input {
      background: rgba(20, 14, 6, 0.5); color: #fff6e0;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .ai-panel .ai-input::placeholder { color: #d8c9a3; }
  `;
  document.head.appendChild(style);
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function buildDom() {
  const fab = el('button', 'ai-fab', t('chat.fab'));
  fab.id = 'ai-chat-fab';
  fab.type = 'button';
  fab.title = t('chat.fabTitle');
  fab.setAttribute('aria-label', t('chat.fabAria'));

  const panel = el('div', 'ai-panel');
  panel.id = 'ai-chat-panel';
  panel.hidden = true;

  const head = el('div', 'ai-panel-head');
  const titleEl = el('span', 'ai-panel-title', t('chat.title'));
  head.appendChild(titleEl);
  const clearBtn = el('button', 'btn small ghost ai-clear', t('chat.clearHistory'));
  clearBtn.type = 'button';
  clearBtn.title = t('chat.clearHistoryTitle');
  head.appendChild(clearBtn);
  const collapseBtn = el('button', 'btn small ghost ai-collapse', t('chat.collapse'));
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
  input.placeholder = t('chat.inputPlaceholder');
  input.autocomplete = 'off';
  const sendBtn = el('button', 'btn primary small ai-send', t('chat.send'));
  sendBtn.id = 'ai-chat-send';
  sendBtn.type = 'button';
  inputRow.appendChild(input);
  inputRow.appendChild(sendBtn);
  panel.appendChild(inputRow);

  document.body.appendChild(fab);
  document.body.appendChild(panel);
  return { fab, panel, log, status, input, sendBtn, collapseBtn, clearBtn, titleEl };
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
  greetingEl = addMsg('assistant', t('chat.greeting'));
}

function addMsg(role, text) {
  const div = el('div', 'ai-msg ' + (role === 'user' ? 'mine' : 'ai'));
  div.textContent = text;
  els.log.appendChild(div);
  els.log.scrollTop = els.log.scrollHeight;
  return div;
}

// status 一律传 i18n key（+占位符 vars），空 key 清空；语言切换时可重渲染
function setStatus(key, vars) {
  statusState = key ? { key, vars } : null;
  if (els) els.status.textContent = key ? tf(key, vars) : '';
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
  setStatus('chat.thinking');
  const startedAt = Date.now();
  // 计时显示：让用户知道已经等了多久
  thinkElapsedId = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    setStatus('chat.thinkingWaited', { s });
  }, 1000);
  // 后端首响可能约 19s：到点仍无响应，提示“首响较慢请稍等”
  thinkTimerId = setTimeout(() => {
    setStatus('chat.slowFirstResponse');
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
      addMsg('assistant', t('chat.notConfigured'));
      return;
    }
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || ('HTTP ' + res.status);
      addMsg('assistant', tf('chat.noResponse', { msg }));
      return;
    }
    // 兼容几种常见返回形状：{ reply } / { message } / OpenAI 式 { choices[0].message.content }
    const reply = (data && (data.reply || data.message))
      || (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content)
      || '';
    if (!String(reply).trim()) {
      addMsg('assistant', t('chat.emptyReply'));
      return;
    }
    history.push({ role: 'assistant', content: String(reply) });
    addMsg('assistant', String(reply));
    saveHistory();
  } catch (e) {
    if (e && e.name === 'AbortError') {
      addMsg('assistant', t('chat.timeout'));
    } else {
      addMsg('assistant', t('chat.networkError'));
    }
  } finally {
    setThinking(false);
  }
}

function togglePanel(force) {
  const show = force !== undefined ? force : els.panel.hidden;
  panelOpen = show;
  if (show) openDockPanel('ai-chat'); // 会自动关掉音乐窗
  else closeDockPanel('ai-chat');
  els.fab.textContent = show ? t('chat.fabClose') : t('chat.fab');
  if (show) els.input.focus();
}

// 静态文案统一在这里刷：初始化与语言切换共用（历史对话内容不翻译）
function applyChatTexts() {
  if (!els) return;
  void getLang(); // 当前语言由 i18n 内部决定 t() 结果，这里无需分支
  els.fab.textContent = panelOpen ? t('chat.fabClose') : t('chat.fab');
  els.fab.title = t('chat.fabTitle');
  els.fab.setAttribute('aria-label', t('chat.fabAria'));
  els.titleEl.textContent = t('chat.title');
  els.clearBtn.textContent = t('chat.clearHistory');
  els.clearBtn.title = t('chat.clearHistoryTitle');
  els.collapseBtn.textContent = t('chat.collapse');
  els.input.placeholder = t('chat.inputPlaceholder');
  els.sendBtn.textContent = t('chat.send');
  if (greetingEl) greetingEl.textContent = t('chat.greeting');
  if (statusState) els.status.textContent = tf(statusState.key, statusState.vars);
}

export function initAiChat() {
  if (initialized) return;
  initialized = true;
  injectAiGlassStyle();
  els = buildDom();
  els.panel.classList.add('dock-panel');
  registerDockPanel('ai-chat', els.panel, () => {
    panelOpen = false;
    els.fab.textContent = t('chat.fab');
  });
  applyChatTexts();
  onLangChange(applyChatTexts);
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
    greetingEl = addMsg('assistant', t('chat.greeting'));
  }
}
