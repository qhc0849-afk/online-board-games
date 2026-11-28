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
  tutorial.js          # 新手教程数据与互动教学（含局面谜题）
test/
  gomoku.test.js xiangqi.test.js go.test.js   # node:test，可直接 node --test 运行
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
- 实现要点：五子棋 1 层威胁启发式 + L4/L5 局面分加成（**不要用纯极小极大**——实测有噪声的叶评估经 min/max 会放大误差、反而比 1 层贪心弱）；象棋 alpha-beta + 迭代加深（L1 深度 1 + 25% 随手、L2 深度 2、L3 深度 3、L4/L5 深度 4 + 增强评估，L5 加吃子静默搜索最多 3 层；节点每 255 个检查 deadline）；围棋 1 层贪心 + 扰动（L4 2 层、L5 3 层，候选集收窄）。
- 旧 level 1/2/3 的行为不做大改（1 档仍最弱、3 档仍中等偏上）；新 4/5 档只加不改旧档。
- 人机对战在浏览器本地跑 AI。

## 房间系统（REST，2026-11-28）
- 建房：`POST /api/rooms { game, size?, name?, code?, password?, public? }` → `{ roomId, code, name, public }`。
  - `game`：`gomoku` | `xiangqi` | `go`（非法 400 `{ error: 'invalid game' }`）。
  - `name`：可自定义；空或不传默认“{棋种}房间”（五子棋房间 / 象棋房间 / 围棋房间），超 24 字符截断。`state` 消息的 `room` 里带 `name`。
  - `code`：6 位数字字符串，可自定义；不传由服务端随机生成；已被占用 400 `{ error: 'code_taken' }`。
  - `password`：可选；服务端只存 SHA-256 摘要（hex，Room DO 快照内），原始密码不落盘、不进日志、不回显；最长 64 字符，超长 400。
  - `public`：是否公开列入房间列表，默认 `true`；只有显式传 `false` 才是私密房。
- 加入：`POST /api/rooms/join { code?, roomId?, password? }`（code 与 roomId 二选一）→ `{ roomId }`；都不传 400；房间不存在 404 `{ error: 'room_not_found' }`；密码错 403 `{ error: 'wrong_password' }`。密码校验在 join 这一步做（Lobby 问 Room DO 内部接口核对摘要）；拿到 roomId 后连 WS 不再二次校验（roomId 是随机 UUID，本身即凭证）。
- 房间列表（服务器区数据源）：`GET /api/rooms?game=` → `{ rooms: [{ roomId, code, name, game, size, players, hasPassword }] }`。只列**公开**且**可加入**（`players < 2`，`players` 是已占座位数、数字）的房间，按建房时间倒序；`game` 可选过滤，非法棋种 400。匹配建房默认 `public=false`，不进列表。
- 房间注册表（Lobby DO）：`roomId -> { roomId, code, name, game, size, public, hasPassword, players, createdAt, updatedAt }` + `code -> roomId` 映射，持久化在 `ctx.storage`（键 `lobby`）。建房登记；座位数变化 Room DO 调 `POST /sync { roomId, players }` 同步；座位清零调 `POST /unregister { roomId }` 注销（列表项 + 码映射一起清，码可重用）。过期清理：Lobby 每 10 分钟闹钟，超 30 分钟无动静的登记项探针问 Room DO `GET /status`——没人在线注销、有人在只刷新 `updatedAt`；登记为空停闹钟，下次建房再起。探针以“有人在线”为准，不以 `updatedAt` 为准（一局下两小时不会被误删）。
- Room DO 内部接口（只供 Lobby 调，不对外）：`POST /init`（建房，含 name/public/password）、`POST /verify { password? }`（密码核对）、`GET /status`（`{ players, connected, game, size }`，供过期清理探针）。

## WS 消息协议（JSON，客户端 <-> Worker/DO）
- 建房：`POST /api/rooms`（见上）；进房 WS：`GET /ws?room=<roomId>&name=<昵称>`（Worker 转给 Room DO）。
- 匹配 WS：`GET /ws/match?game=<game>&size?=&name=<昵称>`（Worker 转给 Lobby DO，单例 `LOBBY.idFromName('global')`）。
- 客户端 → 服务端：
  - `{ t: 'join', name }`、`{ t: 'move', move }`、`{ t: 'chat', text }`（text 限 200 字符）
  - `{ t: 'resign' }`、`{ t: 'rematch' }`、`{ t: 'ready' }`（同意重开）、`{ t: 'leave' }`（主动离开，见下）
  - `{ t: 'ping' }` / `{ t: 'pong' }`（心跳，见下）
