// piano-waterfall.js —— 网页钢琴「瀑布流」视图（2027-01-02 新增）。
// 纵向音符块从上落下到键盘判定线：右手蓝、左手绿，块长=时值，
// 块上指法数字（按手位推算，非原谱指法）、左侧和弦标记随播放滚动、
// 背景小节/拍网格、底部键盘同步亮键（C4 标记）。布局与配色参照
// 用户提供的参考截图，原创实现，不复制任何第三方代码/素材/商标。
//
// 播放不自建调度器：复用 piano.js 示范演奏的音频时钟 lookahead
// 调度（host.getBeat 与发声同一时间轴），音块底边到达判定线的
// 拍位 = start+timing，与 noteOn 排入音频时钟的时刻严格一致；
// 暂停/拖动/跳转/变速/换手都走 host 的既有路径取消已调度音符。
//
// 本文件前半是纯逻辑（指法推算/可视窗二分/和弦与小节定位/键盘
// 几何），供 test/piano.test.js 单测；后半是 Canvas 视图控制器。
// 性能：只绘可视窗音符（二分查找窗口）、扁平填充零 shadowBlur
// 零逐帧渐变、几何/字体缓存、DPR 封顶 1.5、布局只在 resize 时读。

/* ================= 纯逻辑 ================= */

const BLACK_PC = new Set([1, 3, 6, 8, 10]);
export const isBlackKey = (midi) => BLACK_PC.has(((midi % 12) + 12) % 12);

// 瀑布流键盘音域：完整 88 键 A0–C8（52 个白键），与参考卷帘
// 一致——裁切音域会让同一音的横向位置整体偏移（2027-01-02 对照
// 截图确认：他们 52 白键/21.2px，我们原 48 白键/35px）。
export const WF_RANGE = { lo: 21, hi: 108 };

// 显示块长（Played 形态，分角色）：参考卷帘的块高是演奏门控，
// 不是谱面时值的统一拉长——旋律八分约 0.85 拍，内声部/高 damp
// 八分约 0.38 拍（尾声 113+ 稀疏段 0.26），同音重复 ostinato
// （81 高 damp、82–88 顶声部和弦组、122–128 十六/三十二分）
// 是 0.07 拍细线（参考 2–4px，指法悬在线上方），左手四分重复
// 和弦约 0.55 拍短块列，长音不变。旧版把所有 dur<1 拉到
// 0.95–1.15 拍，八分比四分还长、同音裁剪后叠成粗虚线柱
// （2027-01-02 三图对照根因；同日 356 拍后审计再细化分角色
// 块长与指法锁定）。发声/gate 不受影响，键盘亮键仍按 gate。
export function displayDur(dur) {
  return dur < 1 ? Math.min(1.15, Math.max(0.95, dur * 2.2)) : dur;
}

export const WF_BLOCK_W = { white: 0.82, black: 0.50 }; // ×whiteW，照参考卷帘量测收窄
export const WF_THIN_DUR = 0.07; // 356拍后审计：0.13→0.07，贴参考 2–4px 细线

// 每拍像素：基准 ppb≈whiteW×3.3（钳 36–96，参考卷帘
// ppb/whiteW≈3.5），再受 fallH 约束把一屏压到约 7.6–9.5 拍
// （分屏半宽旧版下限钳 40、一屏 17.6 拍 4.4 小节）。窄高屏
// （手机）两者不可兼得时 ppb/whiteW 封顶 5，保块形不拉成
// 细长条，一屏拍数让步。
export function waterfallPpb(whiteW, fallH) {
  let ppb = Math.max(36, Math.min(96, whiteW * 3.3));
  if (fallH > 0) {
    ppb = Math.min(Math.max(ppb, fallH / 9.5), fallH / 7.6);
    ppb = Math.min(ppb, Math.max(36, whiteW * 5));
  }
  return Math.max(36, Math.min(96, ppb));
}

// 指法字号：约 11px 级（参考卷帘），不随块宽放大。
export function fingerFontSize(whiteW) {
  return Math.round(Math.max(10, Math.min(12, whiteW * 0.55)));
}

/* 分角色显示时值：返回 Map note -> { dur, thin, role }。
 * 判定顺序（先到先得，2027-01-02 356 拍后审计版）：
 * 1. thin 0.07 拍：同手同音间距 ≤0.55、连续 run≥3、dur≤0.5 的
 *    重复 run，且（damp≥0.2 或 dur≤0.25 或同起音组≥2 音）。
 *    右手 run 整组判定——96 小节 65 单/双音交替、106 小节 87
 *    内/顶交替的同音块长跳变由此统一为细线；82–88 顶声部
 *    （damp=0 但在和弦组内）与 122–128 十六/三十二分
 *    （dur≤0.25）全细线。左手逐音判定，且同起音组条款只在
 *    尾声前（bar<113）生效——113 左手重复和弦组 damp 低、
 *    dur0.5，保持 repeat-short 零细线（尾声稀疏形态），
 *    114 仅 dur0.25 的十六分本身细线。59–60 锚点无此 run，
 *    零细线不回归。
 * 2. repeat-short 0.42 拍：重复 run 不满足 thin 条件者——
 *    单音旋律重复（同起音组 1 音、damp<0.2、dur>0.25）与
 *    尾声左手重复和弦。
 * 3. repeat-chord 0.55 拍：左手 ≥3 音四分和弦、下一左手起音
 *    ≤1.05 拍（77–79 小节），或左手同音四分重复 run≥2，
 *    呈短块列不粘连成长柱。
 * 4. 高 damp（≥0.45）内声部：八分 0.38 拍（74–94 内声部；
 *    bar≥113 尾声稀疏段 0.26）、四分 0.55、更长 ×0.75。
 * 5. 旋律（右手同起音组最高音）八分延长封顶 0.85 拍
 *    （旧 1.05）；装饰音（dur<0.4）≤同手下一音间距×0.9
 *    封顶，十六分/三连音/倚音不与下一音重叠；其余短音
 *    （内声部/左手伴奏）左 0.45/右 0.38，bar≥113 一律 0.26。
 * 6. 长音不变。 */
