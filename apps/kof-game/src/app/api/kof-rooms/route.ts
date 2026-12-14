export async function GET() {
  try {
    // 本地 Next 预览与线上 Nginx 使用同一房间源；固定本机服务，不接受客端指定代理地址。
    const response = await fetch('http://127.0.0.1:8082/rooms', {
      cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('relay unavailable');
    return new Response(await response.text(), {
      headers: {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'},
    });
  } catch {
    return Response.json({error:'房间列表暂时不可用，请稍后刷新'}, {status:503});
  }
}
