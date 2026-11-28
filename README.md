# 在线棋牌室

象棋 / 围棋 / 五子棋在线真人对弈。前端是 `public/` 下的无框架原生 JS + Canvas 页面（不走构建），棋类规则是 `shared/` 下的纯 ES Module，Worker 与浏览器共用同一份规则代码；后端是 Cloudflare Workers + Durable Objects（Room、Lobby）。

> 仓库：`qhc0849-afk/online-board-games`。开发契约见 `CONTRACT.md`（前后端协议、棋类逻辑 API、质量门）。

## 架构

```
浏览器 ──HTTPS──▶ Worker（src/worker.ts，入口 + 路由）
                   ├─ /api/health、POST /api/rooms、POST /api/rooms/join
                   ├─ /ws ─────────▶ Room Durable Object（src/room.ts，一个房间一个实例）
                   ├─ /ws/match ───▶ Lobby Durable Object（src/lobby.ts，全局单例）
                   └─ 其余请求 ────▶ 静态资源（[assets] ./public，前端页面）
```

- **Worker（`src/worker.ts`）**：只做路由。建房、按码查房不直接操作 Room，而是转发给 Lobby 单例——房间码到房间 ID 的映射存在 Lobby 里，这样查码不用猜 Room 实例。WebSocket 升级后把连接交给对应的 Durable Object。
- **Room DO（`src/room.ts`）**：一个房间一个实例，保存房间快照（棋种、棋盘 state、历史、聊天近 50 条、两座 + 观战者），每次变更后写 `ctx.storage`，DO 被回收后仍能恢复。服务端权威校验着法：只接受轮到该颜色、且 `legalMoves` 包含的着法，否则回 `{ t: 'error' }`。着法 / 聊天 / 胜负广播给房间内全部连接。断线 60 秒内凭同一名字可重连回座；认输或掉线超 60 秒（`storage.setAlarm` 闹钟）判另一方胜。双方都发 `rematch` / `ready` 即新开一局、换先。
- **Lobby DO（`src/lobby.ts`）**：全局单例。匹配队列按棋种 + 棋盘大小分组，先到先配对；配对成功创建 Room（把双方名字带过去），给双方发 `{ t: 'matched', roomId, code }`；排队中发 `{ t: 'waiting', position }`；断开即出队。同时保存 6 位房间码 → 房间 ID 的映射，供 `POST /api/rooms/join` 查询。
- **协议（`src/protocol.ts`）**：WebSocket 消息的 TypeScript 类型定义（仅类型），与 `CONTRACT.md` 一致。客户端消息：`join` / `move` / `chat` / `resign` / `rematch` / `ready` / `leave`；服务端消息：`state` / `joined` / `move` / `chat` / `system` / `gameover` / `players` / `error`。
- **类型声明**：`src/shared.d.ts` 是 `shared/*.js` 的 ambient 类型声明——实测在真实 `.js` 文件存在时不生效（模块解析命中真实文件后只认同名 `.d.ts`，报 TS7016），所以 `src/room.ts` 里 shared import 前的 `@ts-ignore` 是长期保留的做法，不是临时措施；`src/workers.d.ts` 是 Workers 运行时的最小 ambient 声明（本项目不引入 `@cloudflare/workers-types`，devDependencies 只保留 wrangler 与 typescript）。

## 本地开发

```bash
npm install
npm run dev        # wrangler dev，本地跑 Worker + Durable Objects + 静态资源
```

打开 http://localhost:8787 即可。本地模式下 Durable Objects 的数据存在 `.wrangler/state/`（已忽略，不提交）。

```bash
npm run typecheck  # tsc --noEmit，严格模式
npm test           # node --test "test/*.test.js"（规则模块测试，见 test/）
```

