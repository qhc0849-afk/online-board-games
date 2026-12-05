# online-board-games — 契约（所有开发人员必读）

目标：在线象棋 / 围棋 / 五子棋真人对战网站。Cloudflare Workers + Durable Objects 部署，源码仓库 `qhc0849-afk/online-board-games`。
工作目录：`~/workspace/board-games/`（最终推送到 GitHub，不要自己 push、不要部署）。

## 技术选型（已定，不要改）
- 前端：无框架，原生 JS + Canvas + CSS。`public/` 下直接放静态文件，不做前端构建。
- 共享棋类逻辑：纯 ES Module JS（`shared/*.js`），零依赖、无 Node API，可同时被 Worker（wrangler 打包）和浏览器（`<script type="module">`）直接 import。**注意部署形态**：wrangler `[assets]` 只托管 `public/`，所以浏览器端 import 的是 `public/shared/*.js`（`scripts/sync-shared.mjs` 在 build/dev/deploy 前自动从 `shared/` 同步过去，生成物不提交）；Worker 端直接打包引用 `shared/`。前端 import 路径一律写 `./shared/<game>.js`（相对于 `public/`）。
- 后端：TypeScript Worker + 两个 Durable Object（Room、Lobby），WebSocket 实时对战。
- 部署：`wrangler.toml` + `package.json`（devDependencies 只有 wrangler 与 typescript）。

