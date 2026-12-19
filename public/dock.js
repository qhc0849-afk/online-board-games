// dock.js —— 右下角悬浮窗协调：音乐 / AI 聊天两个窗口只能同时开一个，
// 弹出/收起带丝滑动画（CSS .dock-panel 的 popIn/popOut）。
// 点窗口外空白处自动收起（2026-12-19 用户要求）。

const panels = new Map(); // name -> { el, onClose }

let outsideWired = false;
export function registerDockPanel(name, el, onClose) {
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