- 服务端 → 客户端：
  - `{ t: 'state', room: { id, code, name, game, size?, players: [{ name, color, connected }], state, history: Move[], chat: ChatMsg[], status } }`（加入 / 重连时全量）
  - `{ t: 'joined', color: 'black'|'red'|'white'|null, spectating: boolean }`（null = 观战）
  - `{ t: 'move', move, by, state, events }`、`{ t: 'chat', name, text, ts }`
  - `{ t: 'system', text }`、`{ t: 'gameover', winner, reason }`（作废时 `winner` 为 `null`）
  - `{ t: 'players', players }`、`{ t: 'error', msg }`
  - `{ t: 'ping' }`（服务端心跳，客户端必须回 `{ t: 'pong' }`）、`{ t: 'pong' }`（服务端回客户端的 ping）
  - `{ t: 'player_left', name }`（一方主动离开时发给另一方）
- 匹配流程（Lobby DO）：同一 game(+size) 的队列，先到先配对；配对成功给双方发 `{ t: 'matched', roomId, code }`，双方再各自连房间 WS；队列中发 `{ t: 'waiting', position }`；断开即出队。匹配成功后 Lobby 用 `ROOM.get(ROOM.idFromName(roomId))` 建房（把双方名字带过去）。
- Room DO 规则：权威校验——只接受轮到该颜色、且 legalMoves 包含的着法，否则回 `{ t:'error' }`；着法、聊天、胜负全量广播给房间内所有连接；断线 60 秒内可凭同一 name 重连回座（名字 + 颜色即身份，不做密码）；一方认输 / 掉线超 60 秒未回判另一方胜；双方都发 rematch 即新开一局（换先）。
- 房间码：6 位数字。Room DO 实例名即 roomId（`crypto.randomUUID()`），code 映射保存在 Lobby DO（code -> roomId）。

## 心跳与断连（2026-11-28 定位并修复）
- **根因**：旧后端与旧前端两侧都没有心跳。空闲连接会被中间的 NAT / 运营商 / 代理无声掐掉，任何一方要到下次发消息或收到 TCP 关闭时才发现，于是前端立刻翻成“连接断开，正在重连…”并重连——就是“总断连、指示灯频闪”。服务端本身没有主动断开、也没有空闲超时。
- **心跳协议**：Room DO 每 ~25 秒（`HEARTBEAT_MS = 25_000`）给房间内全部连接（含观战者）发 `{ t: 'ping' }`，客户端收到必须立即回 `{ t: 'pong' }`；客户端也可发 ping，服务端回 pong。任何消息（pong / 着法 / 聊天 / join）都算“还活着”。超 75 秒（`HEARTBEAT_TIMEOUT_MS`，约 3 次 ping 无回应）无消息，服务端主动关闭（code 1001，`heartbeat timeout`），随后走正常断线流程（60 秒内同名重连可回座；超 60 秒未回且对方在线才判负）——心跳超时只等于“发现连接死了”，不直接判负、不丢对局。
- 实现：Room DO 一个统一闹钟同时驱动心跳与掉线判负；闹钟只在“有在线连接”或“有待判负的掉线座位”时才排；DO 被唤醒后心跳记录（内存态）为空，闹钟里对无记录的连接先按“刚见到”宽限一轮，不误杀。匹配队列（Lobby DO）的连接不做服务端心跳（排队是短时等待，断开即出队、前端重排即可）。成本：每个有人的房间每 25 秒唤醒一次 DO，免费版可接受。
- **前端必须配合**：收到 `{ t: 'ping' }` 立即回 `{ t: 'pong' }`（已在 app.js 的房间 WS 消息处理里实现），否则长考/观战不动的连接会在 75 秒后被服务端关闭。

## 对手干净离开 vs 断连（2026-11-28）
- **主动离开**：客户端发 `{ t: 'leave' }`（前端在“离开房间 / 回首页”确认后发送）。服务端：立即释放座位（**不走 60 秒断线宽限**），清掉此人的重开投票；向其余连接广播 `{ t: 'player_left', name }`（前端弹“对手已离开房间”，给 [等待] / [离开房间] 两个选择——等待就是留在房间里等新玩家进来）；进行中的对局**作废，不判胜负**（`{ t: 'gameover', winner: null, reason: '{name} 离开了房间，对局作废' }`）；广播新的全量 `state` 与 `players`；座位清零时从 Lobby 列表注销。座位先删、后关连接（code 1000，原因 `leave`），随后的 close 回调里已找不到座位，不会再标成掉线。座位释放后新玩家可加入占空座，两人到齐按正常 rematch / ready 流程重开一局（换先规则不变）。
- **断连仍走老路**：没发 `leave` 就断开（关页面、断网、切后台被系统杀掉），座位保留 60 秒，凭同名重连可回座；超 60 秒未回且对方在线才判对方胜。观战者离开只移除观战身份，不广播 `player_left`，不作废对局。匹配队列里发 `{ t: 'leave' }` 仍是出队（原有行为不变）。