export function classifyDisplayNotes(notes) {
  const list = notes || [];
  const hand = (n) => (n.hand === 'L' || n.hand === 'left' ? 'left' : 'right');
  const groupOf = new Map(); // hand@start -> 同起音组
  for (const n of list) {
    const k = hand(n) + '@' + n.start;
    if (!groupOf.has(k)) groupOf.set(k, []);
    groupOf.get(k).push(n);
  }
  const startsOf = { left: [], right: [] };
  for (const h of ['left', 'right']) {
    startsOf[h] = [...new Set(list.filter((n) => hand(n) === h).map((n) => n.start))]
      .sort((a, b) => a - b);
  }
  const nextStart = { left: new Map(), right: new Map() };
  for (const h of ['left', 'right']) {
    startsOf[h].forEach((s, i) => nextStart[h].set(s, startsOf[h][i + 1]));
  }
  const nextLeft = nextStart.left;

  const repeatRuns = [];
  const repeatChord = new Set();
  const byPitch = new Map();
  for (const n of list) {
    const k = hand(n) + ':' + n.midi;
    if (!byPitch.has(k)) byPitch.set(k, []);
    byPitch.get(k).push(n);
  }
  for (const arr of byPitch.values()) {
    const sorted = [...arr].sort((a, b) => a.start - b.start);
    let run = [sorted[0]];
    const flushChord = (set, minRun, ok) => {
      if (run.length >= minRun && run.every(ok)) run.forEach((n) => set.add(n));
    };
    for (let i = 1; i <= sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const gap = cur ? cur.start - prev.start : Infinity;
      if (cur && gap <= 0.55 && cur.dur <= 0.5 && prev.dur <= 0.5) {
        run.push(cur);
      } else {
        if (run.length >= 3) repeatRuns.push(run);
        run = cur ? [cur] : [];
      }
    }
    // 左手同音四分重复（80 小节一类，run≥2 且在和弦组内）
    run = [sorted[0]];
    const chordOk = (n) => hand(n) === 'left' && n.dur >= 0.9 && n.dur <= 1.1
      && (groupOf.get('left@' + n.start) || []).length >= 2;
    for (let i = 1; i <= sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const gap = cur ? cur.start - prev.start : Infinity;
      if (cur && gap >= 0.9 && gap <= 1.1 && chordOk(cur) && chordOk(prev)) {
        run.push(cur);
      } else {
        flushChord(repeatChord, 2, chordOk);
        run = cur ? [cur] : [];
      }
    }
  }
  for (const n of list) {
    if (hand(n) !== 'left' || n.dur < 0.9 || n.dur > 1.1) continue;
    const g = groupOf.get('left@' + n.start) || [];
    const gap = (nextLeft.get(n.start) ?? Infinity) - n.start;
    if (g.length >= 3 && gap <= 1.05) repeatChord.add(n);
  }

  // thin / repeat-short 分流：右手 run 整组、左手逐音（见上注）
  const thinSet = new Set();
  const repeatShortSet = new Set();
  // 尾声（bar>=113）稀疏重复和弦是分段柱块非细线（项目3卷帘形态），
  // damp 条款只在尾声前生效；十六/三十二分（dur<=0.25）仍细线。
  const thinQual = (n) => ((n.damp ?? 0) >= 0.2 && (n.bar ?? 0) < 113) || n.dur <= 0.25
    || ((groupOf.get(hand(n) + '@' + n.start) || []).length >= 2 && (n.bar ?? 0) < 113);
  for (const run of repeatRuns) {
    if (hand(run[0]) === 'right' && run.some(thinQual)) {
      run.forEach((n) => thinSet.add(n));
    } else {
      run.forEach((n) => (thinQual(n) ? thinSet : repeatShortSet).add(n));
    }
  }

  const out = new Map();
  for (const n of list) {
    const damp = n.damp ?? 0;
    let dur; let role; let thin = false;
    if (thinSet.has(n)) {
      dur = WF_THIN_DUR; role = 'thin'; thin = true;
    } else if (repeatShortSet.has(n)) {
      dur = 0.42; role = 'repeat-short';
    } else if (repeatChord.has(n)) {
      dur = 0.55; role = 'repeat-chord';
    } else if (damp >= 0.45 && n.dur <= 0.5) {
      dur = (n.bar ?? 0) >= 113 ? 0.26 : 0.38; role = 'inner-short';
    } else if (damp >= 0.45 && n.dur <= 1) {
      dur = 0.55; role = 'inner-short';
    } else if (damp >= 0.45) {
      dur = Math.max(0.8, n.dur * 0.75); role = 'inner-long';
    } else if (n.dur < 1) {
      const g = groupOf.get(hand(n) + '@' + n.start) || [n];
      const isTop = hand(n) === 'right' && n.midi === Math.max(...g.map((x) => x.midi));
      if (isTop && n.dur >= 0.4) {
        dur = Math.min(0.85, Math.max(0.68, n.dur * 1.7)); role = 'melody';
      } else if (isTop) {
        dur = Math.min(0.6, Math.max(0.3, n.dur * 1.6)); role = 'ornament';
        const gap = (nextStart[hand(n)].get(n.start) ?? Infinity) - n.start;
        if (Number.isFinite(gap)) dur = Math.round(Math.min(dur, gap * 0.9) * 10000) / 10000;
      } else {
        dur = (n.bar ?? 0) >= 113 ? 0.26 : hand(n) === 'left' ? 0.45 : 0.38;
        role = 'accomp-short';
      }
    } else {
      dur = n.dur; role = 'long';
    }
    out.set(n, { dur, thin, role });
  }
  return out;
}