> 注意：浏览器端 import 的是 `./shared/*.js`，即 `public/shared/` 下的副本——wrangler `[assets]` 只托管 `public/`，`shared/` 不在静态资源根目录下。`scripts/sync-shared.mjs` 在 `npm run build` / `predev` / `predeploy` 时自动把 `shared/*.js` 同步到 `public/shared/`（生成物，不提交）。直接用 `python3 -m http.server` 在 `public/` 里预览前，先跑一次 `npm run build`。

## 部署

### 方式一：Cloudflare Dashboard 连接 GitHub（推荐）

1. Cloudflare Dashboard → Workers & Pages → Create → Connect to Git。选仓库 `qhc0849-afk/online-board-games`，分支 `main`。
2. 构建设置：**构建命令填 `npm run build`**（把 `shared/*.js` 同步到 `public/shared/`，否则浏览器端 404），部署命令填 `npx wrangler deploy`（或留空走默认）。
3. 首次部署后确认：访问 `https://<你的 workers.dev 域名>/api/health` 应返回 `{"ok":true}`。

Dashboard 方式每次 push 到 `main` 都会自动重新部署。

### 方式二：命令行

```bash
npx wrangler login      # 首次在本机登录 Cloudflare 账号
npm run deploy          # 即 wrangler deploy
```

验证部署：

```bash
curl https://<你的 workers.dev 域名>/api/health
npx wrangler deploy --dry-run   # 只做本地打包校验，不真正部署
```

## Durable Objects 说明

- **为什么用 Durable Objects**：房间状态（棋盘、轮次、聊天）和匹配队列必须有一份强一致、可持久化的服务端状态，且 WebSocket 连接要长期挂在一个有状态的实例上。普通 Worker 是无状态的，Room / Lobby 两个 DO 类正好承担这个角色。
- **SQLite 存储**：Room 与 Lobby 都声明为 `storage = "sqlite"`（见 `wrangler.toml` 的 `[exports.*]`），状态存在 DO 自带的 SQLite 里；每次变更后写快照，DO 休眠 / 被回收后由快照恢复。掉线判负用 `storage.setAlarm`，闹钟在 DO 休眠期间也会触发。
- **两个实例定位方式**：Room 用 `ROOM.idFromName(roomId)`（roomId 是 `crypto.randomUUID()`）；Lobby 全局只有一个，用 `LOBBY.idFromName('global')`。
- **房间码**：6 位数字，由 Lobby 生成（带去重重试）；码 → 房间 ID 的映射存在 Lobby 的存储里，重启不丢。

> 注意（wrangler 4.169）：旧式 `[[durable_objects.migrations]]`（`tag = "v1"` / `new_sqlite_classes`）在 wrangler 4.169 的配置 schema 里已被移除——写了会被当作“意外字段”忽略，DO 类不会被创建。新式写法是在顶层用 `[exports.Room]` / `[exports.Lobby]` 声明 `type = "durable-object"`、`storage = "sqlite"`，与 migrations 互斥。本项目 `wrangler.toml` 用的是新式写法。

## 免费版注意事项

- **Workers 免费版**：每天 10 万次请求，足够个人小站。Durable Objects 免费版每月 100 万次请求、约 5 GB·月存储（SQLite 存储按量计），房间数不多时基本够用；超出后按量计费，详见 Cloudflare 定价页。
- **无其余付费依赖**：不接数据库、不接队列、不接第三方服务；静态资源走 Workers Static Assets（免费版 100 MB 资产上限内）。
- **连接数**：每个房间一个 DO 实例，一个 DO 实例可同时挂数百个 WebSocket（两座 + 观战者）；匹配队列在单个 Lobby 实例里，单实例是瓶颈但个人量级够用。
- **闲置回收**：DO 实例闲置后会被回收，下次请求由存储快照恢复——对局中途刷新页面、掉线重连都是按这个路径恢复的。
- **自定义域名**（可选）：Workers & Pages → 你的 Worker → Settings → Domains → Add a custom domain，绑定自己的域名（如 `board.example.com`），无需改代码。