## Worker 入口（src/worker.ts）
- `GET /` 与静态资源：`env.ASSETS.fetch(request)`；SPA 单页（`not_found_handling = "single-page-application"`）。
- `POST /api/rooms`、`POST /api/rooms/join`、`GET /api/rooms?game=`、`GET /api/health`。
- `GET /ws`、`GET /ws/match`：101 升级后转给对应 DO；非 WS 请求返回 426。
- `wrangler.toml` 关键内容（以实际生成为准）：
  - name = "online-board-games"，main = "src/worker.ts"，compatibility_date = "2025-01-01"
  - durable_objects.bindings：ROOM class Room、LOBBY class Lobby；DO 类声明用新式 `[exports.Room]` / `[exports.Lobby]`（type = "durable-object"，storage = "sqlite"）。注意：wrangler 4.169 已移除旧式 `[[durable_objects.migrations]]`（tag v1 / new_sqlite_classes），写了会被当作意外字段忽略、DO 类不被创建。
  - [assets] directory = "./public"，binding = "ASSETS"，not_found_handling = "single-page-application"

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
- 教程：每棋 7 课（规则讲解 + 互动试一试，完成后打勾），其中含局面谜题（五子棋一步成五 / 斜线成五 / 堵住冲四；象棋炮打中卒一步将军 / 炮打边马吃子得子 / 蹩马腿；围棋吃子 / 打吃 / 做眼基础）。谜题解法须在 Node 下对 shared/* 逐手验证。
- 响应式：手机竖屏棋盘满宽、侧栏折叠到底部页签（棋盘/聊天/记录）；桌面左右布局。深色木纹棋盘风格，中文界面。
- 昵称：首次进入时输入，localStorage 记住；无昵称则随机“棋友XXXX”。

## 质量门
- `node --test "test/*.test.js"` 全过（规则用例：五子棋五连/禁手不判断、象棋马腿炮隔子将帅照面、围棋提子/劫争/数子；AI 5 档用例：各档合法着法与耗时上限、战术局面）。注意：Node 24.22.1 下 `node --test test/` 会把裸目录当模块路径报错，用 glob 形式。
- `npm run typecheck`（`tsc --noEmit --strict … src/*.ts`，见 package.json）通过；`npx wrangler deploy --dry-run` 通过（不实际部署）。
- 所有文件 UTF-8，中文注释。不要提交 node_modules，不要写死任何密钥、域名。

## 已知坑（不要重蹈）
- `.board-overlay { display: flex }` 会覆盖浏览器对 `hidden` 属性的 `display: none`，遮罩会一直盖在棋盘上挡住全部点按——凡是用 `hidden` 控制的元素，若 CSS 里写了 `display`，必须另补一条 `[hidden] { display: none; }`（`#modal-root[hidden]` 与 `.board-overlay[hidden]` 已有此规则）。
- 前端模块 reachable from productionModule 必须永不使用 `import.meta`（见 cf-vps-monitor 的教训，同理）。
- wrangler `[assets]` 只托管 `public/`，浏览器端共享模块走 `public/shared/`（`scripts/sync-shared.mjs` 同步，生成物不提交）。
- 并行改文件时 `wrangler dev` 的文件监听会 reload 并杀掉全部 WS 连接、取消待触发的闹钟——本地联调冒烟时用冻结快照测，不要边改边测。

## 免费版注意事项（2026-11-28 核查，Cloudflare 官方定价页）
- 用户账号是 Workers Free（此前 flare-stack-blog 已撞上 5 个 cron 触发器上限 10072）。本项目没有 cron 触发器，不受该上限影响。
- 免费版可用 Durable Objects，但仅限 SQLite 后端——本合同用的新式 `[exports.*]` 声明（storage = "sqlite"）正好符合，不可改用 KV 后端（KV 后端仅付费版）。
- 免费额度：DO 请求 100,000/天，时长 13,000 GB-s/天。Room DO 的 WebSocket 必须用 Hibernation API（`state.acceptWebSocket()`），否则连接保持期间对象常驻内存、持续计费，很快烧完免费时长；用 Hibernation API 后空闲对象可被回收、连接由边缘保持，来消息时再唤醒。房间内存态（如座位、连接）不要只放内存——重连恢复所需的状态要能从 DO 存储或 `serializeAttachment` 恢复。
- 部署认证注意：用户 2026-11-28 当天报过 Cloudflare API Token 已满 50 个上限，部署如需新建 Token 会失败，先复用已有 Token 或删掉不用的再建。