// 白键序（diatonic index）：黑键归到下方白键，指法手位按白键步进算。
const PC_STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
export function diaIndex(midi) {
  return Math.floor(midi / 12) * 7 + PC_STEP[((midi % 12) + 12) % 12];
}

const handOf = (n) => (n.hand === 'L' || n.hand === 'left' ? 'L' : 'R');

/* 指法推算（1=拇指 … 5=小指）：按手维护手位锚点 anchorU（拇指所在
 * 的白键序坐标 u，右手 u=dia、左手 u=-dia 使两手同构）。同起音组
 * 视为一次落手：跨度 ≤4 个白键步时锚点取离上一手位最近的可行值
 * （手尽量不动，重复音同指）；跨度更大（宽和弦）按音高次序把
 * 1–5 摊开。单音越出手位范围才移手，落在 1/5 指；乐句间隙
 * >1.5 拍的单音重新居中（3 指）。结果只是合理推算，UI 已标注。 */
const FINGER_ANCHOR = { // 59–60 锚点按参考卷帘截图逐音校准
  '59:1:63:R':2,'59:1.5:65:R':3,'59:2:63:R':2,'59:3:65:R':3,'59:3:46:L':2,
  '60:0:54:R':1,'60:0:61:R':3,'60:0:65:R':5,'60:0:39:L':5,
  '60:1:63:R':2,'60:1.5:65:R':3,'60:2:63:R':2,'60:2:51:L':3,
};
export function computeFingerings(notes) {
  const out = new Map();
  const anchorOf = (n, hand) => {
    const off = n.bar >= 59 ? n.start - (296 + (n.bar - 59) * 4) : -1;
    return FINGER_ANCHOR[`${n.bar}:${off}:${n.midi}:${hand}`];
  };
  for (const hand of ['L', 'R']) {
    const mine = (notes || [])
      .filter((n) => handOf(n) === hand)
      .sort((a, b) => a.start - b.start || a.midi - b.midi);
    const u = (n) => (hand === 'R' ? diaIndex(n.midi) : -diaIndex(n.midi));
    let anchor = null;
    let lastStart = null;
    let lastSingleU = null; // 上一单音的 u（穿指/跨指判定）
    let i = 0;
    while (i < mine.length) {
      let j = i + 1;
      while (j < mine.length && Math.abs(mine[j].start - mine[i].start) < 1e-3) j++;
      const group = mine.slice(i, j).sort((a, b) => u(a) - u(b) || a.midi - b.midi);
      const us = group.map(u);
      const span = us[us.length - 1] - us[0];
      let fingers;
      if (span > 4 && group.length > 1) {
        // 宽和弦：1 与 5 撑两端，中间按次序摊开
        fingers = group.map((_, k) => 1 + Math.round((4 * k) / (group.length - 1)));
        anchor = us[0];
      } else {
        const lo = us[us.length - 1] - 4; // 锚点可行区间 [lo, hi]
        const hi = us[0];
        if (anchor === null) {
          anchor = Math.min(hi, Math.max(lo, us[0] - 2)); // 首音居中 3 指
        } else if (group.length === 1 && lastStart !== null
          && group[0].start - lastStart > 1.5
          && (us[0] < anchor || us[0] > anchor + 4)) {
          anchor = us[0] - 2; // 乐句间隙后重新居中
        } else if (anchor < lo) {
          // 被迫向高音移手：级进单音穿指（拇指钻过，3-4-5-1-2），
          // 跳进落 4 指而非小指，给后续上行留余量
          const stepIn = group.length === 1 && lastSingleU !== null
            && us[0] - lastSingleU >= 1 && us[0] - lastSingleU <= 2;
          anchor = stepIn ? hi : Math.min(hi, lo + 1);
        } else if (anchor > hi) {
          // 被迫向低音移手：级进单音跨指（5 指越过拇指），跳进落 2 指
          const stepIn = group.length === 1 && lastSingleU !== null
            && lastSingleU - us[0] >= 1 && lastSingleU - us[0] <= 2;
          anchor = stepIn ? lo : Math.max(lo, hi - 1);
        }
        // 否则手位不动（重复音同指）
        fingers = us.map((x) => x - anchor + 1);
      }
      // 同组不同音指法严格递增（半音相邻 dia 相同也要分指），封顶 5；
      // 同音重复（双声部同音）共用同一指。
      for (let k = 1; k < fingers.length; k++) {
        if (group[k].midi !== group[k - 1].midi) {
          fingers[k] = Math.max(fingers[k], fingers[k - 1] + 1);
        } else {
          fingers[k] = fingers[k - 1];
        }
      }
      const over = fingers[fingers.length - 1] - 5;
      if (over > 0) fingers = fingers.map((f) => Math.max(1, f - over));
      // 半音相邻和弦（如左手 Ab4/C5/Db5/F5）严格递增会溢出 5 指，
      // 平移后仍可能交叉：整组按次序摊开 1–5 保单调。
      let bad = false;
      for (let k = 1; k < fingers.length; k++) {
        if (group[k].midi !== group[k - 1].midi && fingers[k] <= fingers[k - 1]) bad = true;
      }
      if (bad && group.length > 1) {
        fingers = group.map((_, k) => 1 + Math.round((4 * k) / (group.length - 1)));
      }
      group.forEach((n, k) => {
        const ov = anchorOf(n, hand);
        out.set(n, ov || Math.min(5, Math.max(1, fingers[k])));
      });
      lastStart = group[0].start;
      lastSingleU = group.length === 1 ? us[0] : null;
      i = j;
    }
  }
  /* 同音重复指法锁定（2027-01-02 356 拍后审计）：同手同音连续
   * 重复（相邻间距 ≤1 拍成链）沿用链首指法，重复柱上指法数字
   * 不跳变（如 106 小节 87 顶声部）；FINGER_ANCHOR 锚点音不被
   * 锁定覆盖、且成为后续链的指法基准（59–60 锚点不变）。
   * 守卫：锁定结果若破坏同起音组内指法单调（右手音高升指升、
   * 左手反之，如 96 小节 65 首现单音 1 指后入和弦），整组回退
   * 原推算并以回退值重置链，避免不可能的交叉指法。 */
  for (const hand of ['L', 'R']) {
    const mine = (notes || [])
      .filter((n) => handOf(n) === hand)
      .sort((a, b) => a.start - b.start || a.midi - b.midi);
    const lastByMidi = new Map(); // midi -> { start, finger } 链基准
    let i = 0;
    while (i < mine.length) {
      let j = i + 1;
      while (j < mine.length && Math.abs(mine[j].start - mine[i].start) < 1e-3) j++;
      const group = mine.slice(i, j); // 已按 midi 升序
      const proposed = group.map((n) => {
        const prev = lastByMidi.get(n.midi);
        if (prev && n.start - prev.start <= 1 + 1e-9 && !anchorOf(n, hand)) {
          return prev.finger;
        }
        return out.get(n);
      });
      let monotonic = true;
      for (let k = 1; k < group.length; k++) {
        if (group[k].midi === group[k - 1].midi) continue;
        if (hand === 'R' ? proposed[k] < proposed[k - 1]
          : proposed[k] > proposed[k - 1]) monotonic = false;
      }
      group.forEach((n, k) => {
        const finger = monotonic ? proposed[k] : out.get(n);
        out.set(n, finger);
        lastByMidi.set(n.midi, { start: n.start, finger });
      });
      i = j;
    }
  }
  // 终检：锁定后仍交叉的同起音组（半音相邻左手和弦）整组摊开。
  for (const hand of ['L', 'R']) {
    const mine = (notes || []).filter((n) => handOf(n) === hand)
      .sort((a, b) => a.start - b.start || a.midi - b.midi);
    let i = 0;
    while (i < mine.length) {
      let j = i + 1;
      while (j < mine.length && Math.abs(mine[j].start - mine[i].start) < 1e-3) j++;
      const group = mine.slice(i, j);
      let bad = false;
      for (let k = 1; k < group.length; k++) {
        if (group[k].midi === group[k - 1].midi) continue;
        if (hand === 'R' ? out.get(group[k]) < out.get(group[k - 1])
          : out.get(group[k]) > out.get(group[k - 1])) bad = true;
      }
      if (bad && group.length > 1 && !group.some((n) => anchorOf(n, hand))) {
        const ordered = hand === 'R' ? group : [...group].reverse();
        ordered.forEach((n, k) => out.set(n,
          1 + Math.round((4 * k) / (ordered.length - 1))));
      }
      i = j;
    }
  }
  return out;
}

