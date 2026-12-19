// 把 shared/*.js 同步到 public/shared/，供浏览器直接 import。
// 原因：wrangler [assets] 只托管 public/，shared/ 不在静态资源根目录下，
// 浏览器访问 /shared/*.js 会 404；Worker 端则通过 wrangler 打包直接引用 shared/。
// 本脚本在 npm run build / predev / predeploy 时自动执行；public/shared/ 是生成物，不提交。
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'shared');
await mkdir(out, { recursive: true });
for (const f of ['gomoku.js', 'xiangqi.js', 'go.js', 'tictactoe.js', 'chess.js', 'checkers.js', 'ludo.js', 'world.js']) {
  await copyFile(join(root, 'shared', f), join(out, f));
  console.log(`synced shared/${f} -> public/shared/${f}`);
}
