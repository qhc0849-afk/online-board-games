// dock.js —— 右下角悬浮窗协调：音乐 / AI 聊天两个窗口只能同时开一个，
// 弹出/收起带丝滑动画（CSS .dock-panel 的 popIn/popOut）。
// 点窗口外空白处自动收起（2026-12-19 用户要求）。
// 悬浮按钮与面板的半透明玻璃底（约 50% 不透明 + 毛玻璃 + 亮字阴影）
// 由本文件注入 style 覆盖 style.css（不改 style.css），注入幂等；
// 音乐/聊天各自的内部元素样式由 music.js / ai-chat.js 分别注入。

const panels = new Map(); // name -> { el, onClose }

const DOCK_GLASS_STYLE_ID = 'obg-dock-glass-style';
function injectDockGlassStyle() {
  if (document.getElementById(DOCK_GLASS_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DOCK_GLASS_STYLE_ID;
  style.textContent = `
    body .music-fab, body .ai-fab {
      backdrop-filter: blur(12px) saturate(1.3);
      -webkit-backdrop-filter: blur(12px) saturate(1.3);
    }
    body .music-fab {
      background: rgba(42, 32, 19, 0.5);
      color: #ffe9b8;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.95), 0 0 8px rgba(0, 0, 0, 0.7);
    }
    /* 棋天大圣入口提亮（2026-12-19 用户反馈太暗）：接近实心的亮金底 +
       深棕粗字 + 外发光，与音乐半透明玻璃区分开，常态就看得清 */
    body .ai-fab {
      background: linear-gradient(180deg, rgba(255, 220, 150, 0.96), rgba(240, 194, 104, 0.94) 55%, rgba(222, 172, 84, 0.94));
      color: #2a1c04;
      font-weight: 800;
      border: 1px solid rgba(255, 238, 196, 0.95);
      text-shadow: 0 1px 0 rgba(255, 250, 230, 0.8);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.55), 0 0 18px rgba(240, 194, 104, 0.45),
        inset 0 1px 0 rgba(255, 255, 255, 0.75);
      transition: transform 0.18s ease, filter 0.18s ease, box-shadow 0.18s ease;
    }
    body .ai-fab:hover {
      filter: brightness(1.08);
      transform: translateY(-2px);
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.55), 0 0 26px rgba(240, 194, 104, 0.65),
        inset 0 1px 0 rgba(255, 255, 255, 0.85);
    }
    body .ai-fab:active { transform: translateY(0) scale(0.97); }
    body .music-panel, body .ai-panel {
      background: rgba(32, 24, 13, 0.5);
      color: #fff6e0;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
      backdrop-filter: blur(14px) saturate(1.3);
      -webkit-backdrop-filter: blur(14px) saturate(1.3);
    }
    body .dock-panel .btn.ghost {
      background: rgba(28, 21, 10, 0.4);
      color: #ffe9b8;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .dock-panel .btn.primary {
      background: linear-gradient(180deg, rgba(240, 194, 104, 0.72), rgba(212, 162, 78, 0.66));
      color: #241a05;
      text-shadow: 0 1px 2px rgba(255, 246, 224, 0.55);
    }
  `;
  document.head.appendChild(style);
}

let outsideWired = false;
export function registerDockPanel(name, el, onClose) {
  injectDockGlassStyle();
  panels.set(name, { el, onClose });
  if (!outsideWired) {
    outsideWired = true;
    // 点界面外空白处收起：pointerdown 阶段判断，点在面板内、两个悬浮按钮
    // 或灵动岛上都不收（按钮自己的 click 负责开关，避免先收后开打架）。
    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.dock-panel, .music-fab, .ai-fab, .music-island')) return;
      for (const [n, p] of panels) {
        if (!p.el.hidden) closeDockPanel(n);
      }
    });
  }
}

export function showDockPanel(el) {
  el.classList.remove('pop-out');
  el.hidden = false;
  // 重启动画
  el.classList.remove('pop-in');
  void el.offsetWidth;
  el.classList.add('pop-in');
}

export function hideDockPanel(el) {
  if (el.hidden) return;
  el.classList.remove('pop-in');
  el.classList.add('pop-out');
  setTimeout(() => {
    el.hidden = true;
    el.classList.remove('pop-out');
  }, 190);
}

/** 打开某个窗口（自动关掉另一个）；返回是否已打开。 */
export function openDockPanel(name) {
  for (const [n, p] of panels) {
    if (n !== name && !p.el.hidden) {
      hideDockPanel(p.el);
      if (p.onClose) p.onClose();
    }
  }
  const target = panels.get(name);
  if (target) showDockPanel(target.el);
}

export function closeDockPanel(name) {
  const target = panels.get(name);
  if (target && !target.el.hidden) {
    hideDockPanel(target.el);
    if (target.onClose) target.onClose();
  }
}

export function toggleDockPanel(name) {
  const target = panels.get(name);
  if (!target) return false;
  if (target.el.hidden) { openDockPanel(name); return true; }
  closeDockPanel(name);
  return false;
}

export function isDockPanelOpen(name) {
  const target = panels.get(name);
  return !!target && !target.el.hidden;
}