## 目录结构
```
wrangler.toml
package.json
README.md
CONTRACT.md            # 本文件
src/
  worker.ts            # 入口：/api/*、/ws/* 路由，其余走静态资源
  room.ts              # Room Durable Object（一个房间一个实例）
  lobby.ts             # Lobby Durable Object（匹配队列 + 房间注册表）
  protocol.ts          # WS 消息 TypeScript 类型（仅类型）
  ai-proxy.ts          # AI 聊天代理 POST /api/ai/chat（key/地址只从环境变量读）
  shared.d.ts          # shared/*.js 的 ambient 类型声明（实测不生效，import 前用 @ts-ignore，见 README）
  workers.d.ts         # Workers 运行时最小 ambient 声明（未引入 @cloudflare/workers-types）
shared/
  gomoku.js            # 五子棋规则 + AI（9/13/15 路）
  xiangqi.js           # 象棋规则 + AI
  go.js                # 围棋规则 + AI（9/13/19 路）
public/
  index.html
  app.js               # SPA 入口：视图切换、房间/匹配/聊天接线
  style.css
  boards.js            # 三棋 Canvas 渲染 + 动画 + 触摸/鼠标交互
  sound.js             # WebAudio 合成音效
  ai-chat.js           # AI 悬浮窗（调自家 /api/ai/chat）
  math-bg.js           # 首页数学曲线背景（Canvas + rAF）
  tutorial.js          # 新手教程数据与互动教学（含局面谜题）
  scenarios.js         # 棋局处理模块（情景训练：预设局面起手对弈）
  sounds/              # 随站发布的 mp3（开局 PK 音、终局音）
  blog/                # 静态博客（网站介绍 + 三棋科普文章）
test/
  gomoku.test.js xiangqi.test.js go.test.js   # node:test，可直接 node --test 运行
  backend.test.js      # 后端协议冒烟（Room/Lobby 行为，node:test）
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

## 房间系统（REST，2026-11-28）
- 建房：`POST /api/rooms { game, size?, name?, code?, password?, public? }` → `{ roomId, code, name, public }`。
  - `game`：`gomoku` | `xiangqi` | `go`（非法 400 `{ error: 'invalid game' }`）。
  - `name`：可自定义；空或不传默认“{棋种}房间”（五子棋房间 / 象棋房间 / 围棋房间），超 24 字符截断。`state` 消息的 `room` 里带 `name`。
  - `code`：6 位数字字符串，可自定义；不传由服务端随机生成；已被占用 400 `{ error: 'code_taken' }`。
  - `password`：可选；服务端只存 SHA-256 摘要（hex，Room DO 快照内），原始密码不落盘、不进日志、不回显；最长 64 字符，超长 400。
  - `public`：是否公开列入房间列表，默认 `true`；只有显式传 `false` 才是私密房。
- 加入：`POST /api/rooms/join { code?, roomId?, password? }`（code 与 roomId 二选一）→ `{ roomId }`；都不传 400；房间不存在 404 `{ error: 'room_not_found' }`；密码错 403 `{ error: 'wrong_password' }`。密码校验在 join 这一步做（Lobby 问 Room DO 内部接口核对摘要）；拿到 roomId 后连 WS 不再二次校验（roomId 是随机 UUID，本身即凭证）。
- 房间列表（服务器区数据源）：`GET /api/rooms?game=` → `{ rooms: [{ roomId, code, name, game, size, players, hasPassword }] }`。只列**公开**且**可加入**（`players < 2`，`players` 是已占座位数、数字）的房间，按建房时间倒序；`game` 可选过滤，非法棋种 400。匹配建房默认 `public=false`，不进列表。
- 房间注册表（Lobby DO）：`roomId -> { roomId, code, name, game, size, public, hasPassword, players, createdAt, updatedAt }` + `code -> roomId` 映射，持久化在 `ctx.storage`（键 `lobby`）。建房登记；座位数变化 Room DO 调 `POST /sync { roomId, players, version }` 同步；座位清零调 `POST /unregister { roomId }` 注销（列表项 + 码映射一起清，码可重用）。过期清理：Lobby 每 10 分钟闹钟，超 30 分钟无动静的登记项探针问 Room DO `GET /status`——没人在线注销、有人在只刷新 `updatedAt`；登记为空停闹钟，下次建房再起。探针以“有人在线”为准，不以 `updatedAt` 为准（一局下两小时不会被误删）。
  - **2026-12-05 修过的两个同步坑**：① sweep 探针把任何失败/非 200 都当“房已死”删登记——活房会被误删；现改为探针失败 = “未知”，只在明确没人在线时才注销；② `/sync` 是 fire-and-forget 的绝对人数，乱序到达会把人数写回旧值；现为座位加版本号（Room `seatVersion`，每次入座/离座 +1，`playersVersion` 记在 Lobby 登记项上），Lobby 只接受版本号更大的同步。
- Room DO 内部接口（只供 Lobby 调，不对外）：`POST /init`（建房，含 name/public/password）、`POST /verify { password? }`（密码核对）、`GET /status`（`{ players, connected, recentDisconnect, game, size }`，供过期清理探针；`recentDisconnect` 表示有座位在 60 秒重连宽限内刚断线——探针遇到它也不注销）。
- 房间列表接口带 `Cache-Control: no-store`（客户端刷新也用 no-store，见前端要求）。

## WS 消息协议（JSON，客户端 <-> Worker/DO）
- 建房：`POST /api/rooms`（见上）；进房 WS：`GET /ws?room=<roomId>&name=<昵称>`（Worker 转给 Room DO）。
- 匹配 WS：`GET /ws/match?game=<game>&size?=&name=<昵称>`（Worker 转给 Lobby DO，单例 `LOBBY.idFromName('global')`）。
- 客户端 → 服务端：
  - `{ t: 'join', name }`、`{ t: 'move', move, seq }`（seq 为递增整数，乐观落子用）、`{ t: 'chat', text }`（text 限 200 字符）
  - `{ t: 'resign' }`、`{ t: 'leave' }`（主动离开，见下）
  - 重开（新协议，2026-12-05）：`{ t: 'rematch_propose' }`（对局中仅房主可提；终局后任一方可提）、`{ t: 'rematch_accept' }`、`{ t: 'rematch_decline' }`。旧 `{ t: 'rematch' }` / `{ t: 'ready' }` 已废弃，服务端收到直接忽略。
  - `{ t: 'ping' }` / `{ t: 'pong' }`（心跳，见下）
- 服务端 → 客户端：
  - `{ t: 'state', room: { id, code, name, game, size?, host, players: [{ name, color, connected }], state, history: Move[], chat: ChatMsg[], status, rematch?: { by, kind } } }`（加入 / 重连 / 开新局时全量；落子只发增量 `{ t:'move' }`，不再每次全量广播）
  - `{ t: 'joined', color: 'black'|'red'|'white'|null, spectating: boolean }`（null = 观战；开新局时服务端重发一次，客户端据此同步 myColor——这是 2026-11-28 旧流程“重开后棋盘无法落子”的根因：只广播 state 不重发 joined，换色后 myColor 过期导致 isMyTurn() 恒 false）
  - `{ t: 'move', move, by, state, events, seq? }`、`{ t: 'move_ack', seq, ok, msg? }`（落子确认：ok 去掉 pending 标记；ok:false 客户端回滚并 toast）
  - `{ t: 'chat', name, text, ts }`
  - `{ t: 'system', text }`、`{ t: 'gameover', winner, reason }`（作废时 `winner` 为 `null`）
  - `{ t: 'players', players, host }`（座位变化时发；也带 host）
  - `{ t: 'rematch_proposed', by, kind }`（kind `'midgame'` | `'postgame'`）、`{ t: 'rematch_accepted' }`、`{ t: 'rematch_declined', by }`、`{ t: 'rematch_expired' }`
  - `{ t: 'error', msg }`
  - `{ t: 'ping' }`（服务端心跳，客户端必须回 `{ t: 'pong' }`）、`{ t: 'pong' }`（服务端回客户端的 ping）
  - `{ t: 'player_left', name }`（一方主动离开时发给另一方）
- 匹配流程（Lobby DO）：同一 game(+size) 的队列，先到先配对；配对成功给双方发 `{ t: 'matched', roomId, code }`，双方再各自连房间 WS；队列中发 `{ t: 'waiting', position }`；断开即出队。匹配成功后 Lobby 用 `ROOM.get(ROOM.idFromName(roomId))` 建房（把双方名字带过去）。
- 房主（2026-12-05）：第一个入座者为房主，`state.room.host` 与 `players` 广播都带 host；房主离开后另一入座者接任。重开流程：
  - 对局中：仅房主可提“重开一局”；对方弹同意/取消框；同意 → 新局（座位与颜色不变）；取消 → 双方继续当前对局，棋局原样不动。
  - 终局后：任一方可提“再来一把”，等对方同意才开新局；先手为上一局赢者（赢者执黑——五子棋/围棋黑方、象棋红方，必要时换座；作废或和棋时换先）。
  - 服务端记待定提议 `{ by, kind, at }`，广播 `rematch_proposed`；60 秒无人回应自动作废并广播 `rematch_expired`；提议中重进房间的一方从 `state.room.rematch` 看到待定提议，横幅提示“对方想再来一局，点「再来一局」同意”，点按钮即为同意。
- Room DO 规则：权威校验——只接受轮到该颜色、且 legalMoves 包含的着法，否则回 `{ t:'move_ack', seq, ok:false, msg }`（另有 `{ t:'error' }` 兜底）；着法、聊天、胜负广播给房间内所有连接；断线 60 秒内可凭同一 name 重连回座（名字 + 颜色即身份，不做密码）；一方认输 / 掉线超 60 秒未回判另一方胜；开新局只在双方同意后（见上）。
- 房间码：6 位数字。Room DO 实例名即 roomId（`crypto.randomUUID()`），code 映射保存在 Lobby DO（code -> roomId）。

## 心跳与断连（2026-11-28 定位并修复）
- **根因**：旧后端与旧前端两侧都没有心跳。空闲连接会被中间的 NAT / 运营商 / 代理无声掐掉，任何一方要到下次发消息或收到 TCP 关闭时才发现，于是前端立刻翻成“连接断开，正在重连…”并重连——就是“总断连、指示灯频闪”。服务端本身没有主动断开、也没有空闲超时。
- **心跳协议（2026-12-05 收紧）**：Room DO 每 ~15 秒（`HEARTBEAT_MS = 15_000`，原 25 秒）给房间内全部连接（含观战者）发 `{ t: 'ping' }`，客户端收到必须立即回 `{ t: 'pong' }`；客户端也可发 ping，服务端回 pong。任何消息（pong / 着法 / 聊天 / join）都算“还活着”。超 45 秒（`HEARTBEAT_TIMEOUT_MS`，原 75 秒，约 3 次 ping 无回应）无消息，服务端主动关闭（code 1001，`heartbeat timeout`），随后走正常断线流程（60 秒内同名重连可回座；超 60 秒未回且对方在线才判负）——心跳超时只等于“发现连接死了”，不直接判负、不丢对局。
- 实现：Room DO 一个统一闹钟同时驱动心跳与掉线判负；闹钟只在“有在线连接”或“有待判负的掉线座位”时才排；DO 被唤醒后心跳记录（内存态）为空，闹钟里对无记录的连接先按“刚见到”宽限一轮，不误杀。匹配队列（Lobby DO）的连接不做服务端心跳（排队是短时等待，断开即出队、前端重排即可）。成本：每个有人的房间每 25 秒唤醒一次 DO，免费版可接受。
- **前端必须配合**：收到 `{ t: 'ping' }` 立即回 `{ t: 'pong' }`（已在 app.js 的房间 WS 消息处理里实现），否则长考/观战不动的连接会在 75 秒后被服务端关闭。

## 对手干净离开 vs 断连（2026-11-28）
- **主动离开**：客户端发 `{ t: 'leave' }`（前端在“离开房间 / 回首页”确认后发送）。服务端：立即释放座位（**不走 60 秒断线宽限**），清掉此人的重开投票；向其余连接广播 `{ t: 'player_left', name }`（前端弹“对手已离开房间”，给 [等待] / [离开房间] 两个选择——等待就是留在房间里等新玩家进来）；进行中的对局**作废，不判胜负**（`{ t: 'gameover', winner: null, reason: '{name} 离开了房间，对局作废' }`）；广播新的全量 `state` 与 `players`；座位清零时从 Lobby 列表注销。座位先删、后关连接（code 1000，原因 `leave`），随后的 close 回调里已找不到座位，不会再标成掉线。座位释放后新玩家可加入占空座，两人到齐后按 2026-12-05 的重开提议流程开新局（终局后赢者先行；作废局无赢者时换先）。
- **断连仍走老路**：没发 `leave` 就断开（关页面、断网、切后台被系统杀掉），座位保留 60 秒，凭同名重连可回座；超 60 秒未回且对方在线才判对方胜。观战者离开只移除观战身份，不广播 `player_left`，不作废对局。匹配队列里发 `{ t: 'leave' }` 仍是出队（原有行为不变）。

## Worker 入口（src/worker.ts）
- `GET /` 与静态资源：`env.ASSETS.fetch(request)`；SPA 单页（`not_found_handling = "single-page-application"`）。
- `POST /api/rooms`、`POST /api/rooms/join`、`GET /api/rooms?game=`、`GET /api/health`。
- `POST /api/ai/chat`：AI 聊天代理（见下节）。
- `GET /ws`、`GET /ws/match`：101 升级后转给对应 DO；非 WS 请求返回 426。
- `wrangler.toml` 关键内容（以实际生成为准）：
  - name = "online-board-games"，main = "src/worker.ts"，compatibility_date = "2025-01-01"
  - durable_objects.bindings：ROOM class Room、LOBBY class Lobby；DO 类声明用新式 `[exports.Room]` / `[exports.Lobby]`（type = "durable-object"，storage = "sqlite"）。注意：wrangler 4.169 已移除旧式 `[[durable_objects.migrations]]`（tag v1 / new_sqlite_classes），写了会被当作意外字段忽略、DO 类不被创建。
  - [assets] directory = "./public"，binding = "ASSETS"，not_found_handling = "single-page-application"

## AI 聊天代理（2026-12-05，`src/ai-proxy.ts`，前端只调自家接口）
- 入口：`POST /api/ai/chat`，请求体 `{ messages: [{ role: 'user'|'assistant', content }] }`，返回 `{ reply }`。只留最后 30 条、每条截断 4000 字符；非法体 400；非 POST 405。
- 上游：OpenAI 兼容接口，模型固定 `deepseek/deepseek-chat-v3`，`temperature 0.9`、`max_tokens 800`，服务端注入 system prompt（“棋”天大圣：风趣幽默的棋坛老友，精通象棋/围棋/五子棋，中文，回答简短生动，不胡编规则，不确定的直说不确定）。上游超时 60 秒；上游非 200 / 网络错 / 超时 / 空回复 → 502 `{ error: 'ai_upstream_error' }`。
- **安全红线**：API key 与上游地址只从 Worker 环境变量读（`AI_API_KEY`、`AI_ENDPOINT`），绝不写进文件、仓库、记忆或日志；`ai-proxy.ts` 里不写死任何真实接口地址做 fallback。缺 env → 503 `{ error: 'ai_not_configured' }`，前端据此显示友好的“未配置”提示。
- **用户需在 Cloudflare Dashboard 做的事**（部署后 AI 聊天才能用）：Workers & Pages → online-board-games → Settings → Variables and Secrets：① 新建 **Secret** 名 `AI_API_KEY`，值粘贴用户手里的 key（必须是 Secret 类型，不要建成普通变量）；② 新建**变量**名 `AI_ENDPOINT`，值 `https://silent-butterfly-6c33.qhc-4a5.workers.dev/`（末尾斜杠可有可无，代码会去掉再拼 `/v1/chat/completions`；不要填完整路径）。保存后对新请求即生效；若仍报未配置，重新部署一次。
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
- 开局 PK 动效 + 终局音效（2026-12-05，2026-12-05 晚改为三组随机）：开局后（人机直接播，真人等双方都进入棋盘）播 VS/PK splash（双方名字 + 棋种，≤1.5 秒，可跳过，每局一次）；对局结束播音效。音效三组、每组每次随机挑一个：开局 `pk`（among-us-role-reveal / spiderman-meme-song / bing-bing-bing）、胜利 `win`（yaaay / anime-wow / elevator-music / ohhhhhhh）、失败 `lose`（faaah / spongebob-fail / baby-laughing / vine-boom / galaxy-meme / bruh）。实现：`public/sound.js` 按需动态 import 对应分组的 base64 内嵌模块（`public/sounds/clips-pk.js` / `clips-win.js` / `clips-lose.js`，首次交互时后台预热，3s 超时），data URI 失败时试 `./sounds/<key>.mp3` 文件，再失败回退 WebAudio 合成（`play('pk'/'fanfare'/'lose')`）。`app.js` 终局：赢调 `playClip('win')`、输调 `playClip('lose')`。**来源说明**：用户给的 13 条 soundinstants 链接取不到直链——其音频文件名带每文件不同的哈希、无法从 slug 猜出；curl 遭 Cloudflare 挑战（403，后来连接直接被拒），云端/设备两边浏览器都读不到页面源码（view-source: 被拒、开发者工具打不开、嵌入代码只有 iframe 无 mp3）。改用 myinstants 同款公开直链下载（`myinstants.com/media/sounds/<名>.mp3`，curl 可直接下，ffprobe 验证 13/13 有效）。其中 Among Us 揭晓音与上一版 `pk-reveal.mp3` 是同一文件（99894 字节、4.57s）。唯一存疑的一首：`ohhhhhhh` 在 myinstants 上按标题同名文件是 `rap.mp3`（6.48s），未试听，备选为 regular-show-ohh（`oh_5.mp3`，6.09s）；如用户听着不对，换备选。旧的 `clips-data.js`（两段旧音效）已废弃为占位注释，旧 mp3 已删。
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

