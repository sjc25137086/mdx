import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';

export async function GET(_request: NextRequest, context: {params: Promise<{path: string[]}>}) {
  const {path: segments} = await context.params;
  const root = path.resolve(process.cwd(), 'public/roster');
  const target = path.resolve(root, ...segments);
  // 只允许读取准备好的资源目录；路径穿越和空字节不能越过人物资源的公开边界。
  if (!target.startsWith(root + path.sep) || segments.some(p => p.includes('\0'))) {
    return new Response('Invalid asset path', {status:400});
  }
  try {
    const body = await readFile(target);
    const extension = path.extname(target).toLowerCase();
    const type = extension === '.png' ? 'image/png' : extension === '.jpg' ? 'image/jpeg' : 'application/octet-stream';
    // 长度使用本机读取到的实际字节数，避免代理压缩头导致 .def 文件被截断后永久缓存。
    return new Response(body, {headers: {'Content-Type':type, 'Content-Length':String(body.length),
      'Cache-Control':'public, max-age=3600'}});
  } catch { return new Response('Asset not found', {status:404}); }
}
