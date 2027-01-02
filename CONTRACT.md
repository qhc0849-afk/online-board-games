# online-board-games — 契约（所有开发人员必读）

目标：在线象棋 / 围棋 / 五子棋真人对战网站。Cloudflare Workers（只剩 Lobby 一个 Durable Object，管房间列表）+ MQTT 公共 broker（实时对战走国内节点），源码仓库 `qhc0849-afk/online-board-games`。
工作目录：`~/workspace/board-games/`（最终推送到 GitHub，不要自己 push、不要部署）。

## 技术选型（已定，不要改）
- 前端：无框架，原生 JS + Canvas + CSS。`public/` 下直接放静态文件，不做前端构建。
- 共享棋类逻辑：纯 ES Module JS（`shared/*.js`），零依赖、无 Node API，可同时被 Worker（wrangler 打包）和浏览器（`<script type="module">`）直接 import。**注意部署形态**：wrangler `[assets]` 只托管 `public/`，所以浏览器端 import 的是 `public/shared/*.js`（`scripts/sync-shared.mjs` 在 build/dev/deploy 前自动从 `shared/` 同步过去，生成物不提交）；Worker 端直接打包引用 `shared/`。前端 import 路径一律写 `./shared/<game>.js`（相对于 `public/`）。
- 后端：TypeScript Worker + 一个 Durable Object（Lobby，房间注册表 + 匹配队列）。实时对战**不再走 Worker/DO 的 WebSocket**，改走 MQTT over WSS（公共 broker，国内节点优先，见“MQTT 混合迁移”一节）。房主客户端当裁判（`public/room-host.js` 是旧 Room DO 规则的纯逻辑移植，消息形状与旧服务端一字不改）。
- 部署：`wrangler.toml` + `package.json`（devDependencies 只有 wrangler 与 typescript）。

## 目录结构
```
wrangler.toml
package.json
README.md
CONTRACT.md            # 本文件
src/
  worker.ts            # 入口：/api/*、/ws/match 路由，其余走静态资源（/ws 房间路由已删）
  util.ts              # 纯函数（房间名/大小校验、SHA-256、房主/重开颜色、presence 常量），Room 逻辑的单一来源
  lobby.ts             # Lobby Durable Object（匹配队列 + 房间注册表 + presence）
  protocol.ts          # 消息 TypeScript 类型（仅类型；“服务端”消息现由房主客户端生成）
  ai-proxy.ts          # AI 聊天代理 POST /api/ai/chat（key/地址只从环境变量读）
  shared.d.ts          # shared/*.js 的 ambient 类型声明（实测不生效，import 前用 @ts-ignore，见 README）
  workers.d.ts         # Workers 运行时最小 ambient 声明（未引入 @cloudflare/workers-types）
shared/
  gomoku.js            # 五子棋规则 + AI（9/13/15 路）
  xiangqi.js           # 象棋规则 + AI
  go.js                # 围棋规则 + AI（9/13/19 路）
public/
  index.html           # 加载 mqtt.min.js（经典 script，window.mqtt）后再加载 app.js
  app.js               # SPA 入口：视图切换、房间/匹配/聊天接线（MQTT 房间频道 + 房主选举/接管）
  style.css
  boards.js            # 三棋 Canvas 渲染 + 动画 + 触摸/鼠标交互
  mqtt.min.js          # mqtt.js 4.3.7 UMD（360 baomitu CDN 下载，文本文件可进 GitHub 推送）
  mqtt-room.js         # RoomChannel：包 mqtt.js，连 broker、订阅主题、过滤自己回声、节点回退
  room-host.js         # 房主权威引擎（纯逻辑，旧 Room DO 的 handleMove/handleChat/handleResign/handleRematch*/handleLeave/alarm 移植）
  sound.js             # WebAudio 合成音效
  ai-chat.js           # AI 悬浮窗（调自家 /api/ai/chat）
  math-bg.js           # 首页数学曲线背景（Canvas + rAF）
  tutorial.js          # 新手教程数据与互动教学（含局面谜题）
  scenarios.js         # 棋局处理模块（情景训练：预设局面起手对弈）
  sounds/              # 随站发布的 mp3（开局 PK 音、终局音）
  blog/                # 静态博客（网站介绍 + 三棋科普文章）
test/
  gomoku.test.js xiangqi.test.js go.test.js   # node:test，可直接 node --test 运行
  backend.test.js      # 后端协议冒烟（Lobby 行为 + util 纯函数，node:test）
  mqtt-room.test.js    # 房主引擎 + RoomChannel 单元测试（注入假 mqtt 库，不连真实 broker）
```

## 棋盘大小“小 / 中 / 大”（2026-11-28 定）
- 围棋：小 9 / 中 13 / 大 19；五子棋：小 9 / 中 13 / 大 15；象棋：固定标准棋盘，不提供大小选择。
- 前端把“小/中/大”解析成数字再调接口：`startAiGame(game, level, side, size)`、`POST /api/rooms { game, size, … }`、`GET /ws/match?game=&size=&name=`。人机弹窗默认“中”（五子棋默认“大”15 路）；快速匹配默认围棋 9、五子棋 15、象棋标准。
- 后端只校验数字，不做“小/中/大”映射（围棋 9/13/19、五子棋 9/13/15、象棋固定 9；非法 400）。

## 棋类逻辑 API（shared/*.js，三棋统一形状）
每个模块必须导出以下函数（纯函数，不可变：applyMove 返回新 state，不修改入参）：

```js
createGame(options) -> state
// gomoku: options { size?: 9|13|15 }（默认 15；非法 size 回落 15）；xiangqi: options {} ；go: options { size: 9|13|19, komi?: 7.5 }
legalMoves(state) -> Move[]
applyMove(state, move) -> { state, events }
// events: { captured?: [...], winner?: null|'black'|'red'|'white'|'draw', reason?: string, ... }（各棋自定字段，但必须有 winner）
status(state) -> { phase: 'playing'|'finished', winner: null|'black'|'red'|'white'|'draw', reason: string }
aiMove(state, level /* 1..5 */) -> Move | null
moveToString(move) -> string
parseMove(str) -> Move | null
```

- Move 表示：
  - 五子棋：`{ x, y }`（0..size-1），执黑先行，黑胜/白胜/和棋（棋盘下满）。
  - 象棋：`{ from: [x, y], to: [x, y] }`，x 0..8（左到右），y 0..9（红方底线 y=9 在下，黑方 y=0 在上）。state.board 为长度 90 的数组，元素为 `null` 或 `{ t: 'R'|'N'|'B'|'A'|'K'|'C'|'P', c: 'red'|'black' }`（R车 N马 B相/象 A士 K将/帅 C炮 P兵/卒）。必须实现：马腿、象眼、士/将九宫、兵/卒过河、炮隔子、将帅照面禁着、将军/绝杀判定、长打按“禁止长捉”简化为允许（注明）。红先。
  - 围棋：`{ x, y }` 或 `{ pass: true }`。state：`{ size, board: Uint8Array 或 number[]（0空 1黑 2白）, turn: 'black'|'white', captures: {black, white}, ko: null | [x, y], consecutivePasses: number, moveCount }`。必须实现：提子、禁着点（自杀禁入，简单劫争 ko 禁着）、双 pass 终局。`score(state)` 用中国规则数子（黑贴 3 又 3/4 子，即 komi 7.5 目等价；简单实现：数子法，黑子数 > (size*size/2 + 3.75) 则黑胜，输出 { blackScore, whiteScore, winner, diff }）。

## AI 难度 5 档（2026-11-28，从易到难，名字固定）
| 档位 | 名称 | 定位 |
| --- | --- | --- |
| 1 | 拉完了 | 明显弱：经常走随手棋、会漏堵 |
| 2 | NPC | 弱：比 1 档稳，但仍有明显破绽 |
| 3 | 人上人 | 中等偏上（≈ 旧 3 档） |
| 4 | 顶级 | 强 |
| 5 | 夯 | 最强 |

- 前端传 `level` 1..5 调 `aiMove(state, level)`；`aiMove` 把越界值夹到 1..5；玩家面板电脑显示 `电脑·{难度名}`。
- 时间上限（每步，单线程客户端，超时截断返回已找到的着法，绝不卡死）：1 档 200ms、2 档 200ms、3 档 800ms、4 档 2000ms（最坏 ≤3000ms）、5 档 2000ms（最坏 ≤3000ms）。
- 实现要点（2026-12-05 实测后定型，见下表）：
  - 五子棋：L1/L2 未动；L3 轻量两层极小极大（候选 6 手、对手应对 2 手）；L4 两层（候选 12、应对 3），叶节点为局面分（对手最佳应对后、轮到我方时，双方最高 4 个威胁点之和，我方 − 对方×0.95）；L5 同式两层（候选 16、应对 4），全程用跳子棋形评分（`lineScore2`/`pointScore2`：隔一格的跳四计 30000、跳三计 15000——原评分只数连续子，会漏掉 `XXX_X`、`XX_X` 这类威胁）。原 L5 的双重威胁显式奖惩（`countLiveThrees`/`hasDoubleThreat`）已删：它是阶梯函数，已有活三时所有着法同分等于随机走，实测 L5 反而弱于 L4。**旧结论“不要用纯极小极大”已过时**：两层极小极大 + 准的棋形叶评估实测有效；三层搜索、整盘窗口评估、串计分叶评估都试过且更差（见 2026-12-05 记录）。
  - 象棋：L1–L4 未动；L5 搜索深度 4 → 5（迭代加深，超时回退 4 层结果）+ 将军延伸（轮到走棋方被将军时多搜一层，每条线最多一次；静态搜索保留）。代价：L5 单步常烧满 2000ms 时限，仍在上限内。
  - 围棋：L1/L2/L4 未动；L3 为 1 层贪心 + 救子奖励 +12（落子前相邻己方棋串只剩 1 气、落子后新棋串气数 ≥2）；L5 三层修正权重 0.3 → 1.0，并扩大候选点（`topM` 10→14、19 路 8→10；`topK` 6→8、19 路 4→6）。
- 人机对战在浏览器本地跑 AI。

### 难度实测（2026-12-05，AI 对 AI 循环赛，写进本合同作为验收基线）
- 方法：五子棋 15 路——配对固定开局（20 个开局 × 双色轮换）；围棋 9 路——随机开局；象棋——随机开局，80 手上限 + 子力裁决（车 600 / 马 270 / 炮 300 / 相士 120 / 兵 60，红方视角子力差 ≥300 判胜，否则和棋）；围棋 200 手上限后按 `score()` 数子裁决。先手/后手分开计，表中“高档胜”为后一档的胜局数。
- 五子棋 15 路：

  | 对局 | n | 高档胜 | 低档胜 | 和 |
  | --- | --- | --- | --- | --- |
  | L1-L2 | 40 | 39 (98%) | 1 | 0 |
  | L1-L3 | 40 | 40 (100%) | 0 | 0 |
  | L2-L3 | 100 | 75 (75%) | 20 | 5 |
  | L3-L4 | 100 | 58 (58%) | 42 | 0 |
  | L4-L5 | 100 | 56 (56%) | 42 | 2 |

- 围棋 9 路（n=20/对）：

  | 对局 | 高档胜 | 低档胜 | 和 | 备注 |
  | --- | --- | --- | --- | --- |
  | L1-L2 | 19 (95%) | 1 | 0 | |
  | L1-L3 | 18 (90%) | 2 | 0 | |
  | L2-L3 | 12 (60%) | 8 | 0 | 另两次独立复测 16/20、15/20，三次合计 43/60 = 72% |
  | L3-L4 | 15 (75%) | 5 | 0 | |
  | L4-L5 | 16 (80%) | 4 | 0 | 三次独立复测均为 16/20 |

- 象棋（n=20/对）：

  | 对局 | 高档胜 | 低档胜 | 和 | 备注 |
  | --- | --- | --- | --- | --- |
  | L1-L2 | 20 (100%) | 0 | 0 | |
  | L1-L3 | 20 (100%) | 0 | 0 | |
  | L2-L3 | 18 (90%) | 1 | 1 | |
  | L3-L4 | 16 (80%) | 2 | 2 | |
  | L4-L5 | 13 (65%) | 1 | 6 | 新 L5；16/20 局为 80 手子力裁决 |

- 结论：三棋全部严格单调 L1<L2<L3<L4<L5；L1 对 L3 接近全败（五子棋 100%、围棋 90%、象棋 100%）；L4 对 L5 均有可测差距（五子棋 56%、围棋 80%、象棋 65%）。
- 诚实记录的短板：五子棋 L3-L4（58%）与 L4-L5（56%）差距真实但不大，再往上需换引擎架构；象棋 L4-L5 的 65% 多数为裁决局，新 L5 单步约 2000ms；围棋多数对局打到 200 手上限后数子裁决（L2-L3 有 14/20 局）。**不许只改名不改棋力**：改难度名或数字而不改搜索/评估，一律视为违规。

## 房间系统（REST，2026-11-28；2026-12-05 MQTT 迁移改过返回体）
- 建房：`POST /api/rooms { game, size?, name?, code?, password?, public? }` → `{ roomId, code, name, public, broker, topic, secret }`（多了 MQTT 接入信息：`broker` 为 `wss://broker-cn.emqx.io:8084/mqtt`，`topic` 为 `obg/room/<24 位随机 secret>`，`secret` 只在建房/加入响应里给，**绝不出现在房间列表里**——roomId 是公开的，不能兼做主题）。
  - `game`：`gomoku` | `xiangqi` | `go`（非法 400 `{ error: 'invalid game' }`）。
  - `name`：可自定义；空或不传默认“{棋种}房间”（五子棋房间 / 象棋房间 / 围棋房间），超 24 字符截断。`state` 消息的 `room` 里带 `name`。
  - `code`：6 位数字字符串，可自定义；不传由服务端随机生成；已被占用 400 `{ error: 'code_taken' }`。
  - `password`：可选；服务端只存 SHA-256 摘要（hex，Lobby 登记项内），原始密码不落盘、不进日志、不回显；最长 64 字符，超长 400。
  - `public`：是否公开列入房间列表，默认 `true`；只有显式传 `false` 才是私密房。
- 加入：`POST /api/rooms/join { code?, roomId?, password? }`（code 与 roomId 二选一）→ `{ roomId, broker, topic, secret, seats, host, game, size?, name, code }`；都不传 400；房间不存在 404 `{ error: 'room_not_found' }`；密码错 403 `{ error: 'wrong_password' }`。密码校验在 join 这一步做；拿到 broker/topic/secret 后连 MQTT 不再二次校验（secret 本身即凭证）。`seats` 是加入者当下应看到的座位：正在房里的人（60 秒内报过到）+ 还没来报到的匹配预留座；早已离开的人不算在内，否则新加入者的房主引擎会以为房里还有两个掉线的人。
- 房间内报到（presence）：`POST /api/rooms/:id/presence { name, action: 'join'|'leave'|'heartbeat', color?, broker? }` → `{ ok: true }`。客户端入房时报 `join`、每 15 秒报 `heartbeat`、干净离开时报 `leave`（`leave` 同时释放座位）。Lobby 据此算列表人数（60 秒内报过到的不同名字）。
- 房间列表（服务器区数据源）：`GET /api/rooms?game=` → `{ rooms: [{ roomId, code, name, game, size, players, hasPassword }] }`。只列**公开**且**可加入**（`players < 2`，`players` 是 60 秒内报过到的人数、数字）的房间，按建房时间倒序；`game` 可选过滤，非法棋种 400。匹配建房默认 `public=false`，不进列表。
- 房间注册表（Lobby DO）：`roomId -> { roomId, code, name, game, size, public, hasPassword, passwordHash, broker, secret, seats, presence: { name -> { lastSeen, color?, broker? } }, createdAt, updatedAt }` + `code -> roomId` 映射，持久化在 `ctx.storage`（键 `lobby`）。过期清理：Lobby 每 10 分钟闹钟，超 30 分钟无人报到的登记项注销（列表项 + 码映射一起清，码可重用）；登记为空停闹钟，下次建房再起。**不再探针问 Room DO**（Room DO 已删）——以 presence 为准。
- Room DO 已删（2026-12-05）：`src/room.ts` 本地已删除；GitHub 推送通道删不掉文件，远端仍留一份死代码（worker.ts 不再 import，wrangler.toml 不再绑定），无害。`wrangler.toml` 保留 `[exports.Room] state = "deleted"` 墓碑退役其 Cloudflare 命名空间（删干净会构建失败，见“已知坑”）。`POST /sync` 与 `POST /unregister` 的 Room DO 联动已废弃，改走 presence。

## MQTT 消息协议（2026-12-05 替代旧 WS；JSON，客户端 <-> 房主客户端，经公共 broker）
- 接入：建房/加入/匹配成功后，客户端拿到的 `broker`（`wss://broker-cn.emqx.io:8084/mqtt`，国内节点）与 `topic`（`obg/room/<secret>`）连 MQTT（mqtt.js 4.3.7，QoS 0，不用 QoS 1——重发会把着法推两遍）。连不上国内节点时 8 秒超时自动切全球节点 `wss://broker.emqx.io:8084/mqtt`（美国俄勒冈；两节点不互通，极少数情况下两人可能落在不同节点，症状是“对方没反应”，presence 超时/重连后自愈）。每条消息带 `_from`（发送方 clientId），各端忽略自己发出的回声。
- 控制消息（不进棋局引擎，只用于建房/接管，`src/protocol.ts` 的 `MqttControlMessage`）：
  - `{ t: 'hello', name, at, clientId }`（入房/重连时发；`at` 是本端入房时间戳，先到的当房主）
  - `{ t: 'presence', name, clientId }`（每 5 秒发一次，对端据此判掉线）
  - `{ t: 'resync', name }`（房主重连后发，等 2 秒再广播自己的 state，避免与现任房主的 state 抢话）
- 客户端 → 房主（请求；房主引擎处理后广播结果）：
  - `{ t: 'move', name, move, seq }`（seq 为递增整数，乐观落子用）、`{ t: 'chat', name, text }`（text 限 200 字符）
  - `{ t: 'resign', name }`、`{ t: 'leave', name }`（主动离开，见下）
  - 重开：`{ t: 'rematch_propose', name }`（对局中仅房主可提；终局后任一方可提）、`{ t: 'rematch_accept', name }`、`{ t: 'rematch_decline', name }`。旧 `{ t: 'rematch' }` / `{ t: 'ready' }` 已废弃，引擎收到直接忽略。
  - **没有 ping/pong**——心跳改走 presence（见下节）。
- 房主 → 房间内所有人（广播；与旧服务端消息形状一字不改，`src/protocol.ts` 的 `ServerMessage`）：
  - `{ t: 'state', room: { id, code, name, game, size?, host, players: [{ name, color, connected }], state, history: Move[], chat: ChatMsg[], status, rematch?: { by, kind }, runner: { id, since } } }`（加入 / 重连 / 开新局 / 房主 30 秒同步时全量；落子只发增量 `{ t:'move' }`，不再每次全量广播）。`runner` 是当前房主引擎的运行者（接管判断用）。
  - **没有 `{ t: 'joined' }`**——各端从 `state.room.players` 里按自己名字认颜色/观战身份（`session.myName` 入房时固定，见“（你）”一条）。这是旧流程“重开后棋盘无法落子”的同类根因：只广播 state 不重发 joined，换色后 myColor 过期导致 isMyTurn() 恒 false；新流程在 `state` 处理开头就从 players 里重算 myColor。
  - `{ t: 'move', move, by, state, events, seq? }`、`{ t: 'move_ack', seq, ok, msg?, for? }`（落子确认：ok 去掉 pending 标记；ok:false 客户端回滚并 toast；`for` 指定收件人名字，非收件人忽略——MQTT 是广播，定向消息必须带 `for`）、`{ t: 'error', msg, for? }`（同理）
  - `{ t: 'chat', name, text, ts }`
  - `{ t: 'system', text }`、`{ t: 'gameover', winner, reason }`（作废时 `winner` 为 `null`）
  - `{ t: 'players', players, host }`（座位变化时发；也带 host）
  - `{ t: 'rematch_proposed', by, kind }`（kind `'midgame'` | `'postgame'`）、`{ t: 'rematch_accepted' }`、`{ t: 'rematch_declined', by }`、`{ t: 'rematch_expired' }`
  - `{ t: 'player_left', name }`（一方主动离开时发给另一方）
- 匹配流程（Lobby DO 的 `/ws/match` 保留，仍是 WS）：同一 game(+size) 的队列，先到先配对；配对成功给双方发 `{ t: 'matched', roomId, code }`，双方再各自调 `POST /api/rooms/join { roomId }` 拿 broker/topic/secret 后连 MQTT（不再连房间 WS）；队列中发 `{ t: 'waiting', position }`；断开即出队。匹配成功后 Lobby 直接建房（把双方名字带过去做预留座）。
- 房主选举与接管（`public/app.js` + `public/room-host.js`）：
  - 入房时各端发 `hello`，等 2 秒选举窗口：窗口内收到 `state` 就当客人；收到更早的 `hello` 就延长窗口；窗口到期没收到 `state`，自己当房主（用 join 响应里的预留座位建引擎）。
  - 房主（2026-12-05）：第一个入座者为房主，`state.room.host` 与 `players` 广播都带 host；房主离开后另一入座者接任。重开流程与旧版相同（对局中仅房主可提；终局后任一方可提，等对方同意；赢者先行；提议 60 秒过期作废；`state.room.rematch` 下发待定提议）。
  - 接管：非房主每 5 秒检查房主引擎运行者的 presence——15 秒无声且本端已入座且已有棋局，就用当前棋局快照建引擎接管（`runner.since` 为接管时刻）。原房主重连后：收到现任房主的 `state`，比较 `runner.since`——更早的赢（平局比 clientId 小者赢）；输者让位、采用赢者的 state；赢者若发现对方 history 更长（自己断线期间下了更多手），则采用对方的 state 重建引擎。房主每 30 秒广播一次全量 `state`，丢包的着法广播可自愈。
- 房主引擎规则（`public/room-host.js`，旧 Room DO 规则的移植）：权威校验——只接受轮到该颜色、且 legalMoves 包含的着法，否则回 `{ t:'move_ack', seq, ok:false, msg }`（另有 `{ t:'error' }` 兜底，带 `for`）；着法、聊天、胜负广播给房间内所有连接；断线 60 秒内可凭同一 name 重连回座（名字 + 颜色即身份，不做密码）；一方认输 / 掉线超 60 秒未回判另一方胜；开新局只在双方同意后（见上）。
- 房间码：6 位数字。roomId（`crypto.randomUUID()`）是 Lobby 登记键，code 映射保存在 Lobby DO（code -> roomId）；MQTT 主题 secret 与 roomId 无关，另行随机生成。

## 心跳与断连（2026-12-05 MQTT 迁移后）
- **两层 presence，各管各的**：
  - 主题层（MQTT）：各端每 5 秒向主题发 `{ t: 'presence', name, clientId }`；对端 15 秒没收到某人的 presence 就判他掉线（房主引擎 `markDisconnected`，座位标 `connected: false`，不立即判负）；房主引擎每 5 秒 tick 一次，掉线超 60 秒未回且对方在线才判负（与旧规则相同）。房主本人掉线由另一端接管（见“房主选举与接管”）。
  - 服务端层（REST）：客户端入房报 `join`、每 15 秒报 `heartbeat`、离开报 `leave`；Lobby 以 60 秒内报过到为准算列表人数。REST presence 只影响列表显示，不影响对局内的掉线判定。
