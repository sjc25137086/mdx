'use strict';
const FARM_URL = 'https://api.duanwuqiufenmao.top/api/farm';

async function checkProxy(proxy, stopSignal) {
  const { ProxyAgent, fetch } = require('undici');
  const agent = new ProxyAgent({ uri: `http://${proxy.host}:${proxy.port}`,
    token: `Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')}` });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now();
      try {
        const response = await fetch(FARM_URL, {
          dispatcher: agent, signal: AbortSignal.any([stopSignal, AbortSignal.timeout(12000)]),
        });
        await response.body?.cancel();
        if (response.status !== 401) throw new Error(`农场接口返回 HTTP ${response.status}`);
        return Date.now() - started;
      } catch (error) {
        if (stopSignal.aborted || attempt === 1 || /农场接口返回 HTTP/.test(error.message)) throw error;
      }
    }
  } finally { agent.destroy(); }
}

function createProxyHealth(accounts, options = {}) {
  const probe = options.probe || checkProxy;
  let running = null;
  let controller = null;
  const isRefreshing = () => Boolean(running);

  function refresh() {
    if (running) return false;
    const proxies = accounts.proxyConnections();
    accounts.markProxiesChecking();
    controller = new AbortController();
    const signal = controller.signal;
    running = (async () => {
      let next = 0;
      const worker = async () => {
        while (!signal.aborted) {
          const proxy = proxies[next++];
          if (!proxy) break;
          try {
            const latency = await probe(proxy, signal);
            if (!signal.aborted) accounts.recordProxyHealth(proxy.id, '可用', latency, '农场接口可达');
          } catch (error) {
            if (!signal.aborted) {
              const message = /农场接口返回 HTTP/.test(error.message) ? error.message
                : error.name === 'TimeoutError' || error.name === 'AbortError' ? '连接超时'
                  : `连接失败（${error.cause?.code || error.code || '网络错误'}）`;
              accounts.recordProxyHealth(proxy.id, '不可用', null, message);
            }
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, proxies.length) }, worker));
    })().catch(error => console.error('代理状态检测失败：', error.message))
      .finally(() => { running = null; controller = null; });
    return true;
  }

  async function stop() {
    controller?.abort();
    await running;
  }

  return { refresh, isRefreshing, stop };
}

module.exports = { createProxyHealth };