## 2026-11-28 点测复修（线上实测发现的问题）
- **对手离开必须优先于结算框**：服务端先发 `player_left`、紧接着发 `gameover`（winner null，作废）。客户端收到作废的 gameover 时不得弹结算框——player_left 已弹过等待框（[等待] [离开房间]）的，只标状态为结束；没收到 player_left 的（例如重连后），用原因里的名字补一个等待框。`showGameOver` 里 winner 为 null 且原因含“离开/作废”时，标题与正文写“对局作废”，不得写“双方握手言和”（对方是走了，不是握手）。
- **作废/终局后重开要给提示**（2026-12-05：旧 `rematchPending` 投票字段已废弃，改走新协议 `state.room.rematch { by, kind }`；横幅要求不变）：重进房间的一方（没看到之前的 system 广播）据此在横幅看到“对方想再来一局，点「再来一局」同意”；本方已提议的看到“已发送重开请求，等对方确认”；终局且双方都在房里的默认横幅是“对局已结束，点「再来一局」重开一局”——对局结束后横幅不得直接藏起来，否则终局棋盘看着像卡住了。
- **“（你）”按本标签页入房名判定**：昵称存在 localStorage，多标签页共用——一个标签页改名会让另一个标签页把对手标成“（你）”。`session.myName` 在 connectRoom / startMatch / startAiGame 入房时固定，此后判“你”（玩家面板、聊天 mine 样式、聊天提示音）一律用它，不用 `getNickname()`。离开房间时清掉，下次入房重新取。
- **提示点走子后要清掉**：`syncBoard` 默认传 `hints: []`，只在调用方显式传 hints 时覆盖——boards.js 的 setState 是 Object.assign 合并，不传 hints 会保留上一次的提示点。
- **象棋最后一手标记画在棋子外圈**：金色圈画在 0.2 格会落在浅色棋子面上，对比太弱看着像没有标记；改成 0.52 格（棋子半径约 0.46 格），圈落在棋子外、木纹上才清楚。五子棋/围棋的石子深色，红圈画在石子内也清楚，保持 0.2 格。
- **回首页立即刷新服务器区**：`showView('home')` 时调一次 `refreshLobby(false)`，不只靠 15 秒定时刷新，否则刚建好的房 / 刚离开的房在列表里会滞留一会儿才变。