- **前端必须配合**：MQTT 断开后 mqtt.js 每 2 秒自动重连；60 秒断线宽限内同名续座（重连后拿全量 state，座位/颜色/棋局保留）；重连中显示状态，超宽限才判负。重连回来先发 `resync`、等 2 秒再广播自己的 state（房主），避免与现任房主抢话。
- **旧 WS 心跳已废弃**：Room DO 的 15 秒 ping / 45 秒超时已随 Room DO 删除；`{ t:'ping' }` / `{ t:'pong' }` 不再发、收到也忽略。

## 对手干净离开 vs 断连（2026-11-28）
- **主动离开**：客户端发 `{ t: 'leave', name }`（前端在“离开房间 / 回首页”确认后发送）并调 `POST /api/rooms/:id/presence { action: 'leave' }`。房主引擎：立即释放座位（**不走 60 秒断线宽限**），清掉此人的重开投票；向其余连接广播 `{ t: 'player_left', name }`（前端弹“对手已离开房间”，给 [等待] / [离开房间] 两个选择——等待就是留在房间里等新玩家进来）；进行中的对局**作废，不判胜负**（`{ t: 'gameover', winner: null, reason: '{name} 离开了房间，对局作废' }`）；广播新的全量 `state` 与 `players`。座位释放后新玩家可加入占空座，两人到齐后按重开提议流程开新局（终局后赢者先行；作废局无赢者时换先）。
- **断连仍走老路**：没发 `leave` 就断开（关页面、断网、切后台被系统杀掉），座位保留 60 秒，凭同名重连可回座；超 60 秒未回且对方在线才判对方胜。观战者离开只移除观战身份，不广播 `player_left`，不作废对局。匹配队列里发 `{ t: 'leave' }` 仍是出队（原有行为不变）。

## Worker 入口（src/worker.ts，2026-12-05 MQTT 迁移后）
- `GET /` 与静态资源：`env.ASSETS.fetch(request)`；SPA 单页（`not_found_handling = "single-page-application"`）。
- `POST /api/rooms`、`POST /api/rooms/join`、`POST /api/rooms/:id/presence`、`GET /api/rooms?game=`、`GET /api/health`。
- `POST /api/ai/chat`：AI 聊天代理（见下节）。
- `GET /ws/match`：101 升级后转给 Lobby DO（匹配队列）；非 WS 请求返回 426。**`/ws` 房间路由已删**（实时对局走 MQTT，不再经 Worker）。
- `wrangler.toml` 关键内容（以实际生成为准）：
  - name = "online-board-games"，main = "src/worker.ts"，compatibility_date = "2025-01-01"
  - durable_objects.bindings：只有 LOBBY class Lobby；DO 类声明用新式 `[exports.Lobby]`（type = "durable-object"，storage = "sqlite"）。注意：wrangler 4.169 已移除旧式 `[[durable_objects.migrations]]`（tag v1 / new_sqlite_classes），写了会被当作意外字段忽略、DO 类不被创建。
  - [assets] directory = "./public"，binding = "ASSETS"，not_found_handling = "single-page-application"

## AI 聊天代理（2026-12-05，`src/ai-proxy.ts`，前端只调自家接口）
- 入口：`POST /api/ai/chat`，请求体 `{ messages: [{ role: 'user'|'assistant', content }] }`，返回 `{ reply }`。只留最后 30 条、每条截断 4000 字符；非法体 400；非 POST 405。
- 上游：OpenAI 兼容接口，模型固定 `deepseek/deepseek-chat-v3`，`temperature 0.9`、`max_tokens 800`，服务端注入 system prompt（“棋”天大圣：风趣幽默的棋坛老友，精通象棋/围棋/五子棋，中文，回答简短生动，不胡编规则，不确定的直说不确定）。上游超时 60 秒；上游非 200 / 网络错 / 超时 / 空回复 → 502 `{ error: 'ai_upstream_error' }`。
- **模式（2026-12-12）**：请求体可带 `mode`：`chat`（默认，聊天人设，temp 0.9 / max_tokens 800）、`analyze`（终局复盘人设：90 字内一段话、点名关键手、末尾一句建议，temp 0.7 / 240）、`guide`（人机指点人设：只输出 JSON `{"move":"着法","reason":"30字内理由"}`，temp 0.3 / 180）。未知 mode 按 chat 处理。测试：`test/ai-proxy.test.js`（mock 上游，7 例）。`AI_API_KEY` Secret 用户已于 2026-12-12 前加好，线上 `/api/ai/chat` 实测返回真实回复（约 2.2 秒），不要再让用户加。
- **安全红线**：API key 与上游地址只从 Worker 环境变量读（`AI_API_KEY`、`AI_ENDPOINT`），绝不写进文件、仓库、记忆或日志；`ai-proxy.ts` 里不写死任何真实接口地址做 fallback。缺 env → 503 `{ error: 'ai_not_configured' }`，前端据此显示友好的“未配置”提示。
- **环境变量放法（2026-12-12 教训）**：`AI_API_KEY` 是 **Secret**，只放 Dashboard（Workers & Pages → online-board-games → Settings → Variables and Secrets），用户已加好，部署不会清 Secret。`AI_ENDPOINT` 不是秘密，已写进 `wrangler.toml` 的 `[vars]`；同时顶层 `keep_vars = true` 必须保留（写在任何 `[section]` 后面会被 TOML 归进那个表、构建直接失败，2026-12-12 踩过）——没有它，`wrangler deploy` 会把 Dashboard 里加的普通变量全部清掉（同日部署后 AI_ENDPOINT 被清、AI 接口全 503，就是这么来的）。不要再让用户去 Dashboard 加 AI_ENDPOINT。
- 已验证（2026-12-05）：总协调人用 curl 临时验证上游一次（key 只在命令里，用完即弃，不落盘）——HTTP 200，OpenAI 兼容 JSON，首响约 19.4 秒（冷启动）；代理本体用本地 mock 上游验证通过（正常 200 / 缺 env 503 / 非法体 400 / GET 405 / 上游 500 → 502 / 上游挂起 60.4 秒后 502 超时）；本地 wrangler dev 实测：无 env 时 `POST /api/ai/chat` → 503 `ai_not_configured`，配 mock env 时返回 mock 回复且上游收到模型与 system 人设。

## 前端要求（public/）
- 视图：首页（选棋：象棋/围棋/五子棋；每棋：快速匹配 / 创建房间 / 加入房间码 / 人机对战 / 新手教程；**在线服务器区**：公开房间列表）→ 房间视图（棋盘 + 右侧栏：双方信息、着法记录、聊天栏）→ 观战。
- 棋盘：Canvas 绘制，DPR 适配；动画：落子淡入+缩放、象棋走子滑动、提子淡出、最后一手标记、可落点提示、轮到你时棋盘边缘微光；支持鼠标与触摸。
- 声音：WebAudio 合成（落子、吃子/提子、将军、胜利/失败、聊天提示、轮到你），静音开关，首次交互后启用。
- 聊天：房间内实时，显示名字+时间，系统消息置灰，200 字限制，Enter 发送，自动滚到底。
- 人机：点“人机对战”先弹设置框——棋盘大小（小/中/大；象棋隐藏并注明标准棋盘）、难度 5 档（拉完了/NPC/人上人/顶级/夯，默认 NPC）、执子（执黑/执白/随机，象棋为执红/执黑/随机）；点“开始对弈”才开局。悔棋（仅人机），AI 思考时显示“思考中…”。
- 建房：点“创建房间”弹建房框——大小（小/中/大；象棋隐藏）、房间名（默认“{昵称}的房间”）、6 位房间码（可自定义，留空自动生成，只接受 6 位数字）、密码（可选，不填不设）、是否公开（默认勾选）。码被占（400 `code_taken`）toast“房间码已被占用，换一个”。
- 服务器区：首页列表显示公开可加入的房间（棋种、房间名、大小、人数、🔒表示有密码），点加入（有密码先弹密码框；密码错 toast“密码不对”并可重输，房间没了 toast“房间已经没了”）；每 15 秒自动刷新（仅首页可见时发请求）+ 手动刷新按钮；后端未就绪显示“服务器区暂不可用”，自动刷新失败不弹 toast。原房间码输入加入保留，密码房走码加入时 403 自动弹密码框再试。
- 赛后评价（纯前端，按 winner 与己方颜色算）：赢了显示“算你牛逼！”，输了显示“菜就多练”，和棋显示“平分秋色，再接再厉”；观战者不显示；对局作废（winner 为 null）按作废展示，不按输赢展示。
- 离开确认：对局进行中点“离开房间”或顶栏“‹ 首页”都先弹“确定要离开对局吗？离开后本局作废。”，取消留下，确认才离开（先发 `{ t:'leave' }` 再关连接）；对局已结束则直接离开，不再多问。
- 对手离开：收到 `{ t:'player_left', name }`（且对局未结束）弹框“对手已离开房间”，[等待]留在房间（等待遮罩显示房间码，等新对手加入）与 [离开房间] 两个选择。掉线不走这条（掉线仍按 60 秒重连宽限处理，超时判负走现有的 `gameover`）。
- 防弹回（2026-11-28 根治）：“‹ 首页”与“离开房间”走同一离开流程；`leaveRoom()` 清 AI 定时器与重连定时器、清 `session.ai/state/history`、置 `session.roomId/code` 为空；`handleServerMessage` 开头加 `session.mode !== 'online'` 守卫，`connectRoom` 回调加 `session.ws !== ws` 旧连接守卫，`startMatch` 的 `matched` 回调加 `session.matchWs !== ws` 守卫。离开后残留的定时器、重连、旧房间消息都不得再切回房间视图。
- 象棋指示（2026-11-28 定位并修复）：逻辑侧着法是 `{ from: [x, y], to: [x, y] }`（数组），x/y 映射本身一致，错在 app.js → boards.js 的接口形状：① `session.selected` 是 `[x, y]` 数组，boards.js 按 `{x, y}` 对象读 `meta.selected.x/.y` → NaN → 选中光环画不出来；② `lastMove.to` 是 `[x, y]` 数组，boards.js 判 `typeof lm.x === 'number'` 失败 → 最后一手标记画不出来；③ 切换选子时 `syncBoard({ hints: legalTargetsFrom(sx, sy) })` 传的是旧选中点坐标 → 提示点是上一个棋子的合法目标。修法：`syncBoard` 里把 selected 转成 `{x, y}` 对象、把 lastMove 归一化；boards.js 最后一手标记兼容 `to` 为数组；切换选子时用新选中点坐标取 hints。`legalTargetsFrom`（to[0]→x、to[1]→y）本身是对的。
- 乐观落子（2026-12-05）：点棋盘立即在本地落子并标 pending（带 seq，递增整数），收到 `move_ack ok:true` 或对应的 `move` 广播后去掉标记；`move_ack ok:false` 或 `error` 时回滚到上一次确认状态并 toast 提示；8 秒内既无 ack 也无广播，只去掉 pending 标记（不回滚棋子，服务端 state 同步时自然校准）。三棋都要。**诚实边界**：乐观回显只让“看起来”快，真正的网络延迟（内地到 Cloudflare 免费版的路由）代码改不了；心跳收紧 + 自动重连 + 减小消息体积是代码能做的全部。
- 断线自动重连（2026-12-05）：退避 1s / 2s / 5s（上限 15s），60 秒断线宽限内同名续座（重连后拿全量 state，座位/颜色/棋局保留）；重连中显示状态，超宽限才判负（服务端规则不变）。
- 服务器区（2026-12-05）：刷新用 no-store + 失败重试一次；状态行显示“刷新中 / 失败点重试 / 上次更新时间”，不要静默吞错；回首页立即刷新一次（旧要求保留）；每 15 秒自动刷新（仅首页可见时）。
- 移动端（2026-12-05）：房间视图底部常驻 棋盘 / 聊天 / 记录 三个切换 tab，任何时候一点回到棋盘；聊天/记录做成面板而非整页替换；聊天 tab 有未读角标（在棋盘页收到聊天消息时 +1，切换到聊天清零）。
- 入场动画（2026-12-05）：文字和卡片渐变总时长 ≤400ms（原约 0.8s 以上，砍到一半以下），保留轻微动效即可。
- 首页背景（2026-12-05，`math-bg.js`）：Canvas + requestAnimationFrame 画不断运动的三角函数曲线（正弦/余弦）与圆锥曲线（椭圆/抛物线/双曲线轮廓）；限制 devicePixelRatio ≤1.5、页面隐藏时暂停、尊重 `prefers-reduced-motion`（减弱动效时只画静态曲线）。
- 博客（2026-12-05，`public/blog/`）：静态博客，含网站介绍页（`about.html`）+ 各棋类科普文章（象棋、围棋、五子棋各 2 篇，共 6 篇，配内联 SVG 示意图；史实写“相传/多种说法”，不编造年份与数字；规则与 `shared/*.js` 一致）。首页顶栏、首页“怎么玩”列表、房间页顶栏都有入口（房间页入口新开标签页）。
- AI 悬浮窗（2026-12-05，`ai-chat.js`）：主界面和对局中都能点开聊天；只调自家 `POST /api/ai/chat`；未配置（503 `ai_not_configured`）时显示友好的“未配置”提示，不弹技术错误。对话记录存在本地浏览器 localStorage（`obg_ai_chat_history_v1`，最多 100 条），刷新/重开后恢复；面板顶栏有“清空记录”按钮；招呼语与未配置/报错提示不存入记录。
- 开局 PK 动效 + 终局音效（2026-12-05；2026-12-05 晚改为用户提供的四个文件夹，按文件夹名安排）：开局后（人机直接播，真人等双方都进入棋盘）播 VS/PK splash（双方名字 + 棋种，≤1.5 秒，可跳过，每局一次）；对局结束播音效。音效四组、每组每次随机挑一个：开局 `pk`（开局音乐：among-us-role-reveal / capcut-explosion / vv-bingbingbing）、胜利 `win`（成功音效随机播放：wtf / garfield-laugh / anime-wow / ohhhhhhh / yaaaaaaaay）、失败 `lose`（失败音效随机播放：gaia-aiya / auuuughhh-snore / baby-laughing / bruh / faaah / metal-pipe-clang / spongebob-fail / vine-boom）、象棋将军 `check`（象棋将军时音效：vv-bingbingbing，仅 1 个；`app.js` 落子后 `events.check` 为真时调 `playClip('check')`，失败回退合成提示音）。实现：`public/sound.js` 按需动态 import 对应分组的 base64 内嵌模块（`public/sounds/clips-pk.js` / `clips-win.js` / `clips-lose.js` / `clips-check.js`，首次交互时后台预热，3s 超时），data URI 失败时试 `./sounds/<key>.mp3` 文件，再失败回退 WebAudio 合成（`play('pk'/'fanfare'/'lose'/'check')`）。`app.js` 终局：赢调 `playClip('win')`、输调 `playClip('lose')`。**音源**：用户 2026-12-05 晚直接推到仓库根目录的四个文件夹（commit music）——开局音乐 / 成功音效随机播放 / 失败音效随机播放 / 象棋将军时音效；因 GitHub 推送通道只支持 UTF-8 文本、mp3 推不上去，且 Worker 静态资源只托管 `public/`、根目录文件不随站发布，故下载后 base64 内嵌进 `clips-*.js` 随站发布（与之前 myinstants 那套做法相同，旧三组已被替换：spiderman-meme-song、elevator-music、galaxy-meme 不再使用；`ohhhhhhh` 仍用 myinstants 的 `rap.mp3` 同名文件——用户文件夹里的 `ohhhhhhh.mp3` 与之一致，104820 字节）。**加载健壮性（2026-12-05 晚修过一次）**：用户反馈“失败没音效、胜利不是文件夹里的音”——根因是模块加载 3 秒超时且超时结果被永久缓存，内地慢网下 600KB 模块常下不完，整组音效当场失效、只剩合成回退。修法：超时放宽到 10 秒；`_loadCategory` 缓存底层 import Promise 而非 race 结果，超时只影响当次、下次调用能拿到已下好的模块；模块 URL 加 `?v=2` 破缓存（换音效后旧浏览器/边缘缓存仍返回旧模块）。修后线上实测：人机认输两次，失败音分别随机到 faaah、metal-pipe-clang，均播满全长，无报错。
- 教程：每棋 10 课（规则讲解 + 互动试一试，完成后打勾；含规则、术语、常见死活/杀法、实战要点），其中含局面谜题（五子棋一步成五 / 斜线成五 / 堵住冲四 / 眠三变冲四 / 跳三连成四 / 四三组合；象棋炮打中卒一步将军 / 炮打边马吃子得子 / 蹩马腿 / 相走田 / 解将 / 一步绝杀；围棋吃子 / 打吃 / 做眼基础 / 围空 / 连接 / 两只眼求活）。谜题解法须在 Node 下对 shared/* 逐手验证。
- 棋局处理模块（2026-12-05，情景训练，`public/scenarios.js`）：教程旁的第二个模式，与新手教程并列切换。预设局面，玩家从该局面起手与人机对弈，带目标提示和完成判定；8 个情景：五子棋防冲四 / 四三取胜；象棋一步杀 / 解将 / 车胜单士；围棋提子 / 打劫 / 做眼求活（打劫情景用 4 档 AI，因为 2/3 档常不提劫）。注意：本站五子棋无禁手规则，情景不设“禁手边缘”题，改为防四/双三/四三组合。完成状态记 localStorage，与教程打勾分开记。
- 响应式：手机竖屏棋盘满宽、侧栏折叠到底部页签（棋盘/聊天/记录）；桌面左右布局。深色木纹棋盘风格，中文界面。
- 昵称：首次进入时输入，localStorage 记住；无昵称则随机“棋友XXXX”。

## 2026-12-05 十三项修复（本轮，四线并行 + 总协调合并）
- 后端（`src/protocol.ts`、`src/room.ts`、`src/lobby.ts`、`src/worker.ts`、`test/backend.test.js`）：心跳 15s/45s；`move` 带 seq + `move_ack` 确认/拒绝；房主与新重开提议协议（`rematch_propose`/`accept`/`decline`，60 秒超时作废，`state.room.rematch` 下发待定提议，开新局重发 `joined`）；state 瘦身（全量只在加入/重连/开新局时发，落子只发增量）；Lobby 同步版本号 + 探针失败按“未知”处理；`GET /api/rooms` 带 `no-store`。
- 前端（`public/app.js`、`boards.js`、`style.css`、`sound.js`、`index.html`、新增 `ai-chat.js`、`math-bg.js`）：乐观落子 + 回滚、自动重连（退避 1s/2s/5s 上限 15s，60 秒宽限续座）、服务器区 no-store + 重试 + 状态行、新重开 UI（房主“重开一局”/终局“再来一局”、对方同意/取消框）、移动端底部三 tab + 面板、入场动画总时长 0.36s、数学背景、PK splash（1.5s 可跳过）+ 两段 mp3 预加载、AI 悬浮窗（未配置时友好提示）。
- 内容（`public/tutorial.js` 扩到每棋 10 课、新增 `public/scenarios.js` 8 个情景、新增 `public/blog/` 8 个文件）：见“前端要求”中教程/情景训练/博客三条；接入点在 `app.js`（`tutMode` 切换 + `openScenario`）与 `index.html`（三处博客入口）。
- AI（`src/ai-proxy.ts` + `shared/*.js` 难度加强）：见“AI 聊天代理”与“AI 难度 5 档”两节；胜率表已写进本合同。
- 合并时发现并修的两个前端接收侧缺口（后端线误报为“未接线”，实测分支已在，但有两处细节未对齐）：① `state` 处理仍读已废弃的 `room.rematchPending`，改为读 `room.rematch { by, kind }`，重进房间遇对方提议时弹同意/取消框（只在第一次得知时弹）；② `players` 广播带 host 但前端没同步，改为同步 `msg.host` 并立即重算重开按钮显隐；③ 对方已提议时点“再来一局”应为同意（原 `proposeRematch` 只会 toast“已有请求在等”）。
- 本轮验证（2026-12-05，本地）：`node --test` 53/53；`npm run typecheck` 通过；`wrangler deploy --dry-run` 通过（84.24 KiB）；本地 wrangler dev WS 冒烟 37/37（心跳 15s、move_ack、重连回座、房主重开同意/取消、终局再来一把赢者先手、重开后可落子、旧 rematch 忽略、房主交接、提议 60 秒过期、列表 no-store）+ 合并期额外冒烟 31/31（AI 代理 503 未配置、重连者从 `state.room.rematch` 看到提议并接受、静态资源 23 个 200、首页博客入口、app.js 情景接入）；AI 代理配 mock 上游端到端通过；教程逻辑 30/30、情景 33/33、DOM-stub 21/21（内容线验证）。**未做真机/真浏览器验证**：PK 外观、手机 tab 手感、背景流畅度、音效可听性、AI 悬浮窗渲染、情景训练全程走通——需主代理用浏览器复核后再上线。
- `node --test "test/*.test.js"` 全过（规则用例：五子棋五连/禁手不判断、象棋马腿炮隔子将帅照面、围棋提子/劫争/数子；AI 5 档用例：各档合法着法与耗时上限、战术局面；`test/backend.test.js` 覆盖 Room/Lobby 协议行为）。注意：Node 24.22.1 下 `node --test test/` 会把裸目录当模块路径报错，用 glob 形式。
- `npm run typecheck`（`tsc --noEmit --strict … src/*.ts`，见 package.json）通过；`npx wrangler deploy --dry-run` 通过（不实际部署）。
- 本地 WS 冒烟（改协议后必跑）：乐观落子 ack、断线重连续座、服务器区刷新、房主重开同意/取消、终局再来一把赢者先手、双人重开后可落子（回归项）、提议 60 秒过期、旧 rematch 消息被忽略。
- 所有文件 UTF-8，中文注释。不要提交 node_modules，不要写死任何密钥、域名。

## 2026-12-05 MQTT 混合迁移（本轮，用户选定方案 a）
- **为什么改**：内地联机延迟仍大。参考站 wuziqi.imqhc.top 是纯静态站 + MQTT over WSS 到公共 broker `wss://broker.emqx.io:8084/mqtt`（mqtt.js 4.3.7 从 360 baomitu CDN 加载），无自有对局服务器、无匹配、无服务端权威、无聊天。快的原因：落子只是一次 pub/sub，没有“客户端 → Cloudflare Worker/DO → 对方”的往返；Cloudflare 免费版在内地无节点，流量常经香港/新加坡/美国，延迟与丢包都高。EMQX 官方另有 **`broker-cn.emqx.io`（腾讯云上海）**，香港测 35ms；两节点不互通。
- **方案**：混合——Worker 只管房间列表/建房/加入/匹配，实时对局走 MQTT 国内节点。不是全抄参考站（要保留服务器区、密码房、房主权威、聊天、重开、断线判定）。
- **改动**：`src/util.ts`（新建，纯函数）、`src/lobby.ts`（重写：登记 + presence + 密码 + broker/secret）、`src/worker.ts`（删 `/ws` 与 ROOM 绑定，加 presence 路由）、`src/room.ts`（删，见上）、`src/protocol.ts`（CreateRoomResponse/JoinRoomResponse 加 broker/topic/secret/seats，删 ping/pong，加 MqttControlMessage）、`wrangler.toml`（删 ROOM 绑定；`[exports.Room]` 先删、后因构建报错又以 `state = "deleted"` 墓碑形式加回，见下）、`public/mqtt-room.js`（新建 RoomChannel）、`public/room-host.js`（新建房主引擎）、`public/mqtt.min.js`（新建，mqtt.js 4.3.7 UMD）、`public/app.js`（重接线：connectRoom/publishRoom/选举/接管/presence 心跳）、`index.html`（mqtt script 标签 + 页脚文案改“实时对局走 MQTT 国内节点”）、`test/mqtt-room.test.js`（新建）、`test/backend.test.js`（改 heartbeat 测试为 presence 测试）。
- **验证（2026-12-05，本地）**：`node --test` 73/73（53 旧 + 20 新）；`npm run typecheck` 通过；`wrangler deploy --dry-run` 通过（44 个资源，总上传 29.00 KiB / gzip 8.63 KiB；绑定只剩 LOBBY + ASSETS）。Layer 1 冒烟（wrangler dev + 真实 broker-cn，双 Node 客户端，完整对局：建房/加入/落子/聊天/认输/重开/断线重连/房主接管/快速匹配）**全部通过**。Layer 2 浏览器冒烟（真实 app.js，双上下文）：建房/加入/聊天/认输/重开已通；**棋盘点按落子曾 3 项失败，根因是测试在开局 PK 动画（1.5 秒）还没消失时就点了棋盘——动画盖住棋盘，点按只起“跳过”作用，产品行为，动画上写着“点击跳过”；测试已改为等动画消失再落子，待重跑**。
- **部署（2026-12-05 晚）**：推 main `38e7bf9b`（49 文件）后 Cloudflare 构建失败：`Durable Object exports reconciliation failed / orphaned_provisioned_namespace`——Room 的命名空间还在 Cloudflare 挂着，代码和配置里已删，须显式声明 deleted 墓碑退役。修法：`wrangler.toml` 加 `[exports.Room] type = "durable-object" state = "deleted"`（commit `f4123069`，只改这一个文件），构建成功，线上已是 MQTT 版（`mqtt.min.js` 返回真 JS，index.html 含 mqtt 引用）。
- **线上实测（2026-12-05 晚，本地 headless Chrome 对 qi.imqhc.top，双上下文 甲/乙）12/12 全过**：建房（码 826826）、双方入座、甲落子同步、乙落子同步、聊天、乙认输双侧结算（“菜就多练”/“算你牛逼”）、再来一局 0 手、赢家甲先行。云端浏览器同一套流程失败——云端浏览器网络连不上 broker-cn（两端“连接失败”），与产品无关（本机直测 broker-cn 通，684ms 往返）；线上实测须用能直连 broker-cn 的网络。途中两次“失败”是测试问题：乙点 (0,0) 角未落子，是乙侧 PK 动画未消失（只等了甲侧）——两侧都要等动画消失；再来一局须一方提议、另一方在弹出的提议框点“同意”（`#btn-rematch-accept`），双双点“再来一局”会撞成两个提议、开不了新局。
- **冒烟中修过的测试侧问题（不是产品 bug）**：① Node 冒烟第一次连不上 broker-cn（双节点 8 秒超时）——后证实是瞬时问题，同一段代码随后直连成功（本机出口代理偶发慢）；② 冒烟脚本的 `chat` 数组属性覆盖了 `chat()` 方法、`this.channel` 为空时 tick 里直接 publish 崩溃、满员房不应列入服务器区（旧行为：只列可加入的房）、重开后赢者是甲（黑方）不是乙（乙认输）——测试期望写反了。
- **冒烟中抓到的产品 bug（已修）**：`public/app.js` 一行注释写着 `rematch_*/leave`，`*/` 把块注释提前闭合，整页 JS 语法报错、页面动不了。修法：改写注释避开 `*/`。教训：`node --test` 不解析 app.js（浏览器模块），浏览器 JS 改完必须跑 `node --input-type=module --check < public/*.js`（现 17 个文件全过）再上浏览器测。
- **诚实边界**：① 公共 broker（broker-cn / broker.emqx.io）无鉴权、无 SLA、无 uptime 保证；房间靠 24 位随机主题 secret 隔离，无逐消息签名，知道 secret 就能发消息——v1 接受这个取舍，不许宣称“安全”。② broker 挂了或被墙，实时对局即断；回退方案是切回 Worker/DO（旧架构代码已删，需重写，不是一键开关）。③ 内地延迟改善是预期（上海节点），本机无法实测——最终以用户在洛阳实玩为准。④ 极少数情况下两人可能落在不同 broker 节点（国内/全球回退不一致），症状是“对方没反应”，presence 超时/重连后自愈。

## 2026-11-28 点测复修（线上实测发现的问题）
- **对手离开必须优先于结算框**：服务端先发 `player_left`、紧接着发 `gameover`（winner null，作废）。客户端收到作废的 gameover 时不得弹结算框——player_left 已弹过等待框（[等待] [离开房间]）的，只标状态为结束；没收到 player_left 的（例如重连后），用原因里的名字补一个等待框。`showGameOver` 里 winner 为 null 且原因含“离开/作废”时，标题与正文写“对局作废”，不得写“双方握手言和”（对方是走了，不是握手）。
- **作废/终局后重开要给提示**（2026-12-05：旧 `rematchPending` 投票字段已废弃，改走新协议 `state.room.rematch { by, kind }`；横幅要求不变）：重进房间的一方（没看到之前的 system 广播）据此在横幅看到“对方想再来一局，点「再来一局」同意”；本方已提议的看到“已发送重开请求，等对方确认”；终局且双方都在房里的默认横幅是“对局已结束，点「再来一局」重开一局”——对局结束后横幅不得直接藏起来，否则终局棋盘看着像卡住了。
- **“（你）”按本标签页入房名判定**：昵称存在 localStorage，多标签页共用——一个标签页改名会让另一个标签页把对手标成“（你）”。`session.myName` 在 connectRoom / startMatch / startAiGame 入房时固定，此后判“你”（玩家面板、聊天 mine 样式、聊天提示音）一律用它，不用 `getNickname()`。离开房间时清掉，下次入房重新取。
- **提示点走子后要清掉**：`syncBoard` 默认传 `hints: []`，只在调用方显式传 hints 时覆盖——boards.js 的 setState 是 Object.assign 合并，不传 hints 会保留上一次的提示点。
- **象棋最后一手标记画在棋子外圈**：金色圈画在 0.2 格会落在浅色棋子面上，对比太弱看着像没有标记；改成 0.52 格（棋子半径约 0.46 格），圈落在棋子外、木纹上才清楚。五子棋/围棋的石子深色，红圈画在石子内也清楚，保持 0.2 格。
- **回首页立即刷新服务器区**：`showView('home')` 时调一次 `refreshLobby(false)`，不只靠 15 秒定时刷新，否则刚建好的房 / 刚离开的房在列表里会滞留一会儿才变。

## 2026-12-12 终局动画 / AI 复盘指点 / 篆书主页（本轮，用户四项需求）
- **终局动画「胜负已分」**（`public/gameover-splash.js` + `public/gameover-img.js`）：分出胜负时结算框前先播约 1.9 秒动画——用户绿幕图抠图后的透明 WebP（1280 宽，base64 内嵌 JS，开局动态 import 预热）大字砸屏（缩放过冲+震屏+火花粒子），赢金色光晕、输暗红去饱和，下方小字「你 赢 了 / 你 输 了」（观战显示胜方），点击跳过；和棋不播（胜负未分）、作废不播。`prefers-reduced-motion` 只淡入淡出。动画期间对方提议重开不弹提议框（`settlementPending`，横幅+结算框「再来一局」已能同意），免得盖掉结算框。
- **结算框 AI 复盘**（死因/胜因）：动画播放同时并行发 `mode:'analyze'` 请求（棋谱压成回合列表，长局留头 15+尾 30 回合），结算框内「棋天大圣复盘」一段话填入；12 秒超时/AI 失败走本地复盘（按终局局面算：五连方向、认输、围棋数子差），标题改「本局复盘」不冒充 AI。和棋也复盘，作废不复盘。观战标题修为「X方获胜」（旧版误写「你输了」），观战不播胜负音。
- **AI 指点（仅人机，真人对战不加）**：房间按钮 `#btn-guide`「棋天大圣指点」，只在人机模式显示（`enterRoomView` 控制，真人房间 display:none 已实测）。局面序列化：五子棋/围棋文本棋盘（●○·，行号上→下、列字母左→右，围棋列跳 I、带提子与劫争禁着点），象棋棋子清单带 (x,y) 坐标。`mode:'guide'` 返回 JSON 后用 `parseMove` + `legalMoves` 校验合法性；不合法/联系不上退回本地 5 档引擎一步并在聊天栏说明（「大圣这步走不通，换这步试试」），不重试 AI。推荐点在棋盘上金色呼吸圈（`boards.js` meta.suggest，象棋起终点双圈），理由写聊天栏；落子/悔棋/终局/离开清圈。局面在等待期间变化则丢弃结果。
- **主页篆书滚动背景**（`public/home-fx.js` + `public/seal-font.css` + `seal-font-license.txt`）：《孟子·告子上》弈秋全文四行，战国中山王篆（敬峰中山王篆 JFZSKSealScript，SIL OFL 1.1）子集 woff2 base64 内嵌；缺字 弈/诲/鹄/围 用 NNV Trien（OFL）补齐并缩放对齐，字体改名 QiyouSeal（OFL 保留名要求），`unicode-range` 分流。文字从左往右缓缓滚动（translateX -50%→0 无缝循环，四行不同速度/大小/透明度），只在首页、页面隐藏暂停、reduced-motion 静态展示。**不要**把子集字体换回全量字体（2MB+），改文案先确认子集覆盖新字。
- **主页互动**（`home-fx.js`，参考 jiejoe.com 的好玩感但收着）：鼠标墨迹拖尾（金色墨点渐隐）、点空白处落黑/白子交替（涟漪+落子声，点按钮/输入框/链接/AI 窗不落子）、游戏卡片 3D 倾斜+光标光晕、主标题逐字接近浮起。DPR≤1.5、只在首页跑、reduced-motion 停拖尾/倾斜/标题。`showView` 启停，与 math-bg 同生命周期。index.html 给 style.css/seal-font.css/app.js 加了 `?v=20261212` 防旧缓存，改这三文件时记得 bump 版本号。
- 验证（2026-12-12 本地）：tests 80/80、typecheck、wrangler dry-run 通过；headless Chrome + mock AI 上游冒烟：篆书四行滚动/标题反应/卡片倾斜/点按落子、指点 H8+理由、指点兜底、认输动画（lose）→结算+复盘、再来一局、回首页篆书恢复、手机视口、真人房间无指点按钮、L5 代打赢拉完了的赢棋动画（win）→结算+复盘，全过无页面错误。
- **2026-12-12 下午用户反馈调整**：①卡片倾斜改 rAF 插值平滑跟随（不用 CSS transition 硬跟）；②墨迹拖尾缩短（ttl 约 0.36-0.62 秒）；③**去掉函数/圆锥曲线背景**（`math-bg.js` 不再被引用，文件留在仓库但别再接回）；④大厅点击任意处只留 480ms 短涟漪、不限间隔，**只有点「人机对战」才落子**（捕获阶段拦截，落黑/白子停留 + 落子声 + `sound.play('start')` 仿植物大战僵尸开始游戏的合成上行琶音，720ms 后再打开对局设置）；⑤转场动画 `public/transition.js`：进房间/打开教程时篆书「弈」幕布瞬间盖住、约 430ms 后向上扫开（视图逻辑同步完成，幕布纯视觉不延迟逻辑；多处调用方依赖 enterRoomView 同步完成，不要改成延迟执行）；去棋谱博客先盖幕布再跳转，博客页 `blog.css` 淡入；弹窗改 scale+上浮入场，视图切换淡入。index.html 资源版本 bump 到 `?v=20261212b`，app.js 里 home-fx 导入带同版本（sound.js 被多模块导入不要加版本，会拆成两个单例）。

## 已知坑（不要重蹈）
- `.board-overlay { display: flex }` 会覆盖浏览器对 `hidden` 属性的 `display: none`，遮罩会一直盖在棋盘上挡住全部点按——凡是用 `hidden` 控制的元素，若 CSS 里写了 `display`，必须另补一条 `[hidden] { display: none; }`（`#modal-root[hidden]` 与 `.board-overlay[hidden]` 已有此规则）。
- **块注释里不许出现 `*/`**：`public/app.js` 曾有一行 `rematch_*/leave` 写在 `/** */` 注释里，`*/` 提前闭合注释，整页 JS 语法报错。写注释时避开 `*/`（用 `rematch_propose 等` 或 `rematch/leave`）。
- **开局 PK 动画盖住棋盘 1.5 秒**：动画期间点按只起“跳过”作用，不落子（设计如此，动画上写着“点击跳过”）。浏览器冒烟/点测时，等 `#pk-splash` 消失（`hidden` 为 true）再点棋盘，否则第一手会被动画吃掉。**动画在双方客户端都会出现，两边都要等**（只等甲侧，乙侧第一手会被乙的动画吃掉）。
- **删 Durable Object 类必须留 deleted 墓碑**：只删代码和绑定不够，Cloudflare 部署会在 `exports reconciliation` 报 `orphaned_provisioned_namespace` 失败。须在 `wrangler.toml` 保留 `[exports.Room] type = "durable-object" state = "deleted"`（2026-12-05 因此构建失败一次，补墓碑后才部署成功）。
- **再来一局是“提议→同意”，不是双方各点一次“再来一局”**：一方点 `#btn-over-rematch` 发提议，对方弹出的提议框里点 `#btn-rematch-accept`（“同意”）才开新局；双双点“再来一局”会撞成两个提议、开不了新局。
- 前端模块 reachable from productionModule 必须永不使用 `import.meta`（见 cf-vps-monitor 的教训，同理）。
- wrangler `[assets]` 只托管 `public/`，浏览器端共享模块走 `public/shared/`（`scripts/sync-shared.mjs` 同步，生成物不提交）。
- 并行改文件时 `wrangler dev` 的文件监听会 reload 并杀掉全部 WS 连接、取消待触发的闹钟——本地联调冒烟时用冻结快照测，不要边改边测。
- `public/shared/` 是 `scripts/sync-shared.mjs` 从 `shared/` 同步的生成物，不提交——但它会过期：2026-12-05 内容线验证时发现它还是旧版（旧 3 档象棋 AI、未修的 15 路五子棋），改完 `shared/*.js` 后务必跑一次 `node scripts/sync-shared.mjs` 再验证。

