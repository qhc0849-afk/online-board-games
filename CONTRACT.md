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
  lobby.ts             # Lobby Durable Object（匹配队列）
  protocol.ts          # WS 消息 TypeScript 类型（仅类型）
  shared.d.ts          # shared/*.js 的 ambient 类型声明（实测不生效，import 前用 @ts-ignore，见 README）
  workers.d.ts         # Workers 运行时最小 ambient 声明（未引入 @cloudflare/workers-types）
shared/
  gomoku.js            # 五子棋规则 + AI
  xiangqi.js           # 象棋规则 + AI
  go.js                # 围棋规则 + AI（9/13/19 路）
public/
  index.html
  app.js               # SPA 入口：视图切换、房间/匹配/聊天接线
  style.css
  boards.js            # 三棋 Canvas 渲染 + 动画 + 触摸/鼠标交互
  sound.js             # WebAudio 合成音效
  tutorial.js          # 新手教程数据与互动教学
test/
  gomoku.test.js xiangqi.test.js go.test.js   # node:test，可直接 node --test 运行
```

## 棋类逻辑 API（shared/*.js，三棋统一形状）
每个模块必须导出以下函数（纯函数，不可变：applyMove 返回新 state，不修改入参）：

```js
createGame(options) -> state
// gomoku: options {} ； xiangqi: options {} ； go: options { size: 9|13|19, komi?: 7.5 }
legalMoves(state) -> Move[]
applyMove(state, move) -> { state, events }
// events: { captured?: [...], winner?: null|'black'|'red'|'white'|'draw', reason?: string, ... }（各棋自定字段，但必须有 winner）
status(state) -> { phase: 'playing'|'finished', winner: null|'black'|'red'|'white'|'draw', reason: string }
aiMove(state, level /* 1|2|3 */) -> Move | null   // 必须有时间上限：level1 <=200ms, level2 <=800ms, level3 <=2000ms（用 Date.now() 截断）
moveToString(move) -> string
parseMove(str) -> Move | null
```

- Move 表示：
  - 五子棋：`{ x, y }`（0..14），执黑先行，黑胜/白胜/和棋（棋盘下满）。
  - 象棋：`{ from: [x, y], to: [x, y] }`，x 0..8（左到右），y 0..9（红方底线 y=9 在下，黑方 y=0 在上）。state.board 为长度 90 的数组，元素为 `null` 或 `{ t: 'R'|'N'|'B'|'A'|'K'|'C'|'P', c: 'red'|'black' }`（R车 N马 B相/象 A士 K将/帅 C炮 P兵/卒）。必须实现：马腿、象眼、士/将九宫、兵/卒过河、炮隔子、将帅照面禁着、将军/绝杀判定、长打按“禁止长捉”简化为允许（注明）。红先。
  - 围棋：`{ x, y }` 或 `{ pass: true }`。state：`{ size, board: Uint8Array 或 number[]（0空 1黑 2白）, turn: 'black'|'white', captures: {black, white}, ko: null | [x, y], consecutivePasses: number, moveCount }`。必须实现：提子、禁着点（自杀禁入，简单劫争 ko 禁着）、双 pass 终局。`score(state)` 用中国规则数子（黑贴 3 又 3/4 子，即 komi 7.5 目等价；简单实现：数子法，黑子数 > (size*size/2 + 3.75) 则黑胜，输出 { blackScore, whiteScore, winner, diff }）。
- AI 要求：五子棋用威胁评分（活四/冲四/活三等启发式）；象棋用 alpha-beta + 子力/位置评估（depth 按 level 取 2/2/3，必须带时间截断）；围棋用启发式贪心（吃子、打吃、避免自杀、占角占边、随机扰动，禁止纯随机）。人机对战在浏览器本地跑 AI。

## WS 消息协议（JSON，客户端 <-> Worker/DO）
- 建房：`POST /api/rooms { game: 'gomoku'|'xiangqi'|'go', size? }` → `{ roomId, code }`（code 为 6 位房间码）。
- 进房 WS：`GET /ws?room=<roomId>&name=<昵称>`（Worker 转给 Room DO）。
- 匹配 WS：`GET /ws/match?game=<game>&size?=&name=<昵称>`（Worker 转给 Lobby DO，单例 `LOBBY.idFromName('global')`）。
- 客户端 → 服务端：
  - `{ t: 'join', name }`、`{ t: 'move', move }`、`{ t: 'chat', text }`（text 限 200 字符）
  - `{ t: 'resign' }`、`{ t: 'rematch' }`、`{ t: 'ready' }`（同意重开）、`{ t: 'leave' }`
- 服务端 → 客户端：
  - `{ t: 'state', room: { id, code, game, size?, players: [{ name, color, connected }], state, history: Move[], chat: ChatMsg[], status } }`（加入 / 重连时全量）
  - `{ t: 'joined', color: 'black'|'red'|'white'|null, spectating: boolean }`（null = 观战）
  - `{ t: 'move', move, by, state, events }`、`{ t: 'chat', name, text, ts }`
  - `{ t: 'system', text }`、`{ t: 'gameover', winner, reason }`
  - `{ t: 'players', players }`、`{ t: 'error', msg }`
- 匹配流程（Lobby DO）：同一 game(+size) 的队列，先到先配对；配对成功给双方发 `{ t: 'matched', roomId, code }`，双方再各自连房间 WS；队列中发 `{ t: 'waiting', position }`；断开即出队。匹配成功后 Lobby 用 `ROOM.get(ROOM.idFromName(roomId))` 建房（把双方名字带过去）。
- Room DO 规则：权威校验——只接受轮到该颜色、且 legalMoves 包含的着法，否则回 `{ t:'error' }`；着法、聊天、胜负全量广播给房间内所有连接；断线 60 秒内可凭同一 name 重连回座（名字 + 颜色即身份，不做密码）；一方认输 / 掉线超 60 秒未回判另一方胜；双方都发 rematch 即新开一局（换先）。
- 房间码：6 位数字（不含易混淆字母），Room DO 实例名即 roomId（`crypto.randomUUID()`），code 做内存映射保存在 Lobby DO（code -> roomId），加入房间也可 `POST /api/rooms/join { code }` → `{ roomId }`。

## Worker 入口（src/worker.ts）
- `GET /` 与静态资源：`env.ASSETS.fetch(request)`；SPA 单页（`not_found_handling = "single-page-application"`）。
- `POST /api/rooms`、`POST /api/rooms/join`、`GET /api/health`。
- `GET /ws`、`GET /ws/match`：101 升级后转给对应 DO；非 WS 请求返回 426。
- `wrangler.toml` 关键内容（以实际生成为准）：
  - name = "online-board-games"，main = "src/worker.ts"，compatibility_date = "2025-01-01"
  - durable_objects.bindings：ROOM class Room、LOBBY class Lobby；DO 类声明用新式 `[exports.Room]` / `[exports.Lobby]`（type = "durable-object"，storage = "sqlite"）。注意：wrangler 4.169 已移除旧式 `[[durable_objects.migrations]]`（tag v1 / new_sqlite_classes），写了会被当作意外字段忽略、DO 类不被创建。
  - [assets] directory = "./public"，binding = "ASSETS"，not_found_handling = "single-page-application"

## 前端要求（public/）
- 视图：首页（选棋：象棋/围棋/五子棋；每棋：快速匹配 / 创建房间 / 加入房间码 / 人机对战 / 新手教程）→ 房间视图（棋盘 + 右侧栏：双方信息、着法记录、聊天栏）→ 观战。
- 棋盘：Canvas 绘制，DPR 适配；动画：落子淡入+缩放、象棋走子滑动、提子淡出、最后一手标记、可落点提示、轮到你时棋盘边缘微光；支持鼠标与触摸。
- 声音：WebAudio 合成（落子、吃子/提子、将军、胜利/失败、聊天提示、轮到你），静音开关，首次交互后启用。
- 聊天：房间内实时，显示名字+时间，系统消息置灰，200 字限制，Enter 发送，自动滚到底。
- 人机：难度三档（简单/中等/困难），选边，悔棋（仅人机），AI 思考时显示“思考中…”。
- 教程：每棋 3~4 个互动小节（规则讲解 + 在棋盘上点一点试一试），完成后打勾。
- 响应式：手机竖屏棋盘满宽、侧栏折叠到底部页签（棋盘/聊天/记录）；桌面左右布局。深色木纹棋盘风格，中文界面。
- 昵称：首次进入时输入，localStorage 记住；无昵称则随机“棋友XXXX”。

## 质量门
- `node --test "test/*.test.js"` 全过（规则用例：五子棋五连/禁手不判断、象棋马腿炮隔子将帅照面、围棋提子/劫争/数子）。注意：Node 24.22.1 下 `node --test test/` 会把裸目录当模块路径报错，用 glob 形式。
- `npx tsc --noEmit`（后端 TS）通过；`npx wrangler deploy --dry-run` 通过（不实际部署）。
- 所有文件 UTF-8，中文注释。不要提交 node_modules，不要写死任何密钥、域名。

## 免费版注意事项（2026-11-28 核查，Cloudflare 官方定价页）
- 用户账号是 Workers Free（此前 flare-stack-blog 已撞上 5 个 cron 触发器上限 10072）。本项目没有 cron 触发器，不受该上限影响。
- 免费版可用 Durable Objects，但仅限 SQLite 后端——本合同用的新式 `[exports.*]` 声明（storage = "sqlite"）正好符合，不可改用 KV 后端（KV 后端仅付费版）。
- 免费额度：DO 请求 100,000/天，时长 13,000 GB-s/天。Room DO 的 WebSocket 必须用 Hibernation API（`state.acceptWebSocket()`），否则连接保持期间对象常驻内存、持续计费，很快烧完免费时长；用 Hibernation API 后空闲对象可被回收、连接由边缘保持，来消息时再唤醒。房间内存态（如座位、连接）不要只放内存——重连恢复所需的状态要能从 DO 存储或 `serializeAttachment` 恢复。
- 部署认证注意：用户 2026-11-28 当天报过 Cloudflare API Token 已满 50 个上限，部署如需新建 Token 会失败，先复用已有 Token 或删掉不用的再建。