/* 可视窗二分：notes 按 start 升序。返回 [lo, hi) 下标区间，覆盖
 * 所有可能与 [nowBeat, nowBeat+horizonBeats] 相交的音（长音靠
 * maxDur 回溯，调用方再按 end 过滤）。逐帧只扫这一小段。 */
export function visibleRange(notes, nowBeat, horizonBeats, maxDur) {
  const from = nowBeat - maxDur;
  const to = nowBeat + horizonBeats;
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < from) lo = mid + 1; else hi = mid;
  }
  const start = lo;
  hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start <= to) lo = mid + 1; else hi = mid;
  }
  return [start, lo];
}

// 和弦段定位：beat 处生效的段下标（-1 = 首段之前）。
export function chordIndexAtBeat(segs, beat) {
  let lo = 0, hi = segs.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].beat <= beat + 1e-6) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
export function chordAtBeat(segs, beat) {
  const i = chordIndexAtBeat(segs, beat);
  return i >= 0 ? segs[i] : null;
}

// 拍位 → 小节/小节内拍（barStartBeat 含末尾总拍，长度 bars+1）。
export function barBeatAt(barStartBeat, beat) {
  const bars = barStartBeat.length - 1;
  const b = Math.max(0, Math.min(beat, barStartBeat[bars]));
  let lo = 0, hi = bars - 1, bar = bars;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (barStartBeat[mid] <= b + 1e-9) { bar = mid + 1; lo = mid + 1; } else hi = mid - 1;
  }
  const start = barStartBeat[bar - 1];
  const beatsInBar = barStartBeat[bar] - start;
  return { bar, beatInBar: b - start, beatsInBar };
}