## 免费版注意事项（2026-11-28 核查，Cloudflare 官方定价页）
- 用户账号是 Workers Free（此前 flare-stack-blog 已撞上 5 个 cron 触发器上限 10072）。本项目没有 cron 触发器，不受该上限影响。
- 免费版可用 Durable Objects，但仅限 SQLite 后端——本合同用的新式 `[exports.*]` 声明（storage = "sqlite"）正好符合，不可改用 KV 后端（KV 后端仅付费版）。
- 免费额度：DO 请求 100,000/天，时长 13,000 GB-s/天。Room DO 的 WebSocket 必须用 Hibernation API（`state.acceptWebSocket()`），否则连接保持期间对象常驻内存、持续计费，很快烧完免费时长；用 Hibernation API 后空闲对象可被回收、连接由边缘保持，来消息时再唤醒。房间内存态（如座位、连接）不要只放内存——重连恢复所需的状态要能从 DO 存储或 `serializeAttachment` 恢复。
- 部署认证注意：用户 2026-11-28 当天报过 Cloudflare API Token 已满 50 个上限，部署如需新建 Token 会失败，先复用已有 Token 或删掉不用的再建。

## 2026-12-12 晚第三轮：PK 闪现修复 / 四种新棋 / 音乐灵动岛 / 每日一言
- **PK 闪现多次根因**：开局全量 `state` 连发，旧判定 `freshGame = ... || session.pkShown` 把「已播」误判为新局反复重置标记重播；重连中途加入也补播。修复：freshGame 去掉 pkShown 条件；`maybePkSplash` 要求 history 为空（重连不补播，再来一局经 freshGame 重置仍播）；`showPkSplash` 幂等（dataset.showing 标记，**新建 div 的 hidden 默认为 false，不能用 hidden 判断在播**——曾因此 PK 层空盖棋盘挡点按）。
- **新增四棋**（用户选定跳棋=中国跳棋六角星）：井字棋（黑×先，winLine）、国际象棋（白先，全规则含易位/吃过路兵/升变/逼和/三次重复，perft 20/400/8902 验证）、飞行棋（红先，确定性 LCG 骰子在 state.rngState，房主权威下客方乐观掷骰与房主一致；安全格/同色跳/飞线约定见 shared/ludo.js 头注释）、中国跳棋（黑先，轴向坐标 q,r，121 格，state.pieces 黑白各 10 子，着法 {path} 连跳全路径，进对方营地不得再出；无防堵营规则，随机对手子堵营是固有现象）。四棋同享：真人匹配/房间、人机五档、终局动画、AI 复盘、AI 指点（仅人机）、教程每棋 6 课、情景每棋 2 个、博客每棋 2 篇。固定棋盘 size 约定：tictactoe 3 / chess 8 / checkers 8（不透明）/ ludo 15。
- **音乐窗口 + 灵动岛**（`public/music.js` + `public/dock.js`）：右下角「音乐」在「聊天」左，两窗互斥（dock 注册表，弹出 pop-in/收起 pop-out 动画）。播放走用户 music.imqhc.top 的 Meting 风格接口（types=search/url/pic，CORS 全开；**该接口有 nginx 限流，测试别连打**），直链失败走其 /audio-proxy。播放时顶部灵动岛（旋转封面+歌名+律动条+暂停/下一首，点岛开音乐窗）。
- **每日一言**（`public/quotes.js`，40 条棋类名言按日轮换，顶栏右上，窄屏隐藏）；**滑动栏**改深色木纹+金色滑块贴合站内。
- **人机流程再改**：点「人机对战」落子后**立即**打开设置（不停留、不拦截）；点「开始对弈」停留约 0.95 秒响开始音效（`sound.play('start')` 合成仿 PvZ，**原版音频是版权素材未放入**，用户把 mp3 放仓库可换）+ 屏幕明暗交替（transition.js startFlash），声音结束进对局。
- 验证：tests 144/144、typecheck、本地冒烟（新棋人机走子/音乐互斥/每日一言/开局闪烁/跳棋六角星选子走子/教程列表）全过。资源版本 `?v=20261212c`。

- **音乐多源修复（2026-12-12 晚，用户报放不了/无封面歌词）**：根因 music.imqhc.top 源站 521 宕机。改 Worker 多源代理 `src/music-proxy.ts`（GET /api/music/search|url|pic|lyric）：网易云上游 163.hyc.moe → api.i-meto.com → music.imqhc.top → GD 音乐台自动切换；酷我直连（search.kuwo.cn 伪 JSON 正则解析、antiserver 取直链、m.kuwo.cn 歌词转 LRC）。前端音源 聚合/网易云/酷我，封面+歌词并行取，面板歌词滚动高亮、灵动岛显示当前歌词行，放不了自动跳下一首（最多连跳 3 首）。本地 miniflare fetch 过出口代理 TLS 失败测不了上游，靠线上验证。资源 `?v=20261212d`。
- **音乐记录+付费跨源+PvZ原版音（2026-12-12 22:07 用户语音）**：搜索记录保留5条（localStorage obg_music_search_history，可清空）、歌单/当前曲/音源本地保留（obg_music_state），重开恢复不用再搜；爆火搜索词池28个每天轮换6个不重复；灵动岛歌词字号9.5px。付费歌：实测 GD/chksz/念心/oiapi 等付费源均已失效或付费返回空，改跨源匹配——/api/music/url 带 name/artist，本源拿不到直链时去另一源找同名同歌手完整版（网易云付费→酷我）。胜利音新增 pvz-win（用户 aigei_com.mp3，权重3倍，clips-win ?v=3）；开局原版音 clips-start.js（losemusic 先响2秒后 evillaugh 叠入，总5.64秒明暗交替，点屏幕跳过，静音/失败回退合成）。资源 ?v=20261212e。
- **落子聚光转场+音乐提速（2026-12-12 22:49）**：点人机落的 DOM 棋子（#ai-stone z180）保留到转场结束（取消设置则消失）；开局转场灰暗从四周收拢到棋子处聚光（1.7s 收拢、5Hz 明暗快闪、rAF radial-gradient，transition startFlash spot 参数）。音乐提速：网易云双上游竞速、聚合搜索酷我最多等1.4s、Worker 边缘缓存（搜索10min/直链5min）、前端预取下一首直链+urlCache。?v=20261212f。

## 2026-12-19 用户九项调整（音乐/聊天外点收起、转场改版、随机名等）
- **外点收起**：音乐/聊天窗打开后点界面外空白处自动收起（`dock.js` 全局 pointerdown，面板内/两个悬浮按钮/灵动岛上不收，聊天按钮文案经 onClose 复位）。
- **音乐保留选中歌**：`obg_music_state` 增加 `position`（播放进度，暂停/每 5 秒/关页面时存）；重开页面恢复队列+选中曲为暂停待播（面板与灵动岛都显示），点播放才取直链播放并跳回上次进度（不自动播放）。注意 beforeunload 会用内存状态覆盖存档——内存与存档本就一致，测试播种须用 evaluateOnNewDocument。
- **灵动岛透明+歌词可读**：背景 rgba(18,13,5,0.52)+blur(14px) saturate，歌名/歌词改亮色+多层黑阴影。
- **音量调节**：音乐面板音量滑杆（0-100%+图标+百分比），`obg_music_volume` 记住。
- **开局音渐弱**：evillaugh 2 秒叠入时 losemusic 约 1.2 秒淡出到 0 后停（音量复位供下次）。
- **开局仪式改版**（`transition.js startFlash`）：明暗闪烁（前约 1.6 秒）→ 亮点聚焦棋子（暗圈收拢、棋子处亮团，修了旧版 `#start-flash` CSS 动画 fill 把 opacity 压回 0 导致聚光层不可见的 bug，聚光模式加 `.spot` 类关动画）→ 幕布由上往下落下来覆盖 → 幕布下切进对局 → 幕布由下往上揭开。点屏跳过。
- **取消落子淡出+滚动跟随**：棋子改页面坐标 absolute 锚定（`.ai-stone` 类，原 `#ai-stone` id 保留给活动棋子）；取消设置时 1.6 秒淡出缩小并立即解锁滚动，淡出中滚轮滚动棋子随页面走。淡出前须摘入场动画+强制 reflow，否则 transition 被动画填充吞掉瞬间消失。设置打开期间仍锁滚动（用户 2026-12-12 要求不变）。
- **转场统一**：幕布一律由上往下落下来覆盖（0.56s）→ 由下往上揭开（0.62s），只动 transform+will-change。博客双向转场：`public/blog/blog-transition.js`+`blog.css` 幕布样式，16 个博客页都接；sessionStorage `obg_curtain` 标记接力（to-blog/to-home），对面页面打开时揭幕。`coverReveal` 仍是视图同步切好后盖幕（enterRoomView 同步约束不变），幕布落下期间新视图底部短暂可见，属取舍。
- **动画流畅**：终局动画去掉大图 blur 关键帧、粒子不用 shadowBlur（改半透明光晕圆）、粒子层 DPR 上限 1.25、will-change/translateZ(0)。
- **随机名**：词池换成 老叟戏顽童/老鼠洗完头/我就炸鱼你气不气/张雪峰老师/棋吧 + 四位随机数（老用户已存昵称不变，点「随机一个」才换）。
- 资源版本 `?v=20261219a`。本地验证：tests 144/144；headless Chrome 本地冒烟 25/25（mock 音乐接口）。

