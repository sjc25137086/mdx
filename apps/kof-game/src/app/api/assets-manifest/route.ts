import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function GET() {
  // 双方从同一份本站清单读取人物与摘要，不再依赖会随上游 main 分支变化的 CDN 名单。
  const body = await readFile(path.join(process.cwd(), 'public/roster/manifest.json'));
  return new Response(body, {headers: {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-cache'}});
}