## 已知坑（不要重蹈）
- `.board-overlay { display: flex }` 会覆盖浏览器对 `hidden` 属性的 `display: none`，遮罩会一直盖在棋盘上挡住全部点按——凡是用 `hidden` 控制的元素，若 CSS 里写了 `display`，必须另补一条 `[hidden] { display: none; }`（`#modal-root[hidden]` 与 `.board-overlay[hidden]` 已有此规则）。
- 前端模块 reachable from productionModule 必须永不使用 `import.meta`（见 cf-vps-monitor 的教训，同理）。
- wrangler `[assets]` 只托管 `public/`，浏览器端共享模块走 `public/shared/`（`scripts/sync-shared.mjs` 同步，生成物不提交）。
- 并行改文件时 `wrangler dev` 的文件监听会 reload 并杀掉全部 WS 连接、取消待触发的闹钟——本地联调冒烟时用冻结快照测，不要边改边测。
- `public/shared/` 是 `scripts/sync-shared.mjs` 从 `shared/` 同步的生成物，不提交——但它会过期：2026-12-05 内容线验证时发现它还是旧版（旧 3 档象棋 AI、未修的 15 路五子棋），改完 `shared/*.js` 后务必跑一次 `node scripts/sync-shared.mjs` 再验证。

## 免费版注意事项（2026-11-28 核查，Cloudflare 官方定价页）
- 用户账号是 Workers Free（此前 flare-stack-blog 已撞上 5 个 cron 触发器上限 10072）。本项目没有 cron 触发器，不受该上限影响。
- 免费版可用 Durable Objects，但仅限 SQLite 后端——本合同用的新式 `[exports.*]` 声明（storage = "sqlite"）正好符合，不可改用 KV 后端（KV 后端仅付费版）。
- 免费额度：DO 请求 100,000/天，时长 13,000 GB-s/天。Room DO 的 WebSocket 必须用 Hibernation API（`state.acceptWebSocket()`），否则连接保持期间对象常驻内存、持续计费，很快烧完免费时长；用 Hibernation API 后空闲对象可被回收、连接由边缘保持，来消息时再唤醒。房间内存态（如座位、连接）不要只放内存——重连恢复所需的状态要能从 DO 存储或 `serializeAttachment` 恢复。
- 部署认证注意：用户 2026-11-28 当天报过 Cloudflare API Token 已满 50 个上限，部署如需新建 Token 会失败，先复用已有 Token 或删掉不用的再建。