## 2026-12-19 晚第二轮十三项（转场先盖后切/连线轨迹/灵动岛拖动/中英切换等）
- **开局跳过衔接**：人机开始对弈后点任意处跳过，不硬切——平滑衔接到幕布落下覆盖再揭开进对局；跳过时开局音（losemusic/evillaugh）约 450ms 快速渐弱（`sound.fadeOutStart`），VS 音效在开局音刚结束/渐弱时压到六成音量（`sound.startSoundRecent` + `playClip(kind, volume)`），不叠打。正常不跳过时 VS 在幕布揭开后才播（`whenRevealed`），与开局音天然错开。
- **棋子被幕布盖住**：落子棋子 z-index 180→168，低于幕布 170（仍高于设置弹窗 100、闪烁层 165）；幕布落下时棋子一并被盖住消失，揭开进对局时已清除。
- **所有转场先盖后切**：`showView` 改为先 `coverThen` 盖稳再 `applyView` 切视图（进房间/教程/回首页/语言切换/博客双向一致）；同步初始化（enterRoomView、MQTT 连接）照常先跑，只有视觉切换延到盖稳后，不破坏房间时序。`coverReveal` 兼容旧调用但语义已是先盖后揭。PK/VS splash 经 `whenRevealed` 排队，绝不在幕布下播放。
- **飞行棋点不中修复**（boards.js）：根因基地/终点飞机小数坐标压格交界、floor 取格与 app round 对格不一致，半边点不中；改像素距离最近飞机命中+扩大半径、重叠优先可移动飞机、点击立即高亮反馈、动画锁定缩短。
- **选区颜色**：`::selection` 木纹金 rgba(212,162,78,0.55)+亮字阴影。
- **灵动岛拖动+缩小**：只能横着拖（>6px 阈值区分点击，按钮不误触），位置存 `obg_island_x`（视口比例），刷新恢复、resize 钳制；岛上 −/+ 按钮切换 mini（只剩封面+播放），状态存 `obg_island_mini`。
- **音乐/聊天半透明**：悬浮按钮与面板背景约 50% 透明+blur，文字亮色+阴影保证可读。
- **五子棋/井字棋连线轨迹**：终局双方停手（session.over 锁落子与 AI），先播连线轨迹（boards `animateWinLine(line)` 约 0.9 秒逐子点亮+金线，点棋盘跳过），再弹「胜负已分」，最后结算框；顺序固定。人机与真人一致（真人靠终局 state 棋盘算五连/井字 winLine）。
- **昵称取消**：昵称弹窗加「取消」，不改昵称直接关。
- **VS 淡出**：PK splash 显示约 1.15 秒后 0.35 秒淡出消失（点击跳过也走淡出），不拖沓。
- **教程更详细**：五子棋/象棋/围棋 10→12 课，井字棋/国际象棋/跳棋/飞行棋 6→8 课（每棋新增操作课+技巧课，正文扩充），共 68 课，情景 16 个。
- **中/英切换**（`public/i18n.js`）：默认按浏览器语言（zh 开头中文、否则英文、无从判断默认中文），顶栏 EN/中文 按钮切换带幕布转场，选择存 `obg_lang`。界面主要文案（大厅/房间/设置/音乐/聊天/教程/情景/结算/按钮/提示）双语；随机昵称英文模式用趣味英文词+四位随机数（FishBlaster 等）；AI 请求带 `lang`，英文模式复盘/指点/聊天全英文（ai-proxy 三种 mode 英文 system prompt，guide 仍只输出 JSON、reason 英文）。象棋棋子汉字、博客文章保持中文（专名/静态文章）。
- **标题大+滚动缩小**：主页标题 clamp(36px,7.5vw,62px)，滚动 0→260px 平滑缩到 0.62 倍（rAF 插值 --hero-scale）。
- 资源版本 `?v=20261219b`。本地验证：tests 148/148（ai-proxy 新增 lang 用例 4 个）。

## 2026-12-19 晚第三轮：转场去重 / 小机器人 / 新动效 / 灵动岛丝滑
- **转场重复根因与修复**：旧版一次切换叠两三层幕布——`showView` 先 `coverThen` 盖一次，`applyView` 里又 `coverReveal` 盖第二次；人机开局 `startFlash` 幕布下 `startAiGame` 异步 `loadShared` 后才 `enterRoomView→showView`，再排第三次。修复：`applyView` 不再盖幕；`transition.js` 状态机按 key 去重（view/lang/blog/start-flash）、`covered` 期间内部切视图直接切、`coverThen/startFlash` 支持异步 cb（等 Promise 完成上限 4 秒再揭开，app.js 开局回调返回 `startAiGame` Promise）；`pendingView` 等待中重复 `showView` 直接返回不提前切；`startFlash` 全局防重入，跳过只衔接一次。幕布元素 `dataset.count` 记盖幕次数供实测计数。每条路径（人机跳过/完整仪式、进教程、回首页、语言切换、创建房间、加入房间码、离开房间、博客双向）实测幕布次数=1。
- **棋天大圣入口提亮**：`dock.js` 注入样式 + `style.css` 基础样式改接近实心亮金渐变（alpha 0.94-0.96）+深棕粗字+外发光+hover 上浮变亮，与音乐半透明玻璃区分。
- **新动效**（参考 JIEJOE-WEB-Tutorial 组织 24 个 MIT 仓库，借鉴思路自己实现）：磁力落子框（018-magnetic-pointer：金色四角框 lerp 滞后跟随鼠标，悬停按钮/卡片吸附框住，触屏/reduced-motion 不出现，只在首页）、磁性按钮（快速匹配主按钮被鼠标吸附最大约 4px、离开弹性回位）、主按钮流光扫过、卡片图标错峰浮动、滚动显现（服务器区/怎么玩 IntersectionObserver 上浮淡入，无 JS 不藏内容）。都在 `home-fx.js` + `style.css`。
- **小机器人「小弈」**（`public/robot.js`，状态机分层思路参考 blessonism/grok-icon-study——该仓库无 LICENSE、素材归 xAI，只学架构，SVG 造型与代码全部原创）：左下角（移动端缩小抬高避页签），状态优先级 win/lose>happy>thinking>talk>groove>sleep>gaze>idle；待机呼吸+眨眼/偶尔 wink、鼠标靠近注视跟随（rAF 节流写 CSS 变量）、点击开心跳、落子思考（棋盘点按+着法记录 MutationObserver）、赢庆祝（跳+挥臂+星星）/输沮丧（垂头，app.js `robotEvent` 触发，临时状态按优先级不被 thinking 盖掉）、音乐播放律动（观察灵动岛 playing 类）、打开 AI 聊天说话（观察面板 hidden）、无操作 60 秒打盹 Zzz；气泡文案中英双语；页面隐藏暂停动画，reduced-motion 静止。
- **灵动岛缩放丝滑**：mini 切换不再 `display:none` 跳变——文字/律动条/下一首 `max-width+opacity` 渐收、封面尺寸过渡、岛 `left/padding/gap` 同速过渡；切换前关过渡量最终宽度，以中心为锚同步动画 left 与内容收放；拖动时关过渡跟手。实测宽度采样渐变（357→138 / 138→357 中间值连续）。
- 资源版本 `?v=20261219c`（dock.js 两处 import 同步加版本、同 URL 不拆单例）。本地验证：tests 148/148；headless Chrome 冒烟 28/28 + 路径补测 9/9（mock 音乐/AI/房间接口）。

## 2026-12-19 晚第四轮：Grok bot 形象 / 博客英文
- **小机器人改 Grok bot 形象**（用户原话「完全是 grok bot 的形象」）：`public/robot.js` 重绘为黑色圆润 blob 身体 + 两只白色多边形竖眼 + 高光（造型特征参考 blessonism/grok-icon-study，SVG/CSS 原创重绘，不复制其素材/几何数据/代码，该仓无 LICENSE、素材归 xAI）；去掉天线/耳朵/手臂/躯干。状态保留全部：待机 squash 呼吸+眨眼/wink、注视跟随（整组眼睛平移）、点击开心（弯弯眼+小嘴+跳）、落子思考（眼睛上瞟缩小+点头）、赢庆祝（跳+星星）/输沮丧（斜眼+垂头）、音乐律动、聊天说话（小嘴开合）、60 秒打盹 Zzz。
- **博客英文修复**（用户报切英文后进博客又变中文）：根因博客独立静态页没读语言。新增 `public/blog/blog-i18n.js`（16 页 head 加载）：读与主站同一 `obg_lang`（无记录按浏览器语言检测，与主站一致），英文模式先隐藏 body、DOM 就绪后按 555 条词典整页翻译（标题/meta/导航/正文全英文）再显示，不闪中文；导航加 EN/中文切换按钮，写回 `obg_lang` 与主站同步，切换幕布转场一次；切回中文走幕布盖稳后 reload 还原。中文模式保持原文。
- 资源版本 `?v=20261219d`。本地验证：tests 148/148；headless Chrome 冒烟 23/23（博客 16 页英文零中文残留、博客内中英切换同步、回大厅英文不丢、机器人 blob 形象+happy/win/lose 状态、无页面错误）。

## 2026-12-19 晚第五轮：机器人再贴近 Grok bot / 入站加载动画
- **机器人形象再调**（用户重复强调参考 blessonism/grok-icon-study）：对照其特征原创重绘——身体改圆顶 dome 轮廓（上圆下宽、底部微平）、眼睛改大幅右倾约 26° 的白色圆角胶囊（更大、间距与倾角贴近原版）、高光减弱、去掉腮红（原版无）、嘴只在开心/说话/思考时小幅出现；呼吸改弹簧式 squash+微旋转，注视（gaze）加 curious 式身体左右侧倾。状态全保留。仍不复制该仓素材/几何数据/代码（无 LICENSE、素材归 xAI）。
- **入站加载动画**（参考 JIEJOE-WEB-Tutorial 的 014-snake-loading 小蛇描边 + 019-slash-loading 斩切开屏 + 011 SVG 描边思路，自己实现，无 GSAP）：`index.html` 内联临界 CSS+标记+脚本，首帧即显——金色小蛇沿 8 字轨迹描边游动（SVG stroke-dashoffset）、篆书「弈秋」+标题逐字浮起、中英跟随 `obg_lang`/浏览器语言、百分比进度；app 初始化完成发 `obg:ready`（或 window load）且最少展示 650ms 后进度到 100、小蛇收成一颗黑子、整层 clip-path 斜切揭开（0.58s）退场，最长 2.6s 强制退场不卡人；只播一次，不与转场幕布叠加（从博客回大厅走幕布揭开时跳过加载层）；`prefers-reduced-motion` 直接跳过。`window.__obgLoader` 记 shown/skipped/doneAt 供实测。
- 资源版本 `?v=20261219e`。本地验证：tests 148/148；headless Chrome 冒烟：加载层出现→约 0.97s 退场→主页可用、刷新只播一次且幕布计数 0、机器人斜眼胶囊+状态触发、无页面错误。

## 2026-12-19 晚第六轮：世界棋局（新项目，单人 vs AI 沙盘推演）
- **来源与定位**：用户要求增添新项目「世界棋局」，参考 Bilibili UP 主「万家灯火几十年」合集「地图沙盘推演动画」的视觉语言（深色底图、势力分色发光描边、领土扩张染色、年份时间轴、兵力数字、主势力大字压图）；视频无游戏规则，玩法本站原创，不复制其画面/素材。真人联机本轮不做，单人 vs AI。
- **地图与势力**：`shared/world.js`（纯函数、确定性 LCG 随机、9 个单测）：36 块领地（原创简化多边形，viewBox 1000x540）、相邻含跨海航线（白令海峡阿拉斯加—西伯利亚、大西洋巴西—西非、太平洋诸岛—美国西部/日本）；8 个可选势力（中国/美国/俄罗斯/欧盟/印度/巴西/日本/非洲联盟，各有特性：收入/进攻/防守/贸易/人口/中立加成/岛链/成长），其余领地中立驻军。
- **玩法**：回合=一年（2026 起）；玩家按领地收入得预备队，增兵、进攻相邻领地（兵力对比+随机结算，出发地留 1 兵，派出数滑杆可选）；结束回合后 7 个 AI 势力依次增兵边境、按难度五档（沿用拉完了→夯，进攻次数/胜算门槛/针对玩家程度递增，只打有胜算目标不送人头）扩张进攻，战报逐步动画染色+高亮；随机事件 6 种（丰收/科技突破/经济危机/联盟增援/边境叛乱/经济腾飞）弹窗+战报。胜负：占 60% 领地获胜、领地全失判负、2045 年后按领地排名结算；终局接「胜负已分」动画+结算卡（排行/再来一局/回首页）。模拟校准：被动玩家在低难度多撑到结算年，高难度 AI 约 2033–2046 年分胜负。
- **界面**（`public/world.js` + style.css 世界棋局段 + index.html 卡片/视图）：大厅第 8 张卡片；选势力（特性/初始领地兵力）+五档难度+玩法说明弹窗；地图 SVG 分色发光、领地名+兵力数字、主势力大字压图、年份进度条、拖动平移/滚轮与按钮缩放、点选领地信息/增兵/进攻确认；右侧栏预备队/收入/领地/总兵力、势力排行、战报；手机单列布局、领地字号放大。音效复用 sound（进攻/攻占/事件/胜负），机器人联动（开局开心、进攻思考/开心、AI 攻占玩家领地思考、终局 win/lose）。中英双语全覆盖（势力/领地/事件/战报/结算，world.js 内置词典 + i18n.js 卡片文案）。博客新增 `world-conquest.html` 并加入博客首页与 blog-i18n 词典（英文零残留实测）。
- **接线注意**：`scripts/sync-shared.mjs` 同步名单已加 world.js（否则 public/shared 缺文件、线上加载失败）；app.js VIEWS 加 world、wireHome 对 world 卡片单独接线（不走匹配/房间）；robot.js 版本号 app 与 world 两处 import 必须一致（同单例）。
- 资源版本 `?v=20261219f`。本地验证：tests 157/157（新增 world 9 例）；headless Chrome 冒烟 16/16（选势力/增兵/进攻/结束回合 AI 行动年份推进/战报事件/中英切换/移动视口/博客英文、无页面错误）。

## 2026-12-19 晚第七轮：世界棋局地图轮廓精度升级
- **数据来源**：Natural Earth 1:50m Admin-0 Countries（public domain，https://www.naturalearthdata.com/about/terms-of-use/ ），下载 GeoJSON 后按现有 36 块领地聚合国家多边形（大国按经线裁剪：中国 108°E 分东西、美国 100°W 分东西、俄罗斯 60°E 分西部/西伯利亚；阿拉斯加/夏威夷按位置拆分），Douglas-Peucker 抽稀容差 0.1 度、等距圆柱投影到 viewBox 1000x540（纬度裁 -58..83.5），生成 `public/world-map-data.js`（166KB，36 条合并 path、约 1.43 万个节点，含手选标签坐标）。领地 id/相邻/势力分布/玩法逻辑不变，`shared/world.js` 未动（粗多边形 poly 仅作数据未加载时回退）。
- **接线**：`public/world.js` 懒加载地图数据（进世界棋局视图时后台预载、点开始推演时 await，不拖慢首页）；小领地（冰岛/英伦/朝鲜/日本/马达加斯加/新西兰/太平洋诸岛/中美洲）加透明扩大命中圈；CSS 描边选择器 polygon+path 双覆盖、描边略细（1.1）避免小岛糊团。博客《世界棋局》加一句数据来源并同步 blog-i18n 英文词典。
- 资源版本 `?v=20261219g`。本地验证：tests 157/157；headless Chrome 冒烟 16/16（36 path、path 数据 167760 字符、点选中国东部/朝鲜进攻/日本命中/冰岛、增兵、结束回合 AI 行动年份推进 2027、缩放、移动视口、无页面错误），全图+放大截图确认海岸线/半岛/岛屿清晰。

## 2026-12-26 三项：真实加载进度 / 火柴人小弈 / 世界棋局大改
- **入站加载真实进度**（`public/index.html` 内联脚本）：进度=真实里程碑加权（style.css/seal-font.css 各 5、document.fonts.ready 5、DOMContentLoaded 5、关键 JS 资源 55 按已完成/19、obg:ready 25），PerformanceObserver buffered+初始扫描计资源完成；显示值平滑追赶但硬 clamp 不超过真实值、单调不回退；完成条件 ready 且资源齐且字体/DOM 就绪，或 window load；去掉旧 min 650ms 假等待，仅 200ms 防闪烁下限；7 秒兜底超时诚实收尾（`__obgLoader.timedOut`+`realAtTimeout` 标记，不冒充真实完成）。`window.__obgLoader` 记 samples/milestones/resources 供实测。注意 JS_KEYS 与 app.js 静态 import 链耦合，新增静态 import 须同步清单（漏加时 ready 补齐仍到 100%，仅中途占比略偏）。实测：正常 doneAt≈608ms（ready 后 13ms 退场）；拦截延迟 app.js 1.8s 时进度停在 17% 不假跑、资源到达后才冲完，shown≤real 违规 0。
- **小弈换火柴人**（`public/robot.js` 重写，Canvas+rAF 物理）：原创金色火柴人（空心圆头+小揪揪、两段式四肢肘/膝 IK、红围巾弹簧尾、棋子吊坠），动作语言借鉴 Alan Becker 火柴人动画的流畅感（弹簧姿态参数 240Hz 子步、关节延迟跟随、拉伸挤压、跳跃重力弹道+落地缓冲），造型/代码全部原创，不复制其角色/素材。状态与触发全保留（idle/gaze/happy/thinking/win/lose/groove/talk/sleep，优先级与 60s 打盹不变），每状态有肢体动作（摸下巴思考、连跳挥臂庆祝、坐地垂头、116BPM 律动、站着点头打盹等）；名字仍「小弈」，双语文案不变。reduced-motion 静态一帧，页面隐藏停 rAF。实测 57.7–59.2fps、p95 帧时 16.8ms、自耗时约 0.5ms/帧；跳跃 hipY 逐帧连续曲线（蓄力下蹲→腾空拉伸→落地挤压）。
- **世界棋局大改**（`shared/world.js`+`public/world.js`+`public/world-map-data.js` 重写/重生成）：领地 36→71 块（Natural Earth 1:50m 重新聚合，大国经纬线多切，中国 4/美国 4/俄罗斯 5 等；数据 176,744 字节懒加载本地 6–15ms；小领地分级标签+扩大命中圈+双指捏合缩放）。新动作统一 applyAction（玩家+AI）：贸易（花 2、双方各得至多 +10、接壤且近 2 年未交战、同对冷却 3 年、每年≤2 次）、基建投资（花 8 永久 +1 收入、≤3 级）、科技（花 10 攻防 +4%、≤5 级）、停战（花 4、3 年互不侵犯、强敌拒绝退一半）。每动作有动画（增兵上浮、贸易金币双向流、基建柱状生长、科技粒子、停战标记），进攻红色弧线箭头（线宽/粒子 3–12 反映兵力）+攻占插旗/失败退兵，AI 逐动作播放可跳过。重大事件命名（会战投入≥30/首都陷落/贸易枢纽易主/势力灭亡/停战协定，中英双语，横幅+战报高亮+事件史，同类同地 3 年去重）。平衡吸收 2026-12-21 v2 草案教训（AI 收入按难度缩放 0.70–0.90、玩家防守 1.52–1.14、玩家进攻 1.15–1.00、势力收入补偿、驻军补偿、欧盟/非盟特性削弱）；贪心 bot 4800 局模拟 NPC 档八势力胜率 31–62% 全达标（换种子 35–62%），L4/L5 中国/俄罗斯/日本仍难（0–10%）、非盟高难度偏强，bot 仅量级检验。博客《世界棋局》与 blog-i18n 词典同步更新。
- 资源版本 `?v=20261226a`（博客页一并 bump 到同版，保证新 blog-i18n 词典生效；dock.js 两处 import 仍同为旧版号保持单例）。本地验证：tests 163/163。
- **小弈改橙色粗线条形象**（用户附图指定）：去掉金色/红围巾/棋子吊坠/小揪揪与五官，改纯橙色（#ff7a1a）粗圆头线条+大号空心圆头，只借鉴「橙色粗线条火柴人」通用风格原创绘制，不复制 Alan Becker 角色标志性细节/素材、不搬图中文字元素；物理动画系统与全部状态/触发/双语文案不变。资源版本 `?v=20261226b`（dock.js 两处 import 仍同为 20261219c 保单例）。本地验证：tests 163/163、typecheck 通过、public 全部 module check 通过；橙色形象 idle/happy/thinking/win/sleep 截图，win 57.8fps、p95 帧时 16.8ms、自耗时约 0.45ms/帧。