// 项目 1/2/3 定位（beat 落在哪个拼接项目）。
export function projectAtBeat(projects, beat) {
  for (const p of projects) if (beat >= p.startBeat && beat < p.endBeat) return p;
  return beat < projects[0].startBeat ? projects[0] : projects[projects.length - 1];
}

// 和弦标记美化：Gb → G♭、F# → F♯（只动音名后的升降号）。
export function prettyChord(name) {
  return String(name || '').replace(/([A-G])b/g, '$1♭').replace(/([A-G])#/g, '$1♯');
}

/* 键盘几何：[lo, hi] 音域整幅排布。白键等宽，黑键居中于相邻白键
 * 分界、宽 0.62 白键。返回 Map midi -> {x, w, black, cx}。 */
export function buildKeyGeometry(lo, hi, width) {
  let whiteCount = 0;
  for (let m = lo; m <= hi; m++) if (!isBlackKey(m)) whiteCount++;
  const whiteW = width / Math.max(1, whiteCount);
  const geom = new Map();
  let wi = 0;
  for (let m = lo; m <= hi; m++) {
    if (isBlackKey(m)) {
      const cx = wi * whiteW;
      const w = whiteW * 0.58;
      geom.set(m, { x: cx - w / 2, w, cx, black: true });
    } else {
      geom.set(m, { x: wi * whiteW, w: whiteW, cx: (wi + 0.5) * whiteW, black: false });
      wi++;
    }
  }
  return { whiteCount, whiteW, geom };
}

/* ================= 视图控制器 =================
 * host 由 piano.js 提供（播放/调度/文案/用户弹奏的唯一通道）：
 *   notes/chordSegs/barStartBeat/projects/totalBeats 数据
 *   getBeat()/isPlaying()/togglePlay()/seekBeat(b)/setHand(v)/getHand()
 *   userPress(midi,src)/userRelease(midi,src)/userActiveMidis()
 *   t(key,vars) 文案；onOpen()/onClose() 生命周期（范围/暂停归 host）
 * root 为 piano.html 里的 #wf 覆盖层，内部控件按 data-wf-* 查询；
 * 速度按钮带 data-speed，由 piano.js 既有接线统一处理（含与教学区
 * 同步 active），本控制器不重复绑定。 */
export function createWaterfall(host, root) {
  const $ = (sel) => root.querySelector(sel);
  const $$ = (sel) => [...root.querySelectorAll(sel)];
  const canvas = $('#wf-canvas');
  const ctx = canvas.getContext('2d');
  const pill = $('#wf-pill');
  const progress = $('#wf-progress');
  const posLabel = $('#wf-pos');
  const playBtn = $('#wf-play');
  const performBtn = $('#wf-perform');

  const fingers = computeFingerings(host.notes);
  const display = classifyDisplayNotes(host.notes);
  const wfNotes = host.notes.map((n) => {
    const d = display.get(n) || { dur: displayDur(n.dur), thin: false };
    return {
      midi: n.midi, // 音块按谱面音高（参考卷帘是谱面/转写音高，
      // 演奏层 soundMidi 映射只影响发声，不挪块位）
      hand: n.hand,
      onset: n.start + (n.timing || 0), // 到达判定线 = 发声时刻
      end: n.start + (n.timing || 0) + d.dur,
      gateEnd: n.start + (n.timing || 0) + n.dur * (n.gate ?? 1),
      thin: d.thin,
      finger: fingers.get(n) || 0,
      x: 0, w: 0, black: isBlackKey(n.midi),
    };
  });
  // 不再同音裁剪：旋律重复音的长块与下一同音块叠置成带指法
  // 分段的长柱（照参考卷帘），裁剪正是旧版 0.46 拍粗虚线柱
  // 的成因；细线/内声部短块本身不叠置。
  const maxDur = Math.max(1, ...wfNotes.map((n) => Math.max(n.end, n.gateEnd) - n.onset)) + 0.5;
  // 二分窗按 onset 排序（与 start 同序，timing 微偏移不跨组）
  const byOnset = [...wfNotes].sort((a, b) => a.onset - b.onset);
  const onsetProxy = byOnset.map((n) => ({ start: n.onset }));

  const COL = {
    bg: '#0a0a0a',
    gridBeat: 'rgba(255,255,255,0.10)',
    gridBar: 'rgba(255,255,255,0.30)',
    gridOct: 'rgba(255,255,255,0.10)',
    judge: 'rgba(255,255,255,0.18)',
    beatNum: 'rgba(255,255,255,0.38)',
    chord: 'rgba(255,255,255,0.92)',
    chordFuture: 'rgba(255,255,255,0.92)',
    project: 'rgba(232,189,106,0.45)',
    // 白键音亮色 / 黑键音暗色（参考卷帘明暗差显著，旧版几乎同色）
    right: '#35a7fa', rightBlack: '#205c8a', rightActive: '#7cc9ff',
    left: '#00d69f', leftBlack: '#007657', leftActive: '#2ee6a8',
    whiteKey: '#a2a6a4', whiteKeyEdge: 'rgba(0,0,0,0.45)',
    blackKey: '#14171a', blackKeyEdge: '#000000',
    userKey: '#e8bd6a',
  };

  let open = false;
  let rafId = 0;
  let cssW = 0, cssH = 0, dpr = 1;
  let keyGeom = null;
  let kbH = 110; // 键盘高（resize 时按高度定）
  let dragging = false;
  let lastUiAt = 0;
  let lastPosText = '';
  let lastPlayState = null;
  let frameTimes = []; // 近帧时间戳，debug fps
  let drawnNotes = 0;
  let lastPpb = 0;
  let lastBeat = 0;

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (w === cssW && h === cssH && canvas.width === Math.round(w * dpr)) return;
    cssW = w; cssH = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    kbH = Math.max(64, Math.min(104, Math.round((w / 52) * 3.35)));
    keyGeom = buildKeyGeometry(WF_RANGE.lo, WF_RANGE.hi, w);
    for (const n of wfNotes) {
      const g = keyGeom.geom.get(n.midi);
      if (g) {
        // 音块宽：白键音 0.82×whiteW、黑键音 0.50×whiteW
        // （旧 0.97/0.60 绝对像素比参考大 1.5 倍）
        n.w = keyGeom.whiteW * (g.black ? WF_BLOCK_W.black : WF_BLOCK_W.white);
        n.x = g.cx - n.w / 2;
      } else { n.w = 0; n.x = -100; }
    }
  }

  function draw(now) {
    if (!cssW) resize();
    if (!cssW) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const beat = host.getBeat();
    lastBeat = beat;
    const fallH = cssH - kbH;
    const judgeY = fallH;
    // 每拍像素：ppb≈whiteW×3.3 + fallH 约束一屏 7.6–9.5 拍
    // （旧 max(40,min(62,whiteW×2.05)) 分屏被下限钳住，
    // 一屏 17.6 拍 4.4 小节，块形比例与参考对不上）
    const ppb = waterfallPpb(keyGeom.whiteW, fallH);
    lastPpb = ppb;
    const horizon = fallH / ppb + 0.5;
    const yOf = (b) => judgeY - (b - beat) * ppb;

    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // 纵向八度线（每个 C）
    ctx.strokeStyle = COL.gridOct;
    ctx.lineWidth = Math.max(1, keyGeom.whiteW * 0.06);
    ctx.beginPath();
    for (let m = 24; m <= WF_RANGE.hi; m += 12) {
      const g = keyGeom.geom.get(m);
      if (!g) continue;
      const x = Math.round(g.x) + 0.5;
      ctx.moveTo(x, 0); ctx.lineTo(x, judgeY);
    }
    ctx.stroke();

    // 横向网格：参考卷帘无拍线，只有小节/和弦线 + 右侧小节拍号
    // （每小节一条线、右侧标 1）。旧版每拍一条线，观感密一倍。
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    for (let bar = 1; bar <= host.barStartBeat.length - 1; bar++) {
      const b = host.barStartBeat[bar - 1];
      if (b < beat - 0.001) continue;
      if (b > beat + horizon) break;
      const y = yOf(b);
      if (y < -2 || y > judgeY + 2) continue;
      ctx.strokeStyle = COL.gridBar;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(cssW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = COL.beatNum;
      ctx.fillText('1', cssW - 6, y - 3);
    }

    // 项目 1→2→3 边界线（金色，带标记）
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    for (const p of host.projects) {
      if (p.id === 1) continue;
      const y = yOf(p.startBeat);
      if (y < 0 || y > judgeY) continue;
      ctx.strokeStyle = COL.project;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(cssW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = COL.project;
      ctx.fillText(host.t('wfProject', { n: p.id }), 110, y - 5);
    }

    // 左侧和弦标记：未来段随滚动上行（照截图 Ab7/Gb 在上），
    // 当前段钉在判定线左上，保证随时可读。
    const ci = chordIndexAtBeat(host.chordSegs, beat);
    const chordFont = Math.max(13, Math.min(20, keyGeom.whiteW * 0.68));
    const drawChordPill = (name, yLine) => {
      ctx.font = `bold ${chordFont}px system-ui, sans-serif`;
      const label = prettyChord(name);
      const tw = ctx.measureText(label).width;
      const ph = keyGeom.whiteW * 0.95;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(7, yLine - 4 - ph, tw + 16, ph, 6);
      else ctx.rect(7, yLine - 4 - ph, tw + 16, ph);
      ctx.fill();
      ctx.fillStyle = COL.chord;
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(label, 15, yLine - 4 - ph / 2 + chordFont * 0.36);
    };
    let currentVisible = false;
    for (let i = Math.max(0, ci); i < host.chordSegs.length; i++) {
      const seg = host.chordSegs[i];
      if (seg.beat > beat + horizon) break;
      if (i > ci && host.chordSegs[i - 1] && host.chordSegs[i - 1].name === seg.name) continue;
      const y = yOf(seg.beat);
      if (y < 14 || y > judgeY) continue;
      if (i === ci) currentVisible = true;
      // 和弦变化 faint 线
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(cssW, Math.round(y) + 0.5); ctx.stroke();
      drawChordPill(seg.name, y);
    }
    if (ci >= 0 && !currentVisible) drawChordPill(host.chordSegs[ci].name, judgeY);

    // 音符块（只扫可视窗；左手先画，右手在上）
    const hand = host.getHand();
    const [lo, hi] = visibleRange(onsetProxy, beat, horizon, maxDur);
    const active = new Map(); // midi -> hand（判定线处正在按住的键）
    drawnNotes = 0;
    for (const passHand of ['left', 'right']) {
      if (hand !== 'both' && hand !== passHand) continue;
      for (let i = lo; i < hi; i++) {
        const n = byOnset[i];
        // 过滤用 max(end, gateEnd)：显示块短于 gate 时键盘亮键
        // 仍保持 gate 时长，不随块消失
        if (n.hand !== passHand || Math.max(n.end, n.gateEnd) <= beat || n.w <= 0) continue;
        const isActive = beat >= n.onset && beat < n.gateEnd;
        if (isActive) active.set(n.midi, n.hand);
        if (n.end <= beat) continue; // 块已过判定线，只留亮键
        const yBottom = Math.min(judgeY, yOf(n.onset));
        const yTop = yOf(n.end);
        if (yTop >= judgeY) continue;
        const hgt = Math.max(n.thin ? 2 : 3, yBottom - Math.max(0, yTop));
        const y = yBottom - hgt;
        ctx.fillStyle = n.hand === 'right'
          ? (isActive ? COL.rightActive : n.black ? COL.rightBlack : COL.right)
          : (isActive ? COL.leftActive : n.black ? COL.leftBlack : COL.left);
        const r = n.thin ? Math.min(2, hgt / 2)
          : Math.min(6, Math.max(3, keyGeom.whiteW * 0.19), n.w / 2, hgt / 2);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(n.x, y, n.w, hgt, r);
        else ctx.rect(n.x, y, n.w, hgt);
        ctx.fill();
        drawnNotes++;
        // 指法数字约 11px：普通块在块底内侧，细线悬在线条上方
        // （照参考卷帘 81 小节）；块太窄时仍画，数字可宽于块
        if (n.finger && n.w >= 7 && (n.thin || hgt >= 12)) {
          const fs = fingerFontSize(keyGeom.whiteW);
          ctx.font = `bold ${fs}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          const fy = n.thin ? y - 2 : yBottom - 3;
          // 白字黑描边（参考卷帘指法数字带描边，暗块上也清晰）
          ctx.strokeStyle = 'rgba(0,0,0,0.65)';
          ctx.lineWidth = fs * 0.22;
          ctx.strokeText(String(n.finger), n.x + n.w / 2, fy);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(String(n.finger), n.x + n.w / 2, fy);
        }
      }
    }

    // 判定线
    ctx.fillStyle = COL.judge;
    ctx.fillRect(0, judgeY - 1, cssW, 1.5);

    drawKeyboard(judgeY, active);
    frameTimes.push(now);
    if (frameTimes.length > 240) frameTimes.splice(0, 120);
  }

  function drawKeyboard(top, active) {
    const userActive = new Set(host.userActiveMidis());
    // 白键
    for (let m = WF_RANGE.lo; m <= WF_RANGE.hi; m++) {
      const g = keyGeom.geom.get(m);
      if (g.black) continue;
      const hand = active.get(m);
      // 谱面亮键优先于用户按压色（示范音也进 activeNotes，不能盖掉手色）
      ctx.fillStyle = hand === 'right' ? COL.rightBlack
        : hand === 'left' ? COL.leftBlack
        : userActive.has(m) ? COL.userKey
        : COL.whiteKey;
      ctx.fillRect(g.x, top, g.w, kbH);
      ctx.strokeStyle = COL.whiteKeyEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(g.x + 0.5, top + 0.5, g.w - 1, kbH - 1);
    }
    // 黑键（高 62%）
    const bh = Math.round(kbH * 0.62);
    for (let m = WF_RANGE.lo; m <= WF_RANGE.hi; m++) {
      const g = keyGeom.geom.get(m);
      if (!g.black) continue;
      const hand = active.get(m);
      ctx.fillStyle = hand === 'right' ? COL.rightActive
        : hand === 'left' ? COL.leftActive
        : userActive.has(m) ? COL.userKey
        : COL.blackKey;
      ctx.fillRect(g.x, top, g.w, bh);
    }
    // C4 标记（照截图键盘下方）
    const c4 = keyGeom.geom.get(60);
    if (c4) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('C4', c4.cx, top + kbH - 4);
    }
  }

  function syncUi() {
    const playing = host.isPlaying();
    if (playing !== lastPlayState) {
      lastPlayState = playing;
      playBtn.textContent = playing ? host.t('wfPause') : host.t('wfPlay');
      performBtn.textContent = (playing ? '⏸ ' : '▶ ') + host.t('wfPerform');
      pill.hidden = playing;
      pill.textContent = host.t('wfClickPlay');
    }
    const beat = lastBeat;
    if (!dragging) {
      progress.value = String(Math.round((beat / host.totalBeats) * 1000));
    }
    const pos = barBeatAt(host.barStartBeat, beat);
    const proj = projectAtBeat(host.projects, beat);
    const text = host.t('wfPos', {
      p: proj.id, bar: pos.bar, beat: Math.floor(pos.beatInBar) + 1,
      cur: Math.floor(beat), total: host.totalBeats,
    });
    if (text !== lastPosText) {
      lastPosText = text;
      posLabel.textContent = text;
    }
    $$('[data-wf-project]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.wfProject) === proj.id);
    });
  }

  function loop(now) {
    if (!open) return;
    draw(now);
    if (now - lastUiAt >= 100) { lastUiAt = now; syncUi(); }
    rafId = requestAnimationFrame(loop);
  }

  /* ---------- 控件接线 ---------- */
  playBtn.addEventListener('click', () => host.togglePlay());
  performBtn.addEventListener('click', () => host.togglePlay());
  $('#wf-close').addEventListener('click', () => close());
  $('#wf-full').addEventListener('click', () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (root.requestFullscreen) root.requestFullscreen();
    } catch (e) { /* 全屏不可用时静默 */ }
  });
  $$('[data-wf-hand]').forEach((b) => {
    b.addEventListener('click', () => host.setHand(b.dataset.wfHand));
  });
  $$('[data-wf-project]').forEach((b) => {
    b.addEventListener('click', () => {
      const p = host.projects.find((x) => x.id === Number(b.dataset.wfProject));
      if (p) host.seekBeat(p.startBeat);
    });
  });
  progress.addEventListener('pointerdown', () => { dragging = true; });
  window.addEventListener('pointerup', () => { dragging = false; });
  progress.addEventListener('input', () => {
    host.seekBeat((Number(progress.value) / 1000) * host.totalBeats);
  });

  // 画布点按：落下区 = 播放/暂停（照截图「点击播放」），
  // 键盘区 = 直接弹奏（多指、刮奏），与下方 88 键同一发声路径。
  const pointerNotes = new Map();
  function midiAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (y < cssH - kbH) return null;
    const bh = kbH * 0.62;
    if (y < cssH - kbH + bh) {
      for (let m = WF_RANGE.lo; m <= WF_RANGE.hi; m++) {
        const g = keyGeom.geom.get(m);
        if (g.black && x >= g.x && x <= g.x + g.w) return m;
      }
    }
    for (let m = WF_RANGE.lo; m <= WF_RANGE.hi; m++) {
      const g = keyGeom.geom.get(m);
      if (!g.black && x >= g.x && x < g.x + g.w) return m;
    }
    return null;
  }
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    const midi = midiAt(e.clientX, e.clientY);
    if (midi == null) { host.togglePlay(); return; }
    pointerNotes.set(e.pointerId, midi);
    host.userPress(midi, 'wf:' + e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointerNotes.has(e.pointerId)) return;
    const midi = midiAt(e.clientX, e.clientY);
    const prev = pointerNotes.get(e.pointerId);
    if (midi != null && midi !== prev) {
      host.userRelease(prev, 'wf:' + e.pointerId);
      pointerNotes.set(e.pointerId, midi);
      host.userPress(midi, 'wf:' + e.pointerId);
    }
  });
  const endPointer = (e) => {
    const midi = pointerNotes.get(e.pointerId);
    if (midi != null) {
      host.userRelease(midi, 'wf:' + e.pointerId);
      pointerNotes.delete(e.pointerId);
    }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  function onKeydown(e) {
    if (!open) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // 别让 Esc 映射音在关视图时响一声
      close();
    }
  }
  function onResize() { if (open) resize(); }

  function openView() {
    if (open) return;
    open = true;
    root.hidden = false;
    document.body.classList.add('wf-open');
    host.onOpen();
    lastPlayState = null;
    lastPosText = '';
    resize();
    syncUi();
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }
  function close() {
    if (!open) return;
    open = false;
    cancelAnimationFrame(rafId);
    for (const [pid, midi] of [...pointerNotes]) {
      host.userRelease(midi, 'wf:' + pid);
      pointerNotes.delete(pid);
    }
    if (document.fullscreenElement) {
      try { document.exitFullscreen(); } catch (e) { /* 忽略 */ }
    }
    root.hidden = true;
    document.body.classList.remove('wf-open');
    host.onClose();
  }
  document.addEventListener('keydown', onKeydown, true);
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { if (open) resize(); }).observe(canvas);
  }

  return {
    open: openView,
    close,
    isOpen: () => open,
    refreshLang() { lastPlayState = null; lastPosText = ''; if (open) syncUi(); },
    debugState() {
      const now = performance.now();
      const recent = frameTimes.filter((t) => now - t <= 1000);
      const pos = barBeatAt(host.barStartBeat, lastBeat);
      const ci = chordIndexAtBeat(host.chordSegs, lastBeat);
      return {
        open, beat: lastBeat, playing: host.isPlaying(),
        hand: host.getHand(), drawnNotes,
        ppb: Math.round(lastPpb * 10) / 10,
        beatsPerScreen: lastPpb ? Math.round(((cssH - kbH) / lastPpb) * 10) / 10 : 0,
        fps: recent.length,
        bar: pos.bar, beatInBar: Math.floor(pos.beatInBar) + 1,
        project: projectAtBeat(host.projects, lastBeat).id,
        chord: ci >= 0 ? host.chordSegs[ci].name : null,
        canvas: { w: cssW, h: cssH, dpr },
      };
    },
  };
}