## 2026-12-26 晚：世界棋局实时制重构（任务B，未推送、未改版本号）
- **实时制**（`shared/world.js` + `public/world.js` 重写）：去掉结束回合，1 tick=1 游戏月，UI 一倍速约 2.5 秒/月，可暂停/2x/3x（`MONTH_SECONDS_1X`）；收入每月到账（年收入/12 分数累积），AI 按 `AI_THINK_MONTHS` 错峰思考同时贸易/投资/扩军/进攻；玩家动作有冷却/建造时间（同出发地进攻冷却 2 月、基建 3 月、科技 4 月，贸易同对冷却 36 月、停战 36 月）。胜负：占 60%（43/71）胜、2045 年底结算排名；玩家失全部领土不直接终局，弹旁观/换存活势力选择。旧 `endTurn` 保留为推进 12 个月兼容层，UI 不再使用。动画非阻塞队列（积压上限 6）、音效节流不叠打、横幅队列、局部 DOM 更新不打断滑杆。
- **战败提示**：任一势力失全部领土立即登记 `state.defeated[faction]={tick,by}`，横幅+战报+事件史「X 战败（被 Y 所灭）」；玩家战败暂停时钟弹选择：继续旁观（`startSpectating`，AI 操控全部、仍可调速）或换存活势力（`switchPlayer`，含起义新势力）。
- **大事件**：经济大萧条随机节点（2029 年后、间隔≥8 年、约 0.7%/月）在资本主义国家爆发——判定写明为美国/欧盟/日本/印度/巴西，中国/俄罗斯/非洲联盟不直接爆发但近两年贸易伙伴连锁波及；预警 3 月→爆发 12 月（收入×0.45、贸易减半、战斗力 -15%）→恢复 6 月。世界大战：≥6 个原势力近 6 月互战触发，命名从第三次起递增（第四次、第五次…），横幅/状态条列参战方数，战事平息（参战方间活跃战对≤1 且满 6 月）宣布结束入史，间隔 5 年才可再爆发。
- **新兵种**：空军（花 12、3 月/中队≤6，空袭 3 跳内非相邻目标削驻军毁基建，防空拦截概率随守方科技/空军上升、可击落中队，飞机飞行动画+爆炸）；海军（花 14、4 月/舰队≤5，需沿海，封锁沿海领地 6 月收入归零、登陆 2–3 跳外沿海目标带舰队支援加成，舰船航线动画，`INLAND_TERRITORIES` 内陆不可用）；核武器（科技 Lv.3 后花 32、研发 12 月/弹头≤3、发射冷却 12 月，目标驻军剩 20%、基建清零、辐射区 24 月无收入防守 -30%，全球敌意+制裁 12 月收入 -15%，导弹+蘑菇云动画）。AI 会发展使用，核武克制（绝境或世界大战中高意愿性格小概率）。
- **起义与新势力**：新占领/驻军薄/萧条/战争疲惫/辐射区领地按 `unrestScore` 随机起义（全局间隔 42 月、同时存活叛军≤5），叛军夺 1–3 块独立成军（「X 起义军」）；站稳 12 月/占≥3 块/原势力灭亡后正式成立新势力（「X 人民共和国/自由 X 共和国」中英双语名、新颜色），进外交/贸易/战争/排行系统、AI 接管、性格随机按起义性质；原势力 AI 优先镇压。
- **AI 性格**（`PERSONALITIES`，选势力卡+规则弹窗+博客同文）：中国反对战争严守疆土（aggression 0.18、retaliation 1.7、重贸易外交，主动开战门槛×1.9）；日本军国主义扩张（aggression 0.85、military 0.98）；美国全球干预（打最强者/核打击者）；俄罗斯安全扩张纵深防御；欧盟外交贸易优先；印度不结盟区域防御；巴西和平发展；非洲联盟区域合作优先整合非洲。性格影响进攻门槛、扩军/经济投入、停战接受、核武意愿。
- **导火索命名**：和平期首次开战/空袭/封锁与随机摩擦生成「XX 边境冲突/误击/封锁/刺杀/军演误判事件」，引发会战/世界大战/萧条时横幅与事件史标明「导火索：XX 事件」；核打击、起义、股市崩盘同样以「XX 事件」命名，与会战/首都陷落/枢纽易主/停战协定整合入事件史（带年月）。
- **平衡**（实时 bot，玩家势力同 AI 操控，固定种子）：NPC 档每势力 50 局共 400 局胜率 32–62%（中国 40/美国 62/俄罗斯 34/欧盟 52/印度 46/巴西 34/日本 32/非盟 40），存活率 98–100%；事件局均萧条 0.88、世界大战 1.85、起义 2.01、导火索 6.81、核打击 0.01。L1 抽查胜率 20–75%，L5 抽查 0–65%（中国 bot 因性格被动 0/20，真人可主动进攻，bot 仅量级检验）。脚本与结果在 `~/workspace/proactivity/20261226-rt/world/`（sim.mjs、sim-l1/l2/l5.txt）。
- **验证**：tests 175/175（world 27 例，新增实时/冷却/性格/空海核/萧条/世界大战/起义/战败旁观/导火索/整局模拟）、typecheck 过、public JS module check 过；本地 headless Chrome 实测 21/21（实时推进、暂停/调速、无结束回合、空袭/登陆/封锁/核打击动画帧、萧条/世界大战/起义横幅、战败旁观与换势力、事件史、英文世界棋局与博客零中文残留除「中文」按钮），截图 01–15 与 REPORT.md 在上述目录。调试钩子 `window.__world`：start/tick/setSpeed/act/forceDepression/forceUprising/forceWorldWar/grant/defeatPlayer/spectate/switchTo/state（显式调用才有副作用）。
- **未做/边界**：未改 `public/robot.js`、未改版本号、未推送（整合推送由协调者做，推送时需 bump 资源版本使新 world.js/blog-i18n 生效）；真人手感（1x 节奏、内地网络）以用户实玩为准；AI 核打击局均 0.01 偏克制。
- **整合与推送（2026-12-26 晚）**：火柴人流畅度提升（240Hz 物理+插值、脊柱三节、头惯性、脚锚定，jerk -77%）与世界棋局实时制一并整合，资源版本 bump `?v=20261226c`（主站+17 博客页，dock.js 单例 20261219c 不变），tests 175/175。首次推送因 GitHub 审批卡超时未上线，用户 17:52 确认重试后推送本版。

## 2026-12-26 晚：世界棋局新增 6 个国家势力（8→14，未推送、未改版本号）
- **新势力**（起始领地全部从中立领地划出，71 块总数/地图轮廓/相邻不变，中立 43→34）：加拿大（加拿大西部 11 兵/东部 13 兵·首都，#d90452，北境同盟：收入 +2、防守 +20%，和平同盟·多边外交）、英国（英伦诸岛 16 兵·首都·枢纽、收入 2→3，#4a6fa5，海洋金融：收入 +3、本土防守 +40%，海洋同盟·全球金融；已脱欧与欧盟分开，相邻法兰西/斯堪的纳维亚/冰岛）、土耳其（土耳其 19 兵·首都·枢纽、收入 2→3，#b87333，海峡枢纽：收入 +3、贸易收益 +2、本土防守 +40%，区域扩张·两边下注）、韩国（朝鲜半岛 16 兵·首都、收入 2→3，#4361ee，半导体强国：收入 +3、本土防守 +40%，对朝防御·同盟威慑）、印度尼西亚（马来群岛西部 11 兵·首都·枢纽/印尼东部 9 兵，#7cb342，群岛海权：收入 +2、进攻沿海 +15%，海洋不结盟·区域枢纽）、澳大利亚（西部 9 兵/东部 11 兵·首都，#c2a15c，资源出口：收入 +2、防守 +15%，同盟防御·南太门户）。未选阿根廷/墨西哥/沙特/伊朗/巴基斯坦/南非：会挤压巴西/美国扩张空间、中东与南亚已多方接壤、南非是现有非洲联盟首都，地理分散与平衡优先。
- **规则适配**：资本主义判定扩为美国/欧盟/日本/印度/巴西/加拿大/英国/韩国/澳大利亚/印度尼西亚/土耳其（大萧条直接爆发名单），中国/俄罗斯/非洲联盟仍只受贸易连锁。世界大战阈值 6→8 个原势力互战（`WORLD_WAR_MIN_FACTIONS`/`WORLD_WAR_MIN_ORIGINAL`=8，活跃战对 4→6）：14 势力后仍要求过半原势力参战，避免区域冲突动辄触发；模拟局均约 1.9 次（旧版 1.85）。起义新势力/战败旁观换势力/排行结算/贸易外交/空海核均走通用势力系统，新势力自动兼容（选势力卡、规则弹窗、博客中英双语同步，博客首页旧文案一并更新为 71 领地/14 势力）。
- **平衡**（`AI_INCOME_SCALE` 下调为 [0.80,0.86,0.92,0.98,1.05]——AI 从 7 个变 13 个集体更强；玩家收入/驻军补偿按势力重调，日本/韩国等被新邻居挤压者补偿上调）：实时 bot（玩家同 AI 操控）NPC 档每势力 50 局共 700 局胜率 14–52%（中国 38/美国 34/俄罗斯 32/欧盟 38/印度 36/巴西 52/日本 32/非盟 38/加拿大 22/英国 14/土耳其 24/韩国 18/印尼 48/澳大利亚 16），存活率 88–100%，平均排名 1.94–4.68；事件局均萧条 0.92、世界大战 1.92、起义 1.71。bot 仅量级检验（被动性格势力 bot 胜率偏低、真人可主动扩张）。脚本/结果/截图在 `~/workspace/proactivity/20261226-factions/`。
- **验证**：tests 177/177（world 29 例，新增 6 势力起始/首都/颜色/性格双语/特性/萧条名单/世界大战阈值）、typecheck 过、public JS module check 过；本地 headless Chrome 29/29（14 张选势力卡中英、规则弹窗新名单与阈值、土耳其/韩国开局、英文选势力+规则与博客零中文残留除「中文」按钮、无页面错误）。未改版本号、未推送（整合时统一 bump）。

## 2026-12-26 晚：世界棋局结算页 AI 评析（未推送、未改版本号）
- **结算页评析区**（`public/world.js` `maybeGameOver`）：所有终局（2045 结算/占六成获胜/战败旁观结束）排名下方加「AI 评析」区。终局动画与请求并行（与三棋 `mode:'analyze'` 复盘同款：`POST /api/ai/chat`、单条 user 消息、`lang` 跟随界面、12 秒超时）；同一局只请求一次（`reviewSeq` 守卫，再来一局/开新局作废旧请求），不阻塞「再来一局/回首页」。加载态文案+省略号动画（`prefers-reduced-motion` 静态）；AI 失败/超时/未配置走本地兜底（标题改「本局评析」不冒充 AI，附说明行+「重试 AI 评析」按钮，重试成功替换兜底）。评析正文可滚动（桌面 max-height 190px、移动 26dvh），结算卡 `max-height:94dvh` 内部滚动，移动端排名列表限高滚动，390px 视口不溢出。只发本局游戏数据，不带昵称。
- **新 AI 模式 `world`**（`src/ai-proxy.ts`）：棋天大圣世界棋局评析人设（中英双语 system），temp 0.7 / max_tokens 520，要求 180–280 字（英文 110–160 词）：点评打法、转折点、输赢原因、末尾一句建议；赢带「算你牛逼」输带「菜就多练」，禁止编造数据外战役/年份/数字。未知 mode 仍回落 chat（旧前端兼容）。
- **本局数据**（`shared/world.js`）：`applyAction` 改为计数包装（原逻辑 `applyActionInner`）——成功动作记 `state.stats[actor]`，真人亲自操控期间另记 `state.humanStats`（换势力累积、旁观期 AI 动作不算玩家的；被攻占记 `lostTerritories`，灭亡记 `defeatsInflicted`，停战达成/被拒分开记）；`tickWorld` 每年 1 月采样 `state.landHistory`（开局+终局各一点，结算年份封顶 2045 不写 2046）；`playerPath` 记录操控路径、`spectateSinceTick` 记录旁观起点。纯函数 `worldReviewData`/`buildWorldReviewPrompt(state,lang)`/`localWorldReview(state,lang)` 供提示词与兜底共用：玩家势力/操控路径/初始与最终领地/排名/兵力/巅峰年份、玩家与胜者领地走势、完整排名、存活/灭亡名单、重大事件史（按世界大战/萧条/核打击/灭亡/新势力等优先级取至多 16 条按时间排）、玩家动作计数、难度、终局科技/空海核库存。本地兜底按真实数字规则生成（风格判定进攻流/种田流/均衡、巅峰滑落转折点或史册大事件、针对性建议：被击退多/丢地多/经济太少/太保守/核打击/盯领先者），中英双语、旁观语气单独处理。
- **验证**：tests 182/182（新增 world 4 例：计数口径/走势采样/提示词双语无昵称/兜底双语胜负旁观语气；ai-proxy 1 例 world 模式双语参数）、typecheck 过、public JS module check 过（shared 已 sync）。本地 headless Chrome 20/20（mock `/api/ai/chat`：中文加载态→AI 填入、只请求一次、请求体 mode/lang/数据/无昵称、503 兜底+重试替换、英文兜底零中文、移动端 390×844 卡不溢出按钮可见），截图与脚本在 `~/workspace/proactivity/20261226-world-review/`。真实 AI 通道：curl 线上 `qi.imqhc.top/api/ai/chat`（mode=world，线上尚未部署该模式、按未知 mode 回落 chat 人设）HTTP 200、约 3.9 秒返回真实评析式回复，通道可达；world 专属人设待整合推送部署后生效。未改版本号、未推送（整合时统一 bump）。

## 2026-12-26 晚：整合推送（14 势力 + 结算 AI 评析）
- 上面两节（新增 6 势力 8→14、结算页 AI 评析含 `/api/ai/chat` mode:'world'）一并整合推送上线，资源版本 bump `?v=20261226d`（主站 index/app/world + 17 博客页统一；dock.js 两处 import 仍同为 20261219c 保单例；robot/world-map-data import 随 app/world 升到 20261226d）。tests 182/182、typecheck 过、public JS module check 过、sync-shared 无漂移。本条为推送前预写（不含 commit SHA），推送结果以同步记录与线上 `?v=20261226d` 标记核对，不再为补记单独推送。

## 2026-12-26 晚：世界棋局沙盘大改整合推送（全屏沙盘 / 结盟 / 和平期 / 和平胜利）
- **全屏沙盘界面**（`public/world.js` + `public/style.css` 世界段重写）：对战地图 fixed 铺满视口、顶栏隐藏、UI 全浮层；深灰蓝海洋 + 暗陆地、势力高饱和填充与双层发光描边、左上红竖条大号年月与和平期/战争期 chip、左下重大事件大字队列（日期区间+衬线大字+说明）+小字战报、白色弧形进攻箭头、海军蓝色航线/空军天蓝高弧线、冲突对 ⚔ 标识（同地≤2、全图≤14）、核弹预警横幅+导弹抛物线轨迹+蘑菇云、领土易主发光扩散。倍速新增 0.5x（暂停/0.5/1/2/3，空格暂停、Esc 关面板）。拖拽惯性、滚轮光标中心缩放、双指捏合，transform 合成层平移、停稳后矢量重栅格化保清晰。
- **右侧状态条 + 悬停 tooltip**：半透明浮层（军事/内政/外交/战报/排行），点自己领地或鼠标贴最右端滑出，离开面板 7 秒自动缩回（hover-in 清计时、面板内操作重置，实测恰 7000ms）；移动端点自己国家/右缘「状态」页签打开。悬停领地 tooltip 显示势力/领地/兵力/收入/驻军/特性/AI 性格/同盟/与玩家关系/世界局势。
- **结盟系统**（`shared/world.js`）：`state.alliances` 对称表，`ally`（花 3、被拒收 1、上限 3、评分判定含性格/关系/共同敌人/实力比）/`breakAlliance`（记恨 18 月、两年不可通商/再结盟）；盟友互不进攻（进攻类动作 reason:'ally'）、贸易加成且可跨海通商、共同防御增援（概率参战、单次上限、6 月冷却）；AI 主动结盟/解除（不向真人提议）；`relationBetween/areAllies/alliesOf` 导出。整合节流：`allianceAid` 局均约 44 次，只进战报且限频（涉及玩家必报、其余至多每 12 月一条），不进左下大字队列。
- **和平期 + 贸易战/科技战**：`state.era{kind,sinceTick,untilTick,majorWars,defeats}`，世界大战后或长期安静进入 1–6 年和平期，主要势力间基本不开战、贸易 +2、起义克制，战争累计/世界大战提前打破；`tradeWar`（花 6、12 月压收入，和平期 ×0.82 最强、可反制）/`techWar`（花 8，成功加速己方拖慢对方、失败暴露记恨），均不可打盟友、冷却 24 月，AI 和平期主动使用。
- **世界和平胜利**：和平期满 48 月、无主要势力间战争与灭亡、玩家排名前 4 且和平贡献（贸易×2+结盟×8+停战×3+科技×3+基建×2+贸易/科技战×2）≥36 → `reason:'peace'`、`state.result{kind:'peace'}` 结算「世界和平」；左上和平进度 chip 实时显示月数/贡献/排名（`peaceVictoryProgress`）；纯挂机贡献 0 不能赢。评析数据/提示词/本地兜底适配新动作与和平胜利。
- **战争起义 + 冲突对**：`unrestScore` 战争因子（活跃战线/前线/新占领/首都陷落加分、和平期 ×0.55），多线战争起义门槛降低、间隔缩短；`state.conflicts[{a,b,territoryId,sinceTick,lastTick}]` 维护近 6 月活跃冲突供 UI ⚔ 标识。
- **整合对齐**：大字事件说明读逻辑事件 `a/b` 字段；结盟/解盟/贸易战/科技战动画以双方首都为起止点（逻辑事件无 from/to），结盟被拒只显 ✕；规则弹窗与博客《世界棋局》+ blog-i18n 英文词典、博客首页简介同步新玩法。
- **平衡**（NPC 档 14 势力×30 局=420 局）：胜率 20–53%、存活 100%、起义 2.71/局、和平期 1.67 段共 68.5 月、结盟 16.63/局、挂机和平胜利 0（和平策略 bot 中国 11/30、欧盟 9/30 可达）。弱势势力玩家收入补偿上调吸收新 meta。
- 资源版本 bump `?v=20261226e`（主站 index/app/world + 17 博客页统一；dock.js 两处 import 仍 20261219c 保单例；robot/world-map-data 随升）。tests 193/193（world 新增 11 例）、typecheck 过、public JS module check 过、sync-shared 无漂移。本条为推送前预写（不含 commit SHA），推送结果以同步记录与线上 `?v=20261226e` 标记核对，不再为补记单独推送。

## 2026-12-26 夜：世界棋局冷战沙盘2整合推送（视觉/性能 + 投降 + 核加强）
- **冷战沙盘视觉**（`public/world.js` + `public/style.css` 世界段；借鉴参考图视觉语言原创实现，不复制素材/水印）：海洋近黑径向渐变+暗角、中立领地深灰融入底图仅 faint 轮廓、势力填充深色低饱和不发光、发光集中边缘（宽光晕+亮芯描边预渲染）、交战前线白色发光折线（冲突对+近 3 月交战接壤+世界大战参战方，收窄焦点防全图白边）、淡白小字标签分级显隐、左上双方行（玩家 vs 焦点对手）、左侧最近 3 重大事件时间线、左下大事件持久保留排队切换、右下势力图例（前 6+玩家★+中立描边色块）、去中央势力水印。新增文案双语，英文零中文残留。
- **性能**（Canvas 双层位图缓存底图/标签层+15% overscan、手势 CSS transform 合成停稳 160ms 重栅格化、多边形点选命中、签名脏检查、右侧面板关闭不重建 DOM/打开节流 900ms、时钟条原地更新、特效单 rAF+粒子上限、去世界棋局内 backdrop-filter、DPR≤1.5、DOM 812→304/SVG 529→0）：headless Chrome 软件渲染 1600×900 实测 3 倍速游玩 42.1→55.7fps（p95 66.7→16.8ms）、tick 全链路均值 29.0→4.6ms（p95 67.6→9.0ms）、滚轮缩放 53.3→58.2fps、拖拽约 60fps 持平。真机体感以用户实玩为准。
- **投降**（`shared/world.js` `applyAction {type:'surrender'}`，仅真人当前势力、AI 永不投降）：全部领土转中立（驻军保留约 25% 封顶 6/下限 1、基建降 1 级）、预备队清零、空海核解散、队列取消、同盟/停战/贸易/封锁/制裁/冲突等关系全部解除；`state.surrendered/playerSurrendered/spectating` 标记、命名大事件「X 投降」入史、投降后不可换势力只能观战到结算、和平胜利作废、评析（提示词+本地兜底双语）点评投降。UI：右上红色描边「投降」按钮+二次确认（确认期暂停时钟、取消/Esc/遮罩不生效），投降后选重开/继续观战，观战可调速且「重开一局」常驻。
- **核打击加强**（常量 `NUKE_EFFECTS`/`SURRENDER_RULES`）：目标驻军消灭约 92%（剩约 8%、下限 1）、基建清零、辐射 60 月（收入归零/防守 ×0.55/增兵效率减半/起义 +2.5）；邻近 fallout 24 月不分归属含打击方邻地（驻军 -30%/基建 -1/收入减半/防守 ×0.85）；被打击国家预备队 -35% + 18 月核冲击（收入 ×0.75/进攻 ×0.80/防守 ×0.85/全境起义 +0.7）；发射冷却 12→18 月、制裁 18 月收入 ×0.82；AI 更克制且 fallout 波及自家重兵邻地时放弃发射。战报/大事件/浮字带驻军与邻近损失数字（`defenderLoss/neighborTroopsLoss/infraLoss` 等字段）。规则弹窗与博客《世界棋局》+blog-i18n 双语同步新数值与投降规则。
- **平衡**（bot 量级检验）：NPC 档 14 势力×50 局=700 局胜率 10–56%、存活 96–100%；核打击局均 0.013、被核方 +60 月存活 9/9；强制核打击 60 次即时收入 -46%/总兵力 -27%，+24 月收入恢复约 71%、+60 月约 88%、终局存活 59/60（元气大伤不瞬间必死）；投降观战 14/14 到结算、AI 投降 0。
- 资源版本 bump `?v=20261226f`（主站 index/app/world + 17 博客页统一；dock.js 两处 import 仍 20261219c 保单例；robot/world-map-data 随升）。tests 198/198（world 新增 5 例）、typecheck 过、public JS module check 过、sync-shared 无漂移。本条为推送前预写（不含 commit SHA），推送结果以同步记录与线上 `?v=20261226f` 标记核对，不再为补记单独推送。

## 2026-12-31 网页钢琴（新项目，独立页 piano.html）
- **定位与入口**：用户 2026-12-31 要求仿 xiwnn.com/piano 布局的网页钢琴，独立页 `public/piano.html`（不进 SPA 视图），首页顶栏链接 + 首页「网页钢琴」卡片双入口（`index.html` + `i18n.js` 的 `nav.piano`/`piano.card*` 文案，中英双语）。文件清单：`public/piano.html`、`public/piano.css`、`public/piano.js`（UI）、`public/piano-score.js`（布局/预设/乐谱/跟弹纯逻辑）、`public/piano-audio.js`（WebAudio 合成音色）、`test/piano.test.js`（9 例）。
- **布局**：上=电脑键盘图（104 键全键盘，含功能行/小键盘/方向键，键面标映射音名，左右手分色）；中=控制区（编辑映射/本地存档/预设/音量/混响/延音踏板）与教学区（示范/跟弹）并列；下=88 键钢琴键盘固定底部（MIDI 21–108，横向滚动+定位中央 C），音柱浮于琴键上方。FAQ 区在中部下方。
- **键位映射**：三套系统预设——标准白键（字母行白键、空格 C4）、完整半音（钢琴式双排半音）、数字简谱（1–7 中音 do–si）；任意预设按住 Shift 升半音。用户可自定义：点「编辑」→点电脑键→点钢琴键（或选音名/八度）完成映射，可清除单键、恢复当前预设；映射自动存 localStorage `obg_piano_map`，可命名多份本地存档（`obg_piano_saves`），可导出/导入 `.xkmp`（JSON）文件。空格默认作延音踏板（可关，关时空格按映射弹音）。
- **音色**（`piano-audio.js`，纯合成无样本）：目标贴近坂本龙一《Merry Christmas, Mr. Lawrence》式明亮清透、柔和起音、长延音、大厅混响——多谐波振荡器组（泛音随阶次衰减+微量弦非谐性）、锤击噪声瞬态、双段指数衰减包络、力度→亮度（音量+低通截止）、琴体共鸣梳状延迟、生成式噪声衰减脉冲响应混响（约 3.2s，干湿可调）、主链压缩防爆音。接口 `createPianoAudio(options?) -> {ctx,resume,noteOn,noteOff,setVolume,setReverb,setPedal,allNotesOff,analyser}`，`options.context` 可注入 OfflineAudioContext 测波形。像不像以用户耳朵为准，代码侧只保证非静音/不削波/衰减形态。
- **教学**（只此一曲）：《Merry Christmas, Mr. Lawrence》B♭ 小调（五降号）64 小节 858 音（`piano-score.js` SCORE，8 段：引子/主题 A/高八度/桥段/再现/变奏/高潮/尾声，tempoMap 呼吸速度 58–102 BPM，含踏板事件）。示范播放（0.5×/0.75×/1×、进度拖动、分段选择、循环本段、左右手过滤、节拍器/预备拍）时电脑键盘与钢琴键同步亮键+音柱；跟弹模式高亮下一组目标音（青=左手、橙=右手），判定走纯逻辑 `createFollowState/followAdvance`（同拍和弦须全对才前进、错音不前进不清空已对部分）。示范尽量贴原曲：音高/节奏/力度/踏板/速度曲线均按乐谱数据驱动。
- **明暗与音柱**：默认暗色舞台（深邃暗底+发光），可切亮色浅木，存 `obg_piano_theme`，首帧前内联脚本应用防闪烁。按下琴键升起音柱、柱高随按住时长增长、松开后消散；暗色为发光蓝柱，亮色为逐键不同彩色柱。语言跟随主站 `obg_lang`（中/英切换，英文零中文残留除语言按钮）。
- **版本与单例**：资源版本 bump `?v=20261231a`（主站 index/app/world + 17 博客页 + 钢琴页 piano.css/js/score/audio 统一；dock.js 两处 import 仍 20261219c、sound.js 仍无版本，均保单例不动；`i18n.js` 七处 import 本轮统一加 `?v=20261231a`——同 URL 不拆单例且新字典（钢琴入口文案）强制生效，今后 bump 须七处同升）。`piano-audio.js` 对 `piano-score.js` 的 import 与 `piano.js` 同为 `?v=20261231a` 保单例。本轮顺带上线 2026-12-27 已备好的 AI 评析小补丁（world.js 前端超时 12s→30s、ai-proxy 单条上限 4000→5000 字，见 workspace/proactivity/20261227-afternoon-patch/NOTES.md「随下一轮一起推」）。本条为推送前预写（不含 commit SHA），推送结果以同步记录与线上 `?v=20261231a` 标记核对。

## 2026-12-31 夜：网页钢琴对录音校准（音色拟合 + 示范校准，未推送）
- **依据与红线**：用户上传参考录音实测分析（`~/workspace/proactivity/20261231-piano-calibration/analysis/`：288.66s、-17.21LUFS、约 69BPM、引子高八度、音区两极化、乐句停顿至 4.39s、velocity 弧 32–61→27–59→90–102、音色极暗极柔极湿右重、后半含 pad/低音层配器）。只用测量数字调合成参数与曲谱数据；录音 mp3 未嵌入仓库/线上、未切采样。合成不可能 100% 同录音，量化拟合见 `fit/REPORT.md`（两轮离线渲染迭代）。
- **音色**（`public/piano-audio.js`）：谐波轮廓按音高锚点对数插值（高音近正弦 H2≈-30dB、中音 H2/H3≈-8dB 且 H3 略强于 H2、低音外推）、非谐性 B 增至中音约 6e-4、锤击噪声大幅降低并柔化（带通下移至 ≤3.2kHz、>6kHz 起音能量≈0）、双段衰减对齐 -20dB 时间（高音约 0.46s/中音约 1.1s）、修硬停悬崖（duration 延长 + 末端 1.2s 淡出，包络单步跌幅 <1dB）、力度-增益 vel^1.6（段间约 12dB）、混响 IR 4.5s + 30ms 预延迟 + 湿度约 -14dB、声像随音高（高音偏右约 4dB/低音略左）、母线 EQ（4kHz 高架 -9dB + 6.5kHz 低通，99% 能量 <2.5kHz 量级）、压缩改温和（-12dB/3:1）保动态。pad 层与真实弦共鸣不拟合（合成天花板）。
- **示范**（`public/piano-score.js`）：64→84 小节/1197 音，示范总时长约 289.3s（录音 288.7s，末音约 285.2s）；引子 16 小节 69BPM 高八度（F6/E♭6/D♭6/A♭6+B♭5）；主题中音区轻奏 + tempoMap 乐句尾慢拍停顿（26–30BPM 单拍约 2–2.3s）+ timing 乐句级（-0.03…+0.12 拍）；音区两极化（左手低声部 voicing、高潮低音 ostinato + 右手高八度）；逐段 vel 中位引子 0.36→主题 0.42→高潮 0.90→尾声 0.86（保持电平收束、非渐弱）；踏板按 2 小节乐句换（85 事件）；170s 后低置信段乐理兜底。跟弹/双视图亮键/音柱/分段/调速不回归（本地 headless 冒烟）。
- **验证**：`test/piano.test.js` 10/10（新增录音校准例：总时长/速度/停顿/timing 单调/力度弧/踏板/两极化；动机断言随结构移至第 17/25 小节、首音 F6）；全量 `npm test` 208/208；typecheck 过；离线渲染两轮量化对比与冒烟截图在 `fit/`。资源版本 bump `?v=20261231c`（全站 73 处统一；dock.js 两处 20261219c 与 sound.js 无版本不动）。本条为推送前预写（不含 commit SHA），推送后以同步记录与线上 `?v=20261231c` 标记核对。像不像以用户耳朵为准。

## 2026-12-31 深夜：网页钢琴三项升级（采样音色 + 图1特效 + 乐谱图示范）
- **采样音色**（`public/piano-audio.js` + `public/piano-samples-{core-pp,core-ff,ext}.js`）：用户点名 songscription.ai / virtualpiano.io。核查：songscription 无采样再分发授权（条款限私人非商业、明示不授许可）不可用；virtualpiano.io 第三方声明明示其钢琴音源 Splendid Grand Piano 为 Public Domain，故用同源上游 sfzinstruments/SplendidGrandPiano 的 FLAC 原文件（未扒 virtualpiano.io），归因文案在钢琴页 FAQ（中英）。保留意见：PD 声明来自移植者 README + virtualpiano 声明，无 AKAI 一手原文/无 LICENSE，风险低非零；零风险备选 Salamander CC BY 3.0。26 根音（约小三度、变调 ±2）× PP/FF 两层交叉淡化，AAC-LC 72kbps（Safari 不支持 Opus decode），base64 三片懒加载共 2.65MB（gzip 约 1.95MB，snapshot push 只收文本故内嵌不用 CDN），合成兜底逐音回落、真实进度 UI、`setTimbre('sample'|'synth')` 可切换（存 `obg_piano_timbre`，空闲预载），采样干声走现有 4.5s 大厅混响、就绪后母线 EQ 放亮。顺手修偷声部死循环（提前调度 >42 未来声部）。
- **特效图1风**（`public/piano.js`/`piano.css`）：圆角发光音块（暗色紫→蓝→青按音高、亮色逐键彩虹）+ 星尘粒子（池上限 220）+ 键盘顶部紫→蓝→青渐变发光线 + 按键青蓝光晕/指尖辉光斑（不做假手）；五触发统一，上轮 8 个音柱 bug 修复语义保留，精灵预渲染零逐帧 shadowBlur/渐变/布局读，DPR 封顶 1.25；软件渲染 40 音同按+粒子全开 59.5fps、示范高潮 60fps。
- **示范按用户乐谱图**（`public/piano-score.js`）：7 页判定为同一 songscription 转录三段续接（每段小节号重启）：A 58 小节（引子 6/4 ♩=206 → 主题 ♩=100）→ B 54 小节（桥段 96 → 高八度 102 → 高潮 111）→ C 17 小节（97），全局 129 小节/580 拍/1934 音/283.8s（录音 288.7s）；速度/力度照谱面标记，段间接缝与死休止以持续音/回声填补、速度渐变平滑（用户「停顿不恰当自己斟酌」），踏板按和声推断 226 事件；sections 带 startBeat/endBeat（引子 6 拍/小节），UI 小节号按真实谱面（引子 6/4）显示。密集处读谱不确定项见 workspace/proactivity/20261231-piano-upgrade/score/REPORT.md。
- **验证**：`test/piano.test.js` 14/14（新增采样布局/兜底/切换/偷声部回归，SCORE 断言更新至乐谱图版）；资源版本 bump `?v=20261231d`（全站统一，含采样三片 import；dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20261231d` 标记核对。音色/特效像不像以用户耳朵与眼睛为准。

## 2027-01-01 网页钢琴示范曲严格逐音转录（用户：严格按乐谱不要自己编）
- **重做**（`public/piano-score.js`）：删掉 2026-12-31 版全部非谱面成分——段间接缝/死休止填补、和弦符号推断内声部、织体模板补音（T1/RUN/ostinato/codaBar 等）、timing 微偏移、tempo 渐变档、踏板推断、力度分层调整。按用户 7 页乐谱图逐系统逐小节逐音转录：A 58 小节 514 音（引子 6/4 ♩=206→主题 ♩=100）+ B 54 小节 1257 音（♩=96→102（谱面标 B8）→高潮 111）+ C 17 小节 384 音（♩=97），全局 129 小节/580 拍/2155 音（旧版 1934，净 +221；R1239/L916，MIDI 27–101 含 8va 实际音高），总时长约 282.6s。休止照谱（段首/全休止小节不填补），连音线合并、临时记号/装饰音/三连音照谱，速度只有谱面 6 标记、力度只有 mp/mf/f 三档（0.44/0.58/0.74）、timing 全 0、谱面无踏板标记故 pedalEvents 为空。转录底稿/36 处不确定项（源图分辨率所限，密集内声部为主）见 workspace/proactivity/20270101-piano-strict/{A,B,C}.json 与各段报告；跟弹同步严格版，调度/特效/采样不回归。
- **验证**：`test/piano.test.js` 14/14（断言更新至严格版：2155 音/仅谱面速度/三档力度/无踏板/末小节谱面和弦）；资源版本 bump `?v=20270101a`（全站统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101a` 标记核对。
- **高清图复核（2027-01-01 晚）**：用户重发 7 页清晰版乐谱图，三段逐系统复核修正严格版：A 514→529 音（左手 pad/voicing 模板推断多处纠正、31/32 顶音改 C7、56 左手实为全休止）、B 1257→1245 音（小节 13 右手 8va 止于 12、旧低八度改 +12；46 右手旧照抄 38 改谱面单音+四分和弦；多处连音线合并）、C 384→387 音（8–15 小节系统性错位纠正、16 小节右手实为 32 个三十二分 F6/F7 交替）。全局 129 小节/580 拍/2161 音/约 282.6s，严格照谱原则不变（无谱外音、休止照谱、仅谱面速度/力度）。上轮 36 处不确定：A 11/11、B 7 解决+2 部分+1 未决、C 14/15；剩余次级不确定清单见 workspace/proactivity/20270101-piano-hd/{A,B,C}-DIFF.md。资源版本 bump `?v=20270101b`（全站统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101b` 标记核对。
- **演奏层（2027-01-01 晚，用户「太不像」）**：诊断为严格版删踏板/力度分层/rubato 致机械死板 + 力度弧与录音反向（录音段 RMS 引子→高潮 +12.5dB）+ 采样模式 EQ 放亮与录音暗色质心相悖。谱面音符一音不改（2161 音哈希锁定、跟弹不变），其上加：踏板 352 事件/176 脚（引子按和声、主题每小节、密集段半小节换）；力度角色分层（旋律突出、内声部退、低音稳、极高音 >92 压尖）+ 段落弧对齐录音（vel 中位引子 0.364→主题 0.436→高潮 0.810→尾声 0.679，尾声 113–120 不降档）；timing rubato 平滑（−0.026…+0.052 拍，句尾拖）；采样 EQ 改暗（高架 −7.5dB、低通 7kHz）。分析见 workspace/proactivity/20270101-piano-perf/ANALYSIS.md。版本 bump `?v=20270101c`。本条为推送前预写，像不像以用户耳朵为准；pad 层与编配差异未改（与严格照谱冲突）。
- **B/C 重读修正 + 拼接/演奏层（2027-01-01 深夜，用户「2 和 3 的乐谱好好看看，弹得跟原曲天差地别」）**：三路核查（B/C 谱图重读 + 录音对齐，底稿 workspace/proactivity/20270101-piano-bc/）定位主因：①B 高潮 47–54 右手 voicing 系统性压缩，旋律顶音 Eb6/Gb6/Bb6 误编码为 Bb5/C6、47 与 49 长和弦同高、50 误作 34/42 型、53/54 低一档；②B→C 拼接 B54 尾休止与 C1 首休止叠加成 2.82s 空洞（录音无此间隙，多停约 2.15s）；③66/70 跑句与 128/129 的 ≥94 高音录音中不存在却全力度尖出；④高潮/尾声 ostinato 是 synth pad 层逐音转录、织体过密。音符层修正（2161→2187 音，A529/B1267/C391，跟弹同步）：B47–54 按谱面宽 voicing 恢复顶音轨迹（Eb6…Gb6、50 到 Bb6/Ab6/Gb6/Eb6、49 长和弦 Ab5/Db6 低于 47、53 尾单音 Db5/Eb5/F5）、32/36/40/44 右手补底音 Ab3、31/32 左手首音低八度（Gb1/Gb2、Ab1/Ab2，仅首轮）、5 左手改低开和弦 C2/G2+beat3 左手和弦、6 左手附点和弦+低倚音/低开音 F1；C13 补漏音 C5、C15 补 C6（双头错位+三附点确证）、C9 左手末音改四分删多音、C13 倚音组（音高置信 0.55）以轻倚音和弦 Ab4/C5/Eb5 实现；B5/B6 右手装饰音无确切音高证据保留原编码。拼接：tempoMap 纯休止拍 509–513.5 时间压缩（680 为压缩率非演奏速度，piano.js 节拍器/预备拍避开此段），onset 间隙 2.82→0.67s、总时长 282.6→280.4s，拍域/跟弹/seek/section/进度不变。演奏层 B/C：≥94 音 vel 压至 0.07 近乎不出声（谱面/跟弹保留，含 108 的 Bb6，听感旋律由 Eb6 承担与录音一致）、66/70 的 90 与 74/76/78、92/100、113/115/117 次高层分级压低、高潮/尾声内声部与 ostinato 再退（高潮旋律 vel 中位 0.925→0.95、内声部 0.795→0.703）、尾声 122–128 踏板整小节融合（踏板事件 352→338）、高潮 rubato 收小保 111 推进、尾声渐慢；A 段 vel/timing 不变。验证：tests 212/212（音数/哈希/跟弹组数/tempoMap/拼接间隙/≥94 压低断言更新）、typecheck 过、public JS 全过 node --check、本地 headless 冒烟（见 proactivity/20270101-piano-bc/smoke/）。资源版本 bump `?v=20270101d`（全站 76 处统一，dock.js 两处 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101d` 标记核对。像不像以用户耳朵为准；pad 持续层本身仍以钢琴织体呈现，未换编配。
- **B/C 停连层（2027-01-01 深夜，用户结合 songscription 在线钢琴卷帘「注意停连」）**：Played 卷帘观察（亮色主体+深色踏板延长段跨小节、和弦快速琶音错开、左手八分脉动连奏、呼吸只在攻击密度骤降处）+ 录音停连量化（高潮 onset 间谷值中位 −8.7dB/低音带 −11.4dB 从不静默、尾声 113–120 最连 −5.5dB、高八度旋律带衰减比低音快 3 倍、桥末真静默）+ 代码审计（现 gate 恒 1.0、noteOff 时踏板踩着 B100%/C98.7%，满踏板下只缩 gate 仅 7/2187 音判定改变等于听不见）。实现 gate+damp 双字段演奏层（谱面音符/跟弹不变、A 段与末小节 gate=1/damp=0）：`piano-score.js` 按段×角色生成（旋律 gate≈1/damp0 连奏、内声部/ostinato gate0.62–0.92+damp0.18–0.6、高潮低音 gate0.58/damp0.6 短促、高八度低音 gate0.97 踩住、尾声最连、呼吸点 65/81/112/120/127 句尾收），同组和弦低→高微展开（+0.005 拍/音封顶 0.02）；`piano.js` normScore 透传、offBeat=onBeat+dur*gate（视觉同步）；`piano-audio.js` 每声部串联 gateGain，noteOff opts.damp 松键 τ=60ms 半制音（踏板下也出凹口，缺省 0 旧语义、用户弹奏不带）。离线衰减模型谷值中位：高潮 −5.6→−8.8dB（录音 −8.7）、尾声121–129 −2.8→−4.2（录音 −3.7）、高八度 −7.0→−8.1（录音 −9.6）。底稿 workspace/proactivity/20270101-piano-articulation/。版本 bump `?v=20270101e`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101e` 标记核对。像不像以用户耳朵为准。
- **音调修正（2027-01-01 深夜，用户「示范音调对不上」）**：两路分析（底稿 workspace/proactivity/20270101-piano-pitch/）结论——编码音高无误（六段 chroma 最佳移调全 0、录音调音中位 +3.9 音分，不改音高编码），听感主因两处：①采样真钢琴拉伸调律（无错音级，示范逐音继承偏差 -11.4..+21.6 音分、中位 +3.84，≥89 高音 +11~+21.6、最低音 -11.4）；②66 小节起编码顶声部在录音中缺失/极弱（高八度段 66–81 顶音中位 -23.4dB、主导音在顶音下方四度，C 段顶音 -23dB、差值峰 -12 高八度，顶音 ≥90 在 66–129 小节 97% 弱于 -20dB），示范全力度弹顶声部显高、亮、尖。实施：①采样音分校正（`public/piano-audio.js` `SAMPLE_CENTS` 逐根音 PP/FF 均值表 + `samplePlaybackRate`，playbackRate 乘 2^(-(cents-4)/1200) 拉回等律并保留全局 +4 音分对齐录音调音，合成兜底不变）——离线逐音计算示范偏差由 -11.4..+21.6（跨度 33.0）收窄到 +1.9..+6.7（跨度 4.8、中位 +4.08，相对录音 -2.0..+2.8 音分，残差为 PP/FF 层间差）。②B/C 声部再平衡（`public/piano-score.js` 演奏层 vel，谱面/跟弹/A 段 1–58/桥段 59–65/踏板/停连不变，182 音 vel 改动：压低 56、提升 126）：66–81 顶声部（每组最高音 ≥84）×0.18、≥90 ×0.15（顶音 vel 中位 0.727→0.127，约 -22dB），C 113–127 顶音 ×0.15、≥90 ×0.12（113–120 中位 0.837→0.126、121–127 0.548→0.082），高潮 82–112 顶音 87–89 旋律保留、≥90 ×0.30/×0.40（105–112 中位 0.95→0.38，录音有 89 加倍勿压过头），128–129 的 89 为录音主导层不压（101 已 0.07）；内声部 72–80 提升（66–81 中位 0.625→0.705、C 113–120 0.654→0.734，高潮 75–78 +0.12 前置中位约 0.72→0.85），高八度内声部 81–86 +0.05（顶音下方四度主导层）。验证见本轮汇报（tests/typecheck/node --check/本地冒烟）；版本 bump `?v=20270101g`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101g` 标记核对。像不像以用户耳朵为准。
- **和弦进行层（2027-01-01 深夜，用户指 songscription 在线钢琴和弦标记块 Ab7/Gbmaj7/Fm/Ab「注意这块」）**：逐小节提取 7 页谱面和弦标记建进行表（骨架 Gbmaj7-Ab7-Bbm7-Fm/Ab 循环；B33–46 Bbm-Fm/Ab-Ebm/Gb-Fm7/Ab 两轮；47 后回骨架；C11 后无标记沿用），审计结论：无和弦进行整体错位（录音 chroma 标记相关 0.640 vs 前/后一小节 0.569/0.564）、斜杠低音基本对（Fm/Ab 落 Ab、Ebm/Gb 落 Gb、Ab7/Gb 落 Gb）、编码和弦外音 27.1% 多为 9/13 延伸与经过音（调外音仅 31 个且与副属和弦 Cm7/F7/Eb/G 及尾声还原装饰对齐）。真问题在听感层：踏板只按小节换、主题 Fm/Ab 等 beat2 和弦变化处旧和声糊入，定义音与强外音力度无区分。实施（演奏层，谱面音高/跟弹不变）：`CHORD_SEGS` 140 段嵌入 piano-score.js；踏板在段内和弦变化点换（事件 338→350）；定义音（根/三/七/斜杠低音，内声部）+0.025、变化拍低音锚点 +0.03、强外音（非延伸）内声部×0.78/旋律×0.92、尾声 122–127 B/D 还原装饰×0.55。可听和弦音占比（vel^1.45×dur）74.0%→77.1%，强外音 14.6%→11.4%；录音逐小节 chroma 相关 0.700→0.695（录音 pad 延伸音重，基本持平，如实记录）。底稿 workspace/proactivity/20270101-piano-chords/。版本 bump `?v=20270101g`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101g` 标记核对。像不像以用户耳朵为准。
- **第 200 拍（35 小节）后修正（2027-01-01 深夜，用户「200 拍前很好、之后停连不恰当/音符错误」）**：三路审计（底稿 workspace/proactivity/20270101-piano-beat200/{ALIGN200,REREAD200,PERF200}.md + corrections200.json）定位四根因，200 拍前（1–34 小节）音符/力度/停连不动。①**P0 踏板释放 bug**（`public/piano-audio.js`）：示范踏板事件提前约 5.45s 排入、音符只提前 0.45s，旧 `setPedal(false,t)` 只遍历调用当时已存在声部，音符后创建置 heldByPedal 后无人排释放，有效延音约 5–6s（设计 0.8–1.2s）、高潮并发中位 76 超 MAX_VOICES=42 常态偷声部——此前 gate/damp 调参都在糊底上调。修法：`noteOff` 时查踏板时间轴（`pedalReleaseTimeAfter`，同刻 U+D 抬事件先释放、多来源任一踩着阻挡、无未来抬起等真抬）预排释放；加示范真实调度顺序回归测试（旧单测顺序相反未覆盖）。离线模型：有效延音中位主题 5.99→1.20s、高八度 5.87→1.18s、高潮 5.45→0.80s、尾声 5.73→0.97s；并发中位 27/39/76/60→5/7/10/11。②**音符错位**（`public/piano-score.js`，2187→2174 音，跟弹组数 R781/L566/双手929）：按 corrections200.json 30 组修正——四分休止误读八分致右手提前半拍（42/44/46/50/52、66/70/74/76/78）、无休止误加八分休止（43/47）、四分音误读八分（36 后半、44/52、54 首、58 中段）、高八度段 66–79 旋律型整体错（66/70/74/78 恢复四分休止+6 组 Eb-F-Eb-F-Ab-F 42 型带 8va、左手 Eb3/Ab2→Gb3→C4；67/69/71/73/75/79 Eb/Bb 型）、删多编内音 38 C4/53 Bb4/57/58 F4、51/55 左手 3 音琶音二分+@2 重击；82–129 核过无误不回退。低置信不臆造保留：57 内声部选择（删 F4 置信 0.65）、55 左手 @2 下声部 Bb3、76 左手上音 F4、79 @1.5 后附点和弦 voicing 保留原编码。③**速度漂移**：录音实测主题 ≈99.2/高八度 ≈100.1/高潮 ≈112/尾声 ≈93.6，tempoMap 改主题 100→99（beat200/35 小节起，33–34 不动）、56 小节起渐慢 97.5→96（284/292 拍，59 桥段 96 接回）、高八度 102→100、高潮 111→112、尾声 97→94，拼接压缩段 509–513.5 语义保留；总时长 280.4→282.6s。对齐管线复测 lag（4 小节块，对照组 0.99）：主题 35–58 由 0.94–1.34 压到 0.85–1.09、高八度 1.81–2.30→0.83–0.90、高潮 2.26–2.66→0.92–1.48、尾声 2.68–3.06→1.87–2.51（尾声残余漂移仍在，如实记录）；旋律精确率 43–46 小节 26%→45%、75–78 小节 5%→45%、67–70 小节 19%→40%。④**主题停连+声部**：35–58 新增 gate/damp（旋律 0.95/0.05、内 RH 0.85/0.30、低音 0.90/0.18、内 LH 0.85/0.30，句尾 40/48/56 末音 gate×0.8/damp+0.25，长音规则沿用）；41–58 顶声部 ≥80 vel×0.40、组顶 ≥75×0.65、内声部 68–73 +0.05；踏板修好后 B/C damp 下调（高潮内 R 0.55→0.45/低音 0.60→0.50/内 L 0.60→0.50、高八度内 R/L 0.55→0.45，gate 相应放宽）。⑤**和弦层**：isExt 补 11/♭7 延伸音（主题 28 音误切消除）、CHORD_SEGS 修 81 前半 Ab7+beat2 Gbmaj7/112 Ab/57 Bbmaj7 漏降号；踏板干洞修 40/48/56（小节首不抬、beat2 首音处换）与 86/121（分数拍和弦段不触发换踏板），踏板事件 350→360。⑥**力度平滑+rubato**：35–58 力度档 [0.175,0.65,0.175] 核平滑、单小节孤岛档（35 mf/39 f）50/50，vel 中位 35 小节 0.548→0.484、39 小节 0.709→0.579；主题 rubato 幅度 0.044→0.030、句中 4 小节尾（36/44/52）拖拍半幅。验证：tests 213/213（音数/哈希/跟弹组数/tempoMap/踏板释放时序/干洞/停连断言更新，新增 P0 回归例）、typecheck 过、public JS 全过 node --check；本地 headless 冒烟从 35 小节/高潮/尾声播放 59.7–60.2fps、零 pageerror、voiceCount 6/14/14，截图与指标在 proactivity/20270101-piano-beat200/smoke/。版本 bump `?v=20270101h`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101h` 标记核对。像不像以用户耳朵为准。
- **第 313–507 拍（63–111 小节）声部层修正（2027-01-01 深夜，用户「313 到 507 拍音调大面积错位」）**：两路审计（底稿 workspace/proactivity/20270101-piano-beat313/{ALIGN313,REREAD313}.md + corrections313.json）一致结论——谱面音高/时位无大面积错（chroma 最佳移调 0、时移扫描无反超、谱图逐音核对无整段八度/模板/左右手错），错在演奏层 vel 且逐段方向相反，改音高 0 个、音数 2174 与谱面哈希不变、踏板/gate/damp/跟弹不回归。实施（`public/piano-score.js` 演奏层注释 11，764 音 vel 改动、升 53/降 711，范围外 59–62 与 112+ 逐音不变）：63–64 桥段顶上行琶音 >68 ×0.55（8 音，0.65–0.74→0.35–0.41，录音存在度 −15.6dB）；66–79 高八度顶音 ≥84 经 h 版改音后是真旋律（存在度 −3.5dB、录音主导率 37.5%）却被 f 版压制 vel 0.07–0.15，恢复至 0.66–0.72（32 音，同组非顶封顶至顶下 0.07，65 入口 0.75 与 73–79 同型 0.74 为锚）；80–104 高潮反向层错（顶 vel 0.92 却存在度 −18.5dB、录音主导 pad/低音层中位 52），顶音降至 0.40–0.50、77–83 组 ×0.30（存在度 −33.7dB）、内声部右 ×0.84/左 ×0.92、低音保持原 vel 相对前置，旋律线仍可辨；105–111 骨架顶 87 降至 0.60–0.61、82 层升至 0.78–0.82（峰值组 0.74）、峰值 90/92/94 恢复封顶 0.78–0.80（含 108 全曲最高 Bb6 旧 0.07→0.80，≥94 压制其余不回归）、非旋律封顶 0.76 形成双层。主导层指标（ALIGN313 口径，顶/内/低%）：66–79 顶 ≥84 组 12.5/78.1/9.4→100/0/0、82–104 高潮 100/0/0→8.7/4.4/86.9（顶 vel 中位 0.938→0.457、内 0.716→0.613、低 0.788→0.776）、105–111 87.2/0/12.8→33.3/41/25.6（顶 87 组内声部主导 60%）；对照 59–62、65、112、114–116 不变（114–116 同型层错本轮按用户范围不动，用户未投诉）。验证：tests 213/213（音数/哈希不变，vel 层断言更新+新增 63–64/66–79/80–104/105–111 专项）、typecheck 过、public JS 27 文件全过 node --check；本地 headless 冒烟从 313 拍/84 小节/105 小节播放 59.4–60.3fps、零 pageerror、voiceCount 3/15/11，截图与指标在 proactivity/20270101-piano-beat313/smoke/ 与 metrics313.txt。版本 bump `?v=20270101i`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本条为推送前预写，推送后以同步记录与线上 `?v=20270101i` 标记核对。像不像以用户耳朵为准。
- **第 313–507 拍感知音调偏高修正 E7（2027-01-02，用户「313–507 拍还是错位、音调比原曲高」；本地备推未推送）**：离线采样等价渲染（谐波合成含 vel^1.45/gate/damp/踏板释放/混响近似）与录音约 129.7–238.7s 逐句比感知主导（A 计权谐波残差峰）/音区重心/chroma，底稿 workspace/proactivity/20270102-piano-beat313-high/。现版偏高量化：63–64 主导差中位 +7 半音（渲染主导中位 74 vs 录音 65）、66–81 音区重心 +4.05（66–72 +1.20、73–79 +0.65）、105–111 重心 +0.66 且频谱亮度 1.38×、全段重心 +1.65；80–104 重心已低 −4.04、主导差 −3，不再降。变体频谱选优（全段 exact/±2/MAE/重心差/chroma）：A 现版 0.200/0.329/6.56/+1.65/0.987，B 顶降八度 0.126/0.209/9.19/−4.71/0.992，C 顶再压制+内前置 0.185/0.305/7.71/−2.04/0.984，D 顶降四度 0.117/0.197/8.33/−0.82/0.987、降五度 0.123/0.228/8.63/−2.66/0.980，E 分段混合 0.215/0.323/6.61/−1.38/0.990 最优。实施 E7（`public/piano-score.js` 演奏层注释 12 + `public/piano.js`）：新增演奏层 soundMidi（缺省=谱面 midi；示范发声与音块/键盘亮键跟随 soundMidi 一致，谱面 midi/跟弹目标不变），只动 start∈[313,508) 共 212 音（范围外逐音 0 改动、踏板/gate/damp/timing 0 回归、音数 2174 不变）：63–64 右手 >68 发声降四度（8 音 soundMidi=midi−5，主导中位 74→70）；65–72 顶声部 vel×0.45（87 层约 0.68→0.31）、右手内声部 +0.12 前置（主导 87→84、采样滤波随 vel 变暗）；73–79 顶声部 vel×0.85 轻压、≥84 内声部 +0.12；80–104 不动；105–111 顶声部 vel×0.45（87 约 0.60→0.27、峰值 90/92/94 约 0.80→0.36）、内声部 +0.12（82 层 0.86–0.92 成主导，主导中位 87→82）。验证：tests 213/213（E7 断言更新+soundMidi 专项）、typecheck 过、public JS 37 文件 node --check 全过；本地 headless 冒烟从 313 拍/84 小节/105 小节播放 59.8–60.3fps、零 pageerror、voiceCount 3/15/11（proactivity/20270102-piano-beat313-high/smoke/）。版本 bump `?v=20270102a`（全站 76 处统一，dock.js 20261219c 与 sound.js 无版本不动）。本地备推，未推送；像不像以用户耳朵为准。
- **全曲认真迭代（2027-01-02，用户「照网站乐谱/演奏认真改、自己听几遍毫无违和感」；本地备推未推送）**：离线采样等价渲染（谐波合成含 vel^1.45/gate/damp/踏板释放/混响+高架近似）全曲 2174 音 vs 原曲录音逐段量化（感知主导 exact/±2/MAE、音区重心、chroma、频谱质心、RMS 弧、停连谷值、onset flux lag/相关；录音仅内存分析未嵌入/采样），5 轮 47 个变体选优、变差回滚，底稿 workspace/proactivity/20270102-piano-full-iter/。基线违和排序高潮（综合分 0.925）<桥（1.094）<高八度（1.182）<尾声（1.736）<骨架（1.982）<主题（2.198）<引子（2.806），主因力度弧太扁（安静段 RMS 高出录音 +2~+4dB、高潮/尾声偏低）+声部层逐段错位（E7 顶压制在 65–72/105–111 过头、高潮顶 0.40–0.50 主导差 −3 半音重心 −4.2、尾声 113–120 旋律 vel 0.85–0.95 过响、121–128 过静过断）。实施演奏层 13（`public/piano-score.js`，只动 35 小节起 vel/gate/damp/timing 共 1884 音，谱面音符/跟弹/踏板/200 拍前与末小节逐音 0 改动）：主题旋律 ×1.18 其余 ×0.88；桥 63–64 顶再 ×0.6（还原谱面音高实测更差、保留降四度发声）、59–64 damp×0.4/gate+0.08 延音；高八度 65–72 顶恢复 E7 前 80%、73–79 还原、非旋律 ×0.82；高潮旋律 ×1.55 封顶 0.80、内右 ×1.18、低音 ×0.88；骨架顶恢复 75%、内右 −0.06；尾声 ×1.15 更连、121–128 再 ×1.3 且 damp=0、113–120 旋律 ×0.85；力度弧桥 ×0.88/高八度 ×0.9/高潮 ×1.05/尾声 ×1.05；35–112 非旋律 damp+0.15/gate−0.05；65–81/105–112/121–128 rubato ×1.5。回滚未保留：桥还原音高、82–88 旋律升八度、尾声抬顶、整体 rubato 增减、三处 tempo 改动、EQ 微调（收益 +0.002 且动 200 拍前母线）。改后综合分总 1.799→2.168、35 小节后 2.043→2.308；逐段主导 exact 引子 .637→.637/主题 .352→.344/桥 .273→.273/高八度 .234→.362/高潮 .158→.240/骨架 .293→.366/尾声 .400→.409，RMS 弧差收窄至 ±1.9dB 内。验证：tests 213/213（演奏层断言更新至层 13）、typecheck 过、public JS 43 文件 node --check 全过；本地 headless 冒烟 35/63/70/84/105/121 小节播放 59.3–60.4fps、零 pageerror、voiceCount 8–17。版本 bump `?v=20270102b`（全站 76 处统一，dock.js 两处 20261219c 与 sound.js 无版本不动），manifest ~/workspace/board-games-push-20270102b.paths（NUL 分隔 31 文件同集）。本地备推未推送；渲染为采样等价近似、pad 持续层仍以钢琴织体呈现，像不像以用户耳朵为准。
- **瀑布流/在线钢琴视图（2027-01-02，用户「完全按照这个网站来，先1，再2，后3，把这玩意硬搬到网站里」；本地备推未推送）**：参照用户截图（黑底网格、左和弦标记 Ab7/Gb 与 Gbmaj7、右手蓝块带指法数字、左手绿块、底部键盘 C4、顶部双手/纵向/演奏控件）原创实现，不复制对方代码/素材/商标。教学区新增绿色「瀑布流 ▶」入口（与示范/跟弹并存），全屏覆盖层：纵向音块落向键盘判定线（块长=时值、右蓝左绿、块底指法数字 1–5 按手位推算并标注、左和弦标记滚动+当前段钉判定线左上、拍/小节网格+右侧拍号+八度竖线、底部 Canvas 键盘同步亮键 C4 标记、点画面播放/暂停含「点击播放」pill、点键盘可弹奏多指刮奏）。播放项目 1→2→3 完整拼接（A58/B54/C17 小节，拍位 0/296/512/580，边界金线标记）：播放/暂停、进度拖动、项目 1/2/3 跳转+小节/拍显示、速度 0.5/0.75/1/1.25（教学区同步新增 1.25×）、双手/左手/右手过滤同时作用于发声与显示、纵向固定、全屏按钮、Esc 关闭（关闭暂停并恢复教学区分段范围）。音频不自建调度：复用示范音频时钟 lookahead（vel/gate/damp/踏板/soundMidi 全演奏层），音块底边到判定线拍位=start+timing 与 noteOn 严格同步；暂停/拖动/跳转/变速/换手统一经 seekBeat/setSpeed/setHand 的 silenceDemo 取消已调度音符再重锚（换手播放中也取消另一手 lookahead 音，教学区手过滤同步受益）。数据：`piano-score.js` SCORE 新增导出 barStartBeat/chordSegs（141 段）/projects（音符零改动）；新模块 `public/piano-waterfall.js`（纯逻辑 computeFingerings/visibleRange 二分窗/chordAtBeat/barBeatAt/projectAtBeat/buildKeyGeometry 可单测 + Canvas 控制器，host 通道接 piano.js）；性能只绘可视窗（高潮窗扫 ~180 音绘 ~73 块）、扁平填充零 shadowBlur/零逐帧渐变、几何缓存、DPR 封顶 1.5。验证：tests 218/218（213+瀑布流 5 例：数据导出/定位边界/可视窗对暴力/指法单调分布/键盘几何）、typecheck 过、public JS node --check 全过；本地 headless 冒烟 24/24（开视图/点画面播放/暂停冻结/跳 1·2·3 段拍位/拖进度/手过滤同步/播放中变速换手/关闭暂停/跟弹与示范不回归/移动端 390px/亮色主题仍黑底/零 pageerror），高潮段 83–85 小节播放 fps 59–60（10 采样中位 60，软件渲染），截图与指标在 workspace/proactivity/20270102-piano-waterfall/。与截图差异：可视窗约 8 拍（截图约 3.2 拍）、多底部运输条与左上曲名、当前和弦钉住而非纯滚动、键盘音域 24–105 整幅（截图裁切约五八度）、C4 标记在键内、指法为推算可能与对方不同、双手为三段按钮非下拉、演奏为播放开关非模式菜单。版本 bump `?v=20270102e`（全站 77 处统一含新模块 import，dock.js 两处 20261219c 与 sound.js 无版本不动），manifest ~/workspace/board-games-push-20270102e.paths（NUL 分隔 33 文件：上轮 31 同集 + 新增 public/piano-waterfall.js + 本轮改动的 public/piano.css）。本地备推，未推送。
- **瀑布流全曲对照修正（2027-01-02，用户两截图对照「同样是项目2，为啥你的和他的不一样」+「不光这块，其他地方也不一样」；本地备推未推送）**：像素量化确认差异两层。显示层：参考卷帘完整88键（52白键）、白键音亮色/黑键音暗色（右#35a7fa/#205c8a、左#00d69f/#007657）、无拍线只有小节/和弦线、约7.56拍一屏、短音块Played延长约1–1.5拍、指法白字黑描边；旧版裁切48白键、黑白同色、每拍网格、块长=谱面时值、块位用演奏层soundMidi。已对齐：WF_RANGE 21–108、黑白键明暗色、去拍线、7.6拍一屏、displayDur短音延长、块位按谱面midi。编码层全曲三段逐小节审计谱图：项目3（113–129）无差异；项目1引子左手voicing模板替代（1/9、3/11、8/24、19/27）、主题变体抹平（47/54/55）、57/58降号漏读；项目2的59–62整段模板错位（谱面59 Eb-F-Eb-F+LH Bb2，旧编码Bb-Ab-Bb-Gb高三度；60/62旋律提前半拍）、63局部、68/77/78/79/80左手声部八度、75顶音、86左手尾拍、89–104内声部/左手简化重配与重复轮次丢低音、92/96/100/104右手改写、105–111内音简化与108晚一拍。已按审计修正232音、删18、增28，总音数2174→2184，跟弹组数782/567/928同步，buildScore排序保证调度。tests218/218、typecheck过、本地冒烟beat295同拍位截图形态与参考一致（Eb暗/F亮叠置）、高潮60fps、零pageerror。残余：89–104/105–111内声部exact音高置信中（谱图约527px宽）、63装饰音序、指法为推算与对方不完全一致。版本`?v=20270102e`，manifest ~/workspace/board-games-push-20270102e.paths（33文件同上轮集）。本地备推，未推送。
- **瀑布流项目2一一对应修正（2027-01-02，用户「把项目2再看那个网站一一对应地修」；本地备推未推送）**：59–112逐段审计（谱图放大+录音+卷帘截图像素量测）。锚点59–60音高/时位/手别已对应，残余指法漂移（右手Eb–F应恒2–3）已硬校准、块宽/块长对齐。编码修正：63–64整小节模板错误重读（Cm7/F7和弦A♮/C/Eb型，旧降五度soundMidi撤销）、65顶音、66/70/74/78双音下音、68高和弦实写无8va整体过高、77@1.5、79尾多音删/80缺音补；82–112重复轮次模板套错（93/97/101与94/98/102左手高位voicing无低八度、90型右手内音移位删多编+左手ostinato补音、91型+2.5补F3、96/104补F4、108连音重击删、84/88尾拍F1、86交替单音）。净+18音2184→2202，跟弹779/572/926。显示对齐：ppb挂白键宽（旧7.6拍/屏纵向拉长75%→2.05×whiteW）、同音黑缝裁剪、块宽白0.97/黑0.60白键宽、指法0.85×块宽、键盘高3.35×whiteW、和弦pill底衬+未来段提亮+钉住去重、判定线降亮、背景#0a0a0a。tests218/218、typecheck过、本地冒烟beat295/296同拍位截图形态一致、高潮60fps、零pageerror。残余：63左手@2.5第三音/68@2顶音/94型左手+0.5等中置信未编音、指法推算与对方不完全一致、块长为played近似。版本`?v=20270102e`，manifest ~/workspace/board-games-push-20270102e.paths（33文件同上轮集）。本地备推，未推送。
- **瀑布流多处对不上修正（2027-01-02，用户三图 75/78/81 小节对照；本地备推未推送）**：逐音复核 75/78/81 谱面编码无误（音数 2202 不变、跟弹不动），差异全在显示层。根因：ppb 旧 `max(40,min(62,whiteW×2.05))` 分屏半宽被下限钳 40、一屏 17.6 拍 4.4 小节（参考面板 1.9 小节 ppb/whiteW≈3.5）；displayDur 把所有 dur<1 拉到 0.95–1.15 拍（八分比四分长），同音裁剪后 0.46 拍近方形块叠成粗虚线柱，而参考块高是演奏门控（内声部/重复和弦 0.08–0.26 拍、旋律约 1.2 拍、81 段 2–4px 细线指法悬线上方）。修正（`piano-waterfall.js` 纯逻辑 `waterfallPpb`/`classifyDisplayNotes`/`fingerFontSize` 可单测）：ppb≈whiteW×3.3（钳 36–96）+ fallH 约束一屏 7.6–9.5 拍，窄高屏 ppb/whiteW 封顶 5 保块形；块宽白 0.82/黑 0.50×whiteW；分角色块长——同手同音间距 ≤0.55 run≥3 dur≤0.5 且 damp≥0.2 → thin 0.13 拍细线（81 小节 40 音全中、59–60 锚点 0 中，单测锁定；damp<0.2 的高潮/尾声顶声部同型重复走 0.42 拍 repeat-short 不压细线）、左手四分重复和弦 0.62 拍短块列（77–79 全中）、高 damp 内声部八分 0.26/四分 0.55、旋律短音 0.95–1.2、长音不变；取消同音裁剪（旋律重复叠置成带指法分段长柱）；细线指法悬线条上方、指法字号约 11px 级（10–12 钳）；键盘亮键过滤用 max(end,gateEnd) 保 gate 时长。验证：tests218/218（断言并入既有瀑布流几何例，含 thin/ppb 专项）、typecheck 过、public JS node --check 全过；本地 headless 分屏 808×900 冒烟 beat360/373/374/387 截图（ppb66.9、一屏 9.5 拍）+ 295/296 锚点不回归、高潮 6 采样 fps 中位 60（59–60，软件渲染）、零 pageerror，截图与报告在 workspace/proactivity/20270102-piano-wf-fix2/。残余：分屏高宽比与参考面板不同，ppb/whiteW 与一屏拍数不可同时全等（分屏 ratio≈4.3、一屏 9.5 拍 vs 参考 3.5/7.6 拍，全屏 1440 时 ratio=3.3、一屏约 8.3 拍两全）；细线 0.13 拍在分屏约 9px 仍粗于参考 2–4px；80 小节左手稀疏过渡只 51 重复音短块、余保持长块；指法推算与对方不完全一致；未推送线上未验。版本 `?v=20270102f`（全站 77 处统一），manifest ~/workspace/board-games-push-20270102f.paths（33 文件同上轮集）。本地备推，未推送。
- **65–112 谱面审计补修（2027-01-02，并入 f 版；本地备推未推送）**：逐小节审计新发现三处高置信编码错误，改 `piano-score.js` STRICT_NOTES 源层（演奏层 vel/gate/damp 按新声部角色自动分层、跟弹目标同步、组数 779/572/926 不变）：75 右手 @1.5（361.5 拍）70/75→65/70（模板复制错，dur0.5 不变，65 内 vel0.468/gate0.69/damp0.6、70 顶 vel0.671/gate0.82/damp0.2）；71 右手 @0/@0.5/@1 补内音 77/80/77（dur0.5，vel 与同柱内声部逐一相等 0.539/0.551/0.539）；80 右手 @3（383 拍）61/65/70→54/58/63。音数 2202→2205，谱面哈希/三处抽查/跟弹目标断言更新（不增例数）；其余 65–112 无差异，77/78 四分重复、81 八分重复实写保留（18/24/40 音锁定）。残余未盲改：108 漏攻击音高置信 40%、90/94/98/102 @0 疑漏内音 55%。验证：tests218/218、typecheck 过、public JS node --check 全过；本地冒烟 beat360/387 等截图更新（ppb66.9、一屏 9.5 拍）、高潮 6 采样 fps 中位 60（59–60，软件渲染）、零 pageerror，报告 workspace/proactivity/20270102-piano-wf-fix2/REPORT.md。版本保持 `?v=20270102f`（全站 77 处），manifest ~/workspace/board-games-push-20270102f.paths（33 文件同集，含 piano-score.js/test/piano.test.js/CONTRACT.md）。本地备推，未推送。
- **356 拍后一一对应修正（2027-01-02，三段审计实施；本地备推未推送）**：356 拍前编码不动（717 音哈希锁定抽查，显示全局规则可影响但 59–60 锚点零细线/指法逐音不变）。编码改 `piano-score.js` STRICT_NOTES 源层（演奏层 vel/gate/damp 自动分层、跟弹同步，音数 2205→2208、跟弹组 781/572/927）：79@3.5（379.5 拍）恢复右手 75 dur0.5（置信 85%，vel0.746/gate0.82/damp0.2）；108@2.5（494.5）补右手单音 90 dur0.5（存在 85%/音高 40%，vel0.585）；107@2（490）长和弦 82/87→80/85 dur3（65%，连音跨入 108@0 为同一合并音、无独立连音对可改，80 内 vel0.82/damp0.375、85 顶 vel0.465）；111@2（506）单音 75→77/82 双音（70%，77 内 damp0.6、82 顶 damp0）；112@0.5（508.5）下音 75→77（60%）。显示改 `piano-waterfall.js classifyDisplayNotes`：WF_THIN_DUR 0.13→0.07（参考 2–4px）；重复 run 且（damp≥0.2 或 dur≤0.25 或同起音组≥2）→thin——右手 run 整组判定（82–88 顶声部全细线、96 的 65 单/双交替与 106 的 87 内/顶交替同音块长跳变整列统一细线，单音旋律重复 run 仍 repeat-short 0.42），左手逐音判定且和弦组条款只在 bar<113 生效（113 左手重复和弦零细线保留、114 仅十六分本身细线，122 左手十六分/128 重复层 48 音全细线，128 的 94 倚音走 ornament）；inner-short 八分 0.26→0.38、bar≥113 内声部/accomp→0.26（尾声稀疏）；melody 八分上限 1.05→0.85；ornament 显示 ≤同手下一音间距×0.9 封顶（全曲无重叠）；repeat-chord 0.62→0.55。同音重复指法锁定（computeFingerings 后处理）：同手同音间距≤1 拍成链沿用链首指法（106 的 87 整列 4 指）、FINGER_ANCHOR 覆盖优先且作链基准，锁定破坏同组指法单调时整组回退原推算（96 的 65 首现 1 指入和弦后整列 4 指）。全曲角色分布 thin642/repeat-short65/repeat-chord46/inner-short455/melody303/long545/accomp-short85/ornament56/inner-long11。验证：tests218/218（音数/全曲与 356 前哈希/五处抽查/跟弹组与目标/113 零 thin/122·128 thin/81·82 thin/96·106 整列/ornament 封顶/指法锁定与 59–60 锚点断言更新，不增例数）、typecheck 过、public JS 44 文件 node --check 全过；本地 headless 分屏 808×900 冒烟 beat356/387/400/440/480/512/548/572 截图（ppb66.9、一屏 9.5 拍、drawn 38/88/88/75/82/59/56/55）、高潮 400 拍起播 6 采样 fps 56,60,60,60,60,60 中位 60（软件渲染）、零 pageerror，报告 workspace/proactivity/20270102-piano-356/REPORT.md。残余置信如上标注（108 音高 40%、112 下音 60%、107 和弦 65%、111 双音 70% 均非确证，待用户听辨/更高清谱图）；指法仍为推算。版本 `?v=20270102g`（全站 77 处统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102g.paths（33 文件同 f 版集、NUL 分隔、源码外）。本地备推，未推送。
- **项目2演奏层修正（2027-01-02，声部层审计实施；本地备推未推送）**：根因 soundMidi 全曲=midi 无错发声，错在 vel 层叠加反转（89–104 内 75/77 vel0.89 盖顶 78/82 的 0.43–0.46、105–111 顶 87 的 0.45 vs 内 82 的 0.84、112 顶 0.95 断崖、80–81 顶钳 0.351 内 0.54 低 0.70、63–64 顶 70/69 的 0.28–0.33 掉洞、65–72 顶 0.50 内 0.54 反转 28/29 组、71 补内 77/80 最响、ostinato 中位 0.71）。实施 `piano-score.js` buildScore 末尾后处理层 14（定点→全局护栏压内保顶→timing，只动 59–112 vel/timing；编码音/跟弹/gate/damp/踏板/瀑布流显示不变，项目 1/3 逐音不变，实测仅项目2 vel 692 音/timing 249 音变化）：63–64 顶→0.48 内 60 封顶 0.44；65–72 顶 0.58–0.61 内封顶 0.54、71 补 77/80→0.50；76 顶 85→0.70、79 补 75→0.62、78 内 70→0.44 低 54 封顶 0.50；80–81 顶 72/75→0.62、63/65→0.56 内封顶 0.50 低封顶 0.58；89–104 内 75/77 封顶 0.70 顶 77–82→0.65–0.68、左手 ostinato 等比缩至中位 0.62；105–111 顶 87→0.60 峰值 89–92→0.68–0.71 内 82/77 封顶 0.70/0.66、107 内 80→0.62 顶 85→0.60、108 补 90→0.54、111 内 77→0.60 顶 82→0.64；112 顶→0.72 内 77→0.62 低→0.68 消断崖。全局护栏逐组零违反：65–81 顶≥内+0.03、82–104 顶≥内+0.02 内≤0.72、105–111 顶≥内−0.10 内≤0.70、82–112 低音≤0.68；timing 钳 ±0.06 且顶音不晚于同组内声部（跨组 onBeat 单调、组均值步进 max 0.030）。定点值经离线采样等价渲染对照原录音在目标带内四变体选优（顶取低端/ostinato 中位 0.62 胜出，底稿 workspace/proactivity/20270102-piano-p2perf/）：59–64 主导中位 65→66（录音 66）mae 3.45→3.00 重心差 −4.71→−3.84 exact 0.515→0.455；65–81 exact 0.330→0.404 mae 4.41→3.79 主导 77→78（录音 78）重心差 +2.48→+3.45；82–104 主导 68→70（录音 73）重心差 −1.99→−0.24 exact 0.120→0.104 mae 7.13→7.60；105–112 主导 82→87（录音 89）mae 3.07→2.76 within2 0.561→0.659 exact 0.390→0.317 重心差 −0.41→+1.04；RMS 弧 59–81 相对变响、82–112 变静（norm +2.49→+2.21dB）。残余：105–112/82–104 exact 与 65–81 重心未改善（感知层差按审计纠正与录音主导代理指标不完全一致，待用户听辨）；内声部/低音硬封顶处力度分布压平。验证：tests218/218（护栏逐组/定点/timing/71·79·108 补音断言更新，不增例数）、typecheck 过、public JS 44 文件 node --check 全过；本地 headless 808×900 冒烟项目2 beat312/340/400/480/508 瀑布流 drawn 37/39/88/82/44、高潮 400 拍起播 6 采样 fps 60,60,58,60,60,60 中位 60（软件渲染）、零 pageerror。版本 `?v=20270102h`（全站 77 处统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102h.paths（33 文件同 g 版集、NUL 分隔、源码外）。本地备推，未推送。
- **378–510 拍演奏听感修正（2027-01-02，三路审计实施；本地备推未推送）**：只动 start∈[378,510)（79@2–112@2，112@2 无音），段外 1206 音编码+vel/timing/gate/damp 逐音哈希与 h 版一致（db52f669…，单测锁定）、踏板事件不变。编码确证改（STRICT_NOTES 源层、跟弹同步、2208→2207 音、跟弹组数 781/572/927 不变）：106@3 与 110@3 顶音 90→92、108@2 删 92、108@2.5 单音 90→92；其余低置信不盲改。听感层 15（`piano-score.js` buildScore 末尾后处理，段内 vel 783/gate 935/damp 797/timing 63 音变化）：79@2 尖峰 0.764→0.68、80 长音延音（gate+0.08/damp×0.5）、81 timing 钳≤+0.02+vel 呼吸轮廓+左手−0.05+顶 63/65→0.60±轮廓+bass→0.54；82–88 低顶音（RH 全 61–65 同音重复、旧 vel 中位 0.736/gate1/damp0、录音主导 72–84 为 pad 不可补不抬顶不加音）去砸 vel−0.10+重复衰减（中位 0.618）/gate0.70/damp0.44、内声部微抬封顶顶下 0.03；89–104 低顶音组（≤68，48 组）同样压、内 70–75 +0.03、真顶 77/78 不抬；105–112 三层倒置（顶 87 的 0.60/内 82 的 0.70/LH0.68）收窄——左手×0.92、innerL 封顶 0.64、bass 封顶 0.63、顶 87→0.64±0.03 轮廓、内 82→0.68、峰值 89→0.70/92→0.74、顶 gate0.80/damp0.30、timing 钳±0.03；全局 82–112 顶 gate1/damp0→gate0.90/damp0.25（低顶/105 按段值）、短音 offBeat 不落踏板边界后、非顶 gate=顶×0.8/damp=顶+0.2 温和半踏板；护栏 innerL≤0.64、bass≤顶−0.03、82–104 内≤0.72 且顶≥内+0.02 逐组零违反；89–112 内/左 vel+0.04 作 RMS 约+0.5dB 等效补偿。变体渲染选优（26 变体，采样等价渲染 vs 原录音，chroma/重心/谷深/RMS 为主、不追 pad 主导 mae，底稿 workspace/proactivity/20270102-piano-378-510/）：非顶按现值×0.8/+0.2 谷值过深（−10.1 vs 录音−8.6）重心上漂弃用、相对顶音版胜出；lowCut 0.10、rmsComp 0.04、topGate0.90/damp0.25、lh105×0.92 组合最优。改后逐段（综合分/chroma/重心差/谷深/RMS弧）：79–81 0.900→1.087、chroma0.802→0.905、谷−8.0→−8.9（录音−8.6）；82–88 0.995→1.380、chroma0.830→0.896、重心+1.35→+0.25、谷−7.9→−9.7（录音−11.1）；89–104 1.564→1.638、exact0.119→0.163、段 RMS 仅−0.11dB；105–112 1.843→1.706（exact0.317→0.293、重心+1.05→+1.22、RMS−0.33dB，三层收窄与录音主导代理指标不完全一致）；378–510 合计 1.669→1.648、chroma0.988→0.992、重心+1.38→+1.33、谷−8.1→−8.0（录音−8.6）。瀑布流显示角色仅 8 音变化（80 长音延音 2、长内声部 5、108@2 删 92 后 87 成旋律 1），thin 642 不变。验证：tests222/222（全量含 local2p 4 例，旧报 218 为不含该文件口径；断言更新不增例数）、typecheck 过、public JS 44 文件 node --check 全过；本地 headless 808×900 冒烟 beat378/400/440/480/508 drawn 67/86/75/82/44、高潮 400 起播两轮 6 采样 fps 中位均 60（48,60,60,60,32,52 与 39,45,60,60,60,60，软件渲染早采样含采样加载）、零 pageerror。版本 `?v=20270102i`（全站 77 处统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102i.paths（33 文件同 h 版集、NUL 分隔、源码外）。本地备推，未推送；像不像以用户耳朵为准，105–112 与 pad 主导段残余见报告。

- 本地双人对战（2027-01-02 用户要求「给每个下棋的增添本地双人对战」）：七种棋（五子棋/象棋/围棋/井字棋/国际象棋/中国跳棋/飞行棋）卡片新增「本地双人」入口，设置弹窗可选棋盘大小（围棋/五子棋），同设备轮流落子，玩家1先手/玩家2后手，回合横幅与双方信息显示当前方，悔棋直接退一步、认输判当前方负、再来一局重开、翻转棋盘按钮整盘旋转180度（boards.js meta.flip，点按坐标同步反转），音效/动画/结算沿用本地对局，聊天禁用。世界棋局新增「本地双人推演」：设置页选单人/本地双人并分别为玩家1/2选势力，shared/world.js createWorldGame({humans}) 两名真人势力不被 AI 操控，对局时钟栏「切换操控」轮流操作并自动暂停。验证：新增 test/local2p.test.js 4 例（七棋回合交替、井字棋/围棋完整结算、世界双人 AI 跳过、入口接线），全套 tests 222/222、typecheck 过；本地 headless 冒烟七棋各进本地双人成功落子/掷骰、翻转按钮可用、世界双人开局 humans=[china,usa] 切换操控至 usa 且自动暂停、零 pageerror。版本 `?v=20270102j`（含并行钢琴 378–510 修正 i 版合并升版，全站 77 处统一），manifest ~/workspace/board-games-push-20270102j.paths（钢琴 i 版 33 文件集 + boards.js/i18n.js/shared/world.js/public/shared/world.js/test/local2p.test.js，NUL 分隔、源码外）。本地备推，未推送。
- **钢琴示范按 Db 大调原版谱修正（2027-01-02 晚，用户发 5 页 113 小节原谱「算了不改，去修改网站」；本地备推未推送）**：三路逐页审计（放大裁切+谱线网格）对照现 129 小节三项目拼接。结构映射：原引子 1–16（12/8）↔现 1–32（原一小节拆两小节、八分=1 拍）、主题 17–40↔现 33–56（+16）、桥段 41–48↔现 57–64、高八度 49–56↔现 65–72、57–64↔现 73–80、原 65–71 重复和弦高潮↔现 82–88、原 73–76/89–94 乐句↔现 114–117/105–110、原尾声 105–113↔现 122–129。确证修正（2297 音）：引子 p legato 力度+198 八分速率（原附点四分=66）、原 9–11/13–15 右手型重复+左手和弦下行 Gb-Bb-Db-F→F-Ab-C-Eb→Eb-Gb-Bb-Db、后半 Eb-Db-Eb 型、左手长和弦补 C6/Eb6；主题内声部长音（Bb3/Bb4）、长音时值收回二分、43 后两组 Db5/Ab4+Eb5/Bb4、49/53 内音 Bb4、54 休止后 Ab4/C5/Eb5、力度异常音修正；桥段 mf 自现 57 起、删 B 还原内音；高八度段界修正（现 65 起 102 拍、段落 65–81）、65/69/73 下声部二分+末和弦 Eb/Gb+左手宽 voicing、67/71 第四八分与 71 末和弦 Db6/Ab5、71 双音织体、72 八分型 Eb-Db-Eb-Bb-Ab-Gb-Ab-Db+左手连音 Db4、77 sub p+下声部全音符、78 cresc.；82–88 按原 65–71 整段重写为 Gb 踏板四音和弦（Gb3/Bb3/Db4/Eb4）+左手 Gb 八度、sf 重音位；105–117 顶音 F6/F5 还原（原被压平为 Eb）、二分和弦时值收回、左手 ostinato 二/三音重复型、108 Db7/C7、111 末 Gb5/Bb5、114–117 底音/末组/左手上层补齐；尾声和弦骨架改 Db/F/Ab、Eb/Bb/Gb、终和弦 Gb6/Bb6/Db7/F7 ff。瀑布流指法终检修半音相邻左手和弦交叉。取舍/残余：129 小节拼接结构保留——原 82–104 七乐句循环与现 89–104 四轮改型、现 113 弱起/118–121 再现、原 104 rit. 小节、111–112 两小节震音合并为现 128，属版本结构差异未整段重构；原 52/60 的 8va 作用域、63–64 过渡和弦、尾声装饰音确切位置、A 型底音 F/Gb 分布存疑未盲改。谱图仅本地对照未嵌入。验证：tests 222/222（音数/哈希/跟弹组 781/571/926/速度表/终和弦断言更新）、typecheck 过、本地冒烟瀑布流 60fps 零 pageerror。版本 `?v=20270102l`，manifest ~/workspace/board-games-push-20270102l.paths（38 文件同 k 集）。本地备推，未推送。
- **钢琴示范根本性重修（2027-01-02，用户「修了个寂寞，照那个网站看模拟钢琴/音符/乐谱，实在不行上网搜」；本地备推未推送）**：停止指标微调。根因：此前 15 层演奏后处理（顶声部压制 0.07 幽灵音/还原/护栏/定点/密度补偿）互相乘除，vel 565 个取值、声部层逐段倒置，谱面音改对后旧压制成新 bug。重修：①编码以 songscription 三项目乐谱+卷帘为唯一标准复核——2207 音逐音不变（哈希锁定），开头 F6/Eb6/F6/Bb6+左 Gb5/Ab5/Db6 与网上 musicnote 版逐音一致、Db 大调 Gb-Ab-Bbm-Fm 循环成立（网上仅结构交叉验证，未复制 MIDI/谱文件）；调外音仅 30/2207（1.4%，多为副属/装饰），可疑仅 57 小节 Bb3+B3 并置待高清谱复核未盲改。②演奏层全部删除重建为单一干净层：vel=谱面 mp/mf/f+小幅段落弧+声部自然分层（旋律+0.06/内-0.07/低音-0.02/伴奏-0.09）+密度补偿，钳 0.18–0.92 无幽灵音、soundMidi=midi 全实发、声部零倒置（逐组断言）；gate/damp 分角色（旋律连 0.96/0.05、高潮伴奏半制音 0.66–0.70/0.45–0.48、尾声更连）；timing 小幅平滑 rubato+和弦展开；踏板按和弦变化点换（保留）；tempoMap 撤录音校准回谱面标记 206/100/96/102/111/97（B→C 拼接压缩保留）。瀑布流细线 damp 条款限尾声前（113 稀疏柱块非细线）。验证：tests 222/222（旧层叠断言整段换干净层断言+演奏层哈希锁定）、typecheck 过。版本 `?v=20270102k`（全站统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102k.paths（38 文件同 j 集）。本地备推，未推送；像不像以用户耳朵为准，pad 层仍以钢琴织体呈现。
- **钢琴示范整体换谱 113 小节原谱（2027-01-02 晚，用户「我都把新乐谱给你了，你还弹旧乐谱，你就不能改一下吗」；本地备推未推送）**：旧 129 小节 songscription 三项目拼接版整体废弃，不再保留。按用户新给 Db 大调原版谱三段转录（proactivity/20270102-piano-113/seg1-48、seg49-91、seg92-113，共 2144 条）重建 STRICT_NOTES：引子 1–16 为 12/8 每小节 6 四分拍、17–113 为 4/4，总拍 484；105–112 左手八度震音与 111–112 右手和弦震音按三十二分交替展开、106/108/110 与 104 倚音置主音前，展开后 2504 音（谱面哈希锁定）。段落：引子 1–16/主题 17–40/桥 41–48/高八度 49–64/高潮 65–88/再现 89–104/尾声 105–113；瀑布流三段跳转改引子+主题（0 拍）/桥+高八度+高潮（192 拍）/再现+尾声（384 拍），UI 文案「项目」改段落名、总拍显示 484。速度照谱面：引子附点四分 66（四分 198）、17 二分 50（四分 100）、65 Poco più mosso 二分 57（四分 114）、104 后半 rit. 88、105 Meno mosso 76，总时长约 257s，无拼接压缩段。力度照谱面档：p 引子/mp 主题/mf 25 与桥、高八度/poco più f 57/sub p 61/cresc. 62–64/f 高潮 65（sf 重音位）/ff 再现 89/f 101/p cresc 111–112/ff 113，演奏层干净层适配新小节号（段落弧/rubato/dense 65–104/coda 105+）。踏板：con Ped. 引子、Ped./simile 主题起逐小节换、段内和弦变化点换、高潮/再现 65–104 半小节换、尾声震音整小节、40 连音小节首音处换不留干洞。CHORD_SEGS 按新谱和声逐小节重建 132 段（骨架 Gbmaj7-Ab7-Bbm7-Fm/Ab）。瀑布流尾声阈值改 105、旧 59–60 指法锚点废弃。存疑残余（保留转录读法不臆造）：转录 uncertain 224 条；段级存疑含 52 小节 8va 极高音 Db7/C7、61/63 左手还原记号落点（E 自然读法）、65–72 密集和弦 voicing、76/80/84/88 左手底音 Ab2/Bb2、97–103 无 8va 标记按谱面音、111/112 震音上和弦、倚音确切节奏位置、引子 1–8 左手高音和弦（G5/Ab5/Db6 等）与 9–16 低八度 Gb4 起的读法差异、47 小节还原记号和弦。验证：tests 222/222（113/484/2504/段落/三段跳转/速度表/震音倚音/跟弹组 745/716/1034 断言全面更新）、typecheck 过、public JS node --check 全过、本地 headless 冒烟全过（示范播放、瀑布流三段跳转 0/192/384、拖进度、跟弹前进、高潮 fps 中位 60/最低 59、零 pageerror，截图 proactivity/20270102-piano-113/）。版本 `?v=20270102m`（全站 77 处统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102m.paths（38 文件同 l 集）。本地备推，未推送；像不像以用户耳朵为准。
- **钢琴 113 小节版听辨错音改正（2027-01-02 晚，三段审计实施；本地备推未推送）**：三段审计（谱图放大复读+原曲录音 onset/谐波残差对照+离线渲染变体，底稿 proactivity/20270102-piano-listen/ 的 AUDIT-{1-48,49-91,92-113}.md 与 corrections-*.json，录音仅本地分析未嵌入/采样）确证错音全部实施，共 295 音次（每条唯一匹配 STRICT_NOTES 行、改后无同手同拍同音重复）：1–48 八处——1/2/5/6 左手 G5→Gb5、20 右手 Ab4+Gb4→Gb4+Eb4（68→63、Gb4 保留）、34 删多音 Ab4、38 Ab4→Bb4、47 Db4→D♮4；49–91 共 251 音逐条按 json（旋律 Gb→F、motif 下方二音、保持和弦、左手四型整体错位一格、61/63 还原记号 Eb3/G♮3、76/80/84/88 拍0.5 底音 Ab2→Bb2 等，52 小节 Db7/C7 确证在场不降八度）；92–113 共 36 音 F 修正——105 Gb3→F3/Eb4→F4、106 拍3 Gb3→F3、111/112 震音下音 Gb6→F6×32、113 Gb6→F6。引子速度确证误算修正：附点四分=66 应为四分=66×1.5=99（旧 198 把附点四分当 3 个四分、引子两倍速），tempoMap 首段 198→99，总时长 257.2→286.3s（引子每小节 1.82→3.64s，与录音 3.40–3.55s 及 17 小节二分=50 的八分等速衔接一致）。音数 2504→2503（仅 34 删 1 音），跟弹组数 745/716/1034 不变、瀑布流三段跳转 0/192/384 不变，演奏层按新音自动分层（vel/gate/damp 哈希更新）。上条存疑销项：52 极高音、61/63 还原落点、76/80/84/88 底音、47 还原和弦、引子左手 G5、97–103 无 8va（确证正确不升）、111/112 震音下音。残余不改（存疑/编配差异）：35/39 右手和弦疑 Fm7 型、41/45 底音疑 Bb3、65–72 密集和弦 voicing 与 88 拍2–3 内音（pad 掩蔽无确证替代）、73 型拍0 F4、极高音（Db7/C7、Bb6/C7/F7）录音存在度极低属演奏层力度问题、pad 持续层仍以钢琴织体呈现、震音速率与倚音确切位置为约定展开、61 左手 medium-high。验证：tests 222/222（音数/谱面与演奏层哈希/终和弦/49 旋律/速度表/总时长断言更新+三段改正抽查并入既有例）、typecheck 过、public JS 44 文件 node --check 全过；本地 headless 冒烟全过（示范引子 2s 实测 3.27 拍=99bpm、瀑布流三段跳转、拖进度、跟弹首组含改正 Gb5 并前进、高潮 fps 中位 60/最低 59、尾声震音段、零 pageerror，截图 proactivity/20270102-piano-listen/smoke-n/）；离线谐波渲染对照录音（同审计管线）92–113 余弦 0.4803→0.4880、105–113 0.2101→0.2282、111–113 0.1561→0.2078、89–104 0.6395→0.6614（105 单小节基本持平 0.124→0.123，底音被左手震音谐波掩盖）。版本 `?v=20270102n`（全站 77 处统一，dock/sound 不动），manifest ~/workspace/board-games-push-20270102n.paths（38 文件同 m 集、NUL 分隔、源码外）。本地备推，未推送；像不像以用户耳朵为准，建议重点听引子速度、49–64 旋律、73–91 左手型与 111–113 尾声。

## 网页钢琴第二首《東南苦行山》（?v=20270102o，2027-01-02）
- 教学区曲目选择：Merry Christmas, Mr. Lawrence（113 小节/484 拍/2503 音，不变）/ 東南苦行山。
- 新曲据用户乐谱图（谱面题「苦行 南山」，不嵌入再分发）逐小节转录：G 大调一升号、4/4、45 小节/180 拍/457 音；速度照标记 60（1）→100（5）→95（28）→100（29）→80（36）→90（37）→96（41）→80（44）；力度 mf（1、20）/mp（5、28）；踏板 29 起 (Ped.) 至终小节释放，5–28 逐小节踏板为演奏层补法。
- 段落：引子 1–4 / 主题 5–20 / 发展 21–35 / 再现 36–43 / 尾声 44–45；瀑布流跳段 引子+主题 0–80 / 发展 80–140 / 再现+尾声 140–180。
- 存疑：♩=96 印在 40 小节末，按换行自 41 生效；26/27 左手低声部谱图裁切，按声部位置与和声判读。
