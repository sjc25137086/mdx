'use strict';
const crypto = require('node:crypto');

const API = 'https://api.duanwuqiufenmao.top/api';
const ORIGIN = 'https://www.duanwuqiufenmao.top';
// 同一账号的登录和农场请求使用一套稳定的浏览器请求头。
const BROWSER_HEADERS = Object.freeze({
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  'Referer': `${ORIGIN}/`,
  'Sec-Fetch-Site': 'same-site',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
  'Sec-CH-UA': '"Google Chrome";v="159", "Chromium";v="159", "Not_A Brand";v="99"',
  'Sec-CH-UA-Mobile': '?0',
  'Sec-CH-UA-Platform': '"Windows"',
});
const PREMIUM_CROPS = new Set(['quinoa', 'matsutake', 'black_truffle', 'ghost_orchid', 'cordyceps']);
const FALLBACK_SEED_COSTS = Object.freeze({ quinoa: 7, matsutake: 20, black_truffle: 31,
  ghost_orchid: 42, cordyceps: 96, golden_wheat: 10, blue_rose: 31,
  truffle: 39, ice_flower: 32, moon_grass: 37 });
const DOUBLE_COST = 15;
const pause = (min, max) => new Promise(resolve => setTimeout(resolve,
  min + Math.floor(Math.random() * (max - min + 1))));

function timeMinutes(value, fallback) {
  const match = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? value : fallback;
  return Number(match.slice(0, 2)) * 60 + Number(match.slice(3));
}

function isNightWindow(localTime, eveningStart = '23:00') {
  const now = timeMinutes(localTime, '00:00');
  const start = timeMinutes(eveningStart, '23:00');
  const end = 6 * 60;
  return start >= end ? now >= start || now < end : now >= start && now < end;
}

function selectCrop(settings = {}, isPremium, localTime) {
  const evening = isNightWindow(localTime, settings.eveningTime || '23:00');
  let cropId = evening ? settings.eveningCrop : settings.crop;
  cropId ||= evening ? (isPremium ? 'ghost_orchid' : 'blue_rose')
    : (isPremium ? 'quinoa' : 'golden_wheat');
  if (!isPremium && PREMIUM_CROPS.has(cropId)) cropId = evening ? 'blue_rose' : 'golden_wheat';
  return cropId;
}

function plantedTime(slot) {
  const timestamp = String(slot.plantedAt || '').replace(' ', 'T');
  return Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(timestamp) ? timestamp : `${timestamp}Z`);
}

// A night planting is eligible from the following Beijing morning, even if
// the configured crop changes while it grows. Daytime plots remain independent.
function nightHarvestAt(slot, settings, premium) {
  if (!slot.cropId) return 0;
  const planted = plantedTime(slot);
  if (!Number.isFinite(planted)) return Infinity;
  const day = 86400000;
  const local = (planted + 8 * 3600000) % day;
  const start = timeMinutes(settings.eveningTime, '23:00') * 60000;
  const morning = local < 6 * 3600000;
  const nightId = selectCrop(settings, premium, '00:00');
  const dayId = selectCrop(settings, premium, '06:00');
  const night = nightId === dayId ? morning || local >= start
    : slot.cropId === nightId || (slot.cropId !== dayId && (morning || local >= start));
  if (!night) return 0;
  return planted - local + (morning ? 0 : day) + 390 * 60000;
}

function actionAmount(body, keys) {
  for (const path of keys) {
    let value = body;
    for (const key of path) value = value?.[key];
    const amount = Number(value);
    if (value !== null && value !== undefined && Number.isSafeInteger(amount) && amount >= 0) return amount;
  }
  return NaN;
}
const harvestIncome = body => actionAmount(body, [
  ['data', 'totalHarvestExp'], ['data', 'harvestExpGained'], ['data', 'expGained'],
  ['data', 'gainedExp'], ['data', 'rewardExp'], ['data', 'rewards', 'exp'],
  ['data', 'reward', 'exp'], ['totalHarvestExp'], ['harvestExpGained'], ['expGained'],
]);
function seedCost(slot) {
  const exact = Number(slot.seedCostExp);
  if (slot.seedCostExp !== null && slot.seedCostExp !== undefined && Number.isSafeInteger(exact) && exact >= 0) {
    return { amount: exact, estimated: false };
  }
  return { amount: FALLBACK_SEED_COSTS[slot.cropId] || 0, estimated: true };
}
function harvestFigures(slots, count, responses, before, after, batch) {
  let estimated = false;
  const amounts = responses.map(harvestIncome);
  let income = amounts.length && amounts.every(Number.isFinite) ? amounts.reduce((sum, value) => sum + value, 0) : NaN;
  if (!Number.isFinite(income) && Number.isSafeInteger(before) && Number.isSafeInteger(after) && after >= before) {
    income = after - before;
  }
  if (!Number.isFinite(income)) {
    estimated = true;
    income = slots.slice(0, count).reduce((sum, slot) =>
      sum + Math.round((Number(slot.expReward) || 0) * (slot.doubleExp ? 2 : 1)), 0);
  }
  const costs = slots.map(seedCost);
  let seeds = costs.slice(0, count).reduce((sum, value) => sum + value.amount, 0);
  estimated ||= costs.slice(0, count).some(value => value.estimated);
  if (batch && count < slots.length) {
    seeds = Math.round(costs.reduce((sum, value) => sum + value.amount, 0) * count / slots.length);
    estimated = true;
  }
  return { harvestCount: count, harvestIncome: income, seedExpenses: seeds, estimated };
}

function createFarmRunner(accounts) {
  const sessions = new Map();
  const nextRuns = new Map();
  const statuses = new Map();
  const dispatchers = new Map();
  const connectionKeys = new Map();
  const queuedChecks = new Set();
  let timer;
  let running = false;

  function status(id, value, message) {
    const changed = statuses.get(id) !== value;
    statuses.set(id, value);
    accounts.recordFarmRun(id, value, message || (changed ? value : ''));
  }

  const connectionKey = account => JSON.stringify([
    account.revision, account.passwordSecret, account.proxyId || '', account.proxySecret || '',
  ]);

  function dispatcherFor(account) {
    if (!account.proxyId) return undefined;
    if (!account.proxy) throw new Error('所选代理节点不存在，请重新选择');
    const cached = dispatchers.get(account.id);
    if (cached?.secret === account.proxySecret) return cached.agent;
    if (cached) void cached.agent.close();
    const { ProxyAgent } = require('undici');
    const { host, port, username, password } = account.proxy;
    const agent = new ProxyAgent({ uri: `http://${host}:${port}`,
      token: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` });
    dispatchers.set(account.id, { secret: account.proxySecret, agent });
    return agent;
  }

  async function jsonRequest(path, options, account) {
    if (account && accounts.farmConnectionKey(account.id) !== connectionKey(account)) {
      throw new Error('农场连接配置已更新，重新开始');
    }
    const dispatcher = account && dispatcherFor(account);
    const requestFetch = dispatcher ? require('undici').fetch : fetch;
    const response = await requestFetch(API + path, { signal: AbortSignal.timeout(20000), ...options,
      headers: { ...BROWSER_HEADERS, ...options.headers },
      ...(dispatcher ? { dispatcher } : {}) });
    let data;
    try { data = await response.json(); } catch { throw new Error(`接口返回无效（${response.status}）`); }
    if (!response.ok || data.success === false) {
      const error = new Error(data.message || data.code || `接口错误（${response.status}）`);
      error.status = response.status;
      throw error;
    }
    return { response, data };
  }

  async function login(account) {
    const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
    const credentials = { username: account.loginName, password: account.password };
    const preflight = await jsonRequest('/auth/login/captcha', {
      method: 'POST', headers,
      body: JSON.stringify({ ...credentials, clientSignals: {} }),
    }, account);
    const challenge = preflight.data.data;
    if (!challenge?.captchaSession || challenge.captchaRequired !== false) throw new Error('登录需要完成网站安全验证');
    const cookie = preflight.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const signedIn = await jsonRequest('/auth/login', {
      method: 'POST', headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ ...credentials, _captcha: { action: 'login', session: challenge.captchaSession } }),
    }, account);
    const token = signedIn.data.data?.token;
    if (!token) throw new Error('登录响应缺少令牌');
    const pair = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const publicKey = await crypto.webcrypto.subtle.exportKey('jwk', pair.publicKey);
    await jsonRequest('/auth/register-signing-key', {
      method: 'POST', headers: { ...headers, Cookie: cookie, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ publicKey }),
    }, account);
    const session = { token, cookie, privateKey: pair.privateKey, passwordSecret: account.passwordSecret,
      proxyId: account.proxyId, proxySecret: account.proxySecret };
    sessions.set(account.id, session);
    return session;
  }

  async function request(account, method, path, body) {
    const session = sessions.get(account.id) || await login(account);
    const timestamp = Date.now();
    const nonce = crypto.randomBytes(16).toString('hex').slice(0, 16);
    const serialized = Object.keys(body || {}).sort().filter(key => body[key] !== null && body[key] !== undefined)
      .map(key => `${key}=${encodeURIComponent(typeof body[key] === 'object' ? JSON.stringify(body[key]) : String(body[key]))}`).join('&');
    const canonical = `${method}/api${path}${serialized}${timestamp}${nonce}`;
    const signature = Buffer.from(await crypto.webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, session.privateKey, Buffer.from(canonical),
    )).toString('base64url');
    try {
      const result = await jsonRequest(path, {
        method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: session.cookie,
          Authorization: `Bearer ${session.token}`, 'x-api-signature': signature,
          'x-api-timestamp': String(timestamp), 'x-api-nonce': nonce },
        body: body ? JSON.stringify(body) : undefined,
      }, account);
      return result.data;
    } catch (error) {
      if (error.status === 401) sessions.delete(account.id);
      throw error;
    }
  }

  function proof(farm, action) {
    const endedAt = Date.now();
    const startedAt = endedAt - 650;
    return { action, token: farm.actionToken?.token || '', clientActionId: crypto.randomUUID(),
      startedAt, endedAt, durationMs: endedAt - startedAt, visibility: 'visible', pointerType: 'mouse',
      trail: Array.from({ length: 8 }, (_, index) => ({ x: 400 + index * 8, y: 300 + index * 3,
        t: startedAt + index * 90 })) };
  }

  async function action(account, farm, path, name, extra = {}) {
    const result = await request(account, 'POST', path, { ...extra, _farmProof: proof(farm, name), clientRequestId: crypto.randomUUID() });
    const token = result.data?.actionToken || result.data?.farm?.actionToken;
    if (token?.token) farm.actionToken = token;
    return result;
  }

  function slotState(slot, now, inspecting = false) {
    if (!slot && inspecting) return { state: 'unknown' };
    if (!slot.cropId) return { state: 'empty' };
    const planted = plantedTime(slot);
    const matureAt = planted + Number(slot.growthMinutes) * 60000;
    if (inspecting && (!Number.isFinite(matureAt) || !(slot.growthMinutes > 0))) return { state: 'unknown' };
    if (!Number.isFinite(matureAt)) return { state: 'growing', matureAt: now + 60000 };
    return { state: matureAt > now ? 'growing' : now - matureAt > 86400000 ? 'withered' : 'mature', matureAt };
  }

  async function cycle(account) {
    let result = await request(account, 'GET', '/farm');
    let farm = result.data?.farm || result.data;
    if (!Array.isArray(farm?.slots)) throw new Error('农场地块数据不完整');
    const landLevel = Number(farm?.land?.level ?? farm?.landLevel);
    if (Number.isInteger(landLevel) && landLevel >= 1 && landLevel <= 9) accounts.updateFarmLandLevel(account.id, landLevel);
    const now = Date.now();
    const slots = farm.slots.slice(0, farm.unlockedSlots || farm.slots.length);
    const held = new Set(slots.filter(slot => nightHarvestAt(slot, account.settings, farm.isPremium) > now));
    const ripe = slots.filter(slot => slotState(slot, now).state === 'mature');
    const mature = ripe.filter(slot => !held.has(slot));
    const waiting = ripe.length - mature.length;
    // A batch operation could include a night plot that matures during this cycle.
    const batch = Boolean(farm.isPremium) && held.size === 0;
    const growing = slots.map(slot => slotState(slot, now)).filter(item => item.state === 'growing');
    if (mature.length) {
      if (account.settings.gesture) {
        status(account.id, `等待手势确认 · ${mature.length} 块成熟`);
        return 60000;
      }
      const wait = Math.min(300, Math.max(1, account.settings.harvestWait || 180)) * 1000;
      const due = nextRuns.get(account.id)?.harvest;
      if (!due) {
        nextRuns.set(account.id, { harvest: now + Math.floor(Math.random() * wait) });
        status(account.id, `成熟 ${mature.length} 块，等待收获`);
        return 1000;
      }
      if (due > now) return Math.min(30000, due - now);
      nextRuns.delete(account.id);
      if (account.settings.double && mature.some(slot => !slot.doubleExp)) {
        const toDouble = mature.filter(slot => !slot.doubleExp);
        let doubledCount = 0;
        if (batch) {
          const doubled = await action(account, farm, '/farm/actions/double-exp-all', 'double-exp-all');
          const cost = actionAmount(doubled, [['data', 'totalCost'], ['data', 'cost']]);
          const reportedCount = actionAmount(doubled, [['data', 'count']]);
          doubledCount = Number.isFinite(reportedCount) ? reportedCount : toDouble.length;
          accounts.recordFarmEconomy(account.id, { doubleExpenses: Number.isFinite(cost) ? cost
            : doubledCount * DOUBLE_COST,
            estimated: !Number.isFinite(cost) });
        } else for (const slot of toDouble) {
          await action(account, farm, `/farm/slots/${slot.slotIndex}/item`, 'use-item', { itemId: 'double_exp' });
          accounts.recordFarmEconomy(account.id, { doubleExpenses: DOUBLE_COST });
          doubledCount++;
          if (doubledCount < toDouble.length) await pause(500, 1100);
        }
        status(account.id, '双倍已使用', `已为 ${doubledCount} 块成熟地使用双倍`);
        nextRuns.set(account.id, { harvest: Date.now() });
        return Math.floor(Math.random() * Math.max(1, account.settings.doubleWait || 10) * 1000);
      }
      const before = Number(farm.todayHarvestExp);
      const harvested = [];
      const responses = [];
      let count = 0;
      let harvestError;
      try {
        if (batch) {
          const response = await action(account, farm, '/farm/actions/explore-harvest-all', 'explore-harvest-all');
          responses.push(response);
          const reported = actionAmount(response, [['data', 'harvestCount'], ['data', 'count']]);
          count = Number.isFinite(reported) ? Math.min(reported, mature.length) : mature.length;
        } else {
          let canExplore = farm.explorationStatus?.canExplore !== false
            && farm.exploration_status?.can_explore !== false;
          for (const slot of mature) {
            if (canExplore && !slot.alreadyExploredByVisitor) {
              try {
                await action(account, farm, `/farm/slots/${slot.slotIndex}/explore`, 'friend-explore');
                await pause(450, 1000);
              } catch (error) {
                if (!/今日勘探已达上限/.test(error.message)) throw error;
                canExplore = false;
                status(account.id, '勘探达上限', '今日勘探已达上限，继续收获');
              }
            }
            const response = await action(account, farm, `/farm/slots/${slot.slotIndex}/harvest`, 'harvest');
            harvested.push(slot);
            responses.push(response);
            count++;
            if (count < mature.length) await pause(750, 1400);
          }
        }
      } catch (error) { harvestError = error; }
      if (count) {
        let refreshed;
        try {
          result = await request(account, 'GET', '/farm');
          refreshed = result.data?.farm || result.data;
        } catch (error) { harvestError ||= error; }
        const figures = harvestFigures(batch ? mature : harvested, count, responses,
          before, Number(refreshed?.todayHarvestExp), batch);
        accounts.recordFarmEconomy(account.id, figures);
        status(account.id, '收获完成', `已收获 ${count} 块地，获得 ${figures.harvestIncome} 经验${figures.estimated ? '（部分估算）' : ''}`);
        if (refreshed) farm = refreshed;
      }
      if (harvestError) throw harvestError;
    }
    const empty = farm.slots.slice(0, farm.unlockedSlots || farm.slots.length).filter(slot => !slot.cropId);
    if (empty.length) {
      const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
      const night = isNightWindow(localTime, account.settings.eveningTime || '23:00');
      const cropId = selectCrop(account.settings, farm.isPremium, localTime);
      if (farm.isPremium) await action(account, farm, '/farm/actions/plant-all', 'plant-all', { cropId });
      else for (const [index, slot] of empty.entries()) {
        await action(account, farm, `/farm/slots/${slot.slotIndex}/plant`, 'plant', { cropId });
        if (index < empty.length - 1) await pause(500, 1100);
      }
      status(account.id, '补种完成', `已为 ${empty.length} 块空地补种：${cropId}（${night ? '夜间' : '日间'}，夜间持续至 06:00）`);
      return 30000;
    }
    const next = Math.min(...growing.map(item => item.matureAt - now).filter(Number.isFinite), 60000);
    if (waiting) {
      status(account.id, `夜间作物已成熟 · ${waiting} 块等待 06:30 收获`);
      return Math.min(30000, Math.max(1000, Math.min(...ripe.filter(s => held.has(s))
        .map(s => nightHarvestAt(s, account.settings, farm.isPremium))) - now));
    }
    status(account.id, `运行中 · ${farm.slots.length} 格地块`);
    return Math.max(5000, Math.min(60000, next));
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const accountsToRun = accounts.runnableFarms();
      const active = new Set(accountsToRun.map(item => item.id));
      for (const id of queuedChecks) if (!active.has(id)) queuedChecks.delete(id);
      for (const id of connectionKeys.keys()) if (!active.has(id)) {
        connectionKeys.delete(id); sessions.delete(id); nextRuns.delete(id);
      }
      for (const [id, entry] of dispatchers) if (!active.has(id)) { void entry.agent.close(); dispatchers.delete(id); }
      for (const account of accountsToRun) {
        const key = connectionKey(account);
        const previousKey = connectionKeys.get(account.id);
        if (previousKey !== key) {
          connectionKeys.set(account.id, key);
          sessions.delete(account.id); nextRuns.delete(account.id);
          const old = dispatchers.get(account.id);
          if (old) { void old.agent.close(); dispatchers.delete(account.id); }
          if (previousKey !== undefined) status(account.id, '重新连接', '农场配置已更新，正在重新登录');
        }
        const schedule = nextRuns.get(account.id);
        const forced = queuedChecks.delete(account.id);
        if (!forced && schedule?.next && schedule.next > Date.now()) continue;
        try {
          if (forced) status(account.id, '检查中', '手动检查已开始');
          const delay = await cycle(account);
          nextRuns.set(account.id, { ...nextRuns.get(account.id), next: Date.now() + delay });
        } catch (error) {
          sessions.delete(account.id);
          status(account.id, '运行异常', `运行失败：${error.message}`);
          nextRuns.set(account.id, { next: Date.now() + 120000 });
        }
      }
    } catch (error) { console.error('农场运行器错误：', error.message); }
    finally { running = false; if (queuedChecks.size) queueMicrotask(() => void tick()); }
  }

  async function inspect(id, includeDisabled = false) {
    const account = accounts.runnableFarms(includeDisabled).find(item => item.id === id);
    if (!account) throw new Error('农场账号未启用或未配置密码');
    const result = await request(account, 'GET', '/farm');
    const farm = result.data?.farm || result.data;
    if (!Array.isArray(farm?.slots)) throw new Error('农场地块数据不完整');
    const level = Number(farm?.land?.level ?? farm?.landLevel);
    const checkedAt = Date.now();
    const unlockedSlots = Number.isInteger(farm.unlockedSlots)
      ? Math.max(0, Math.min(farm.slots.length, farm.unlockedSlots)) : farm.slots.length;
    const plots = farm.slots.slice(0, unlockedSlots).map((slot, index) => {
      const { state, matureAt } = slotState(slot, checkedAt, true);
      return { slotIndex: slot?.slotIndex ?? index, cropId: slot?.cropId || null, state,
        matureAt: matureAt ?? null, remainingMs: matureAt == null ? null : Math.max(0, matureAt - checkedAt) };
    });
    return { id, isPremium: Boolean(farm.isPremium), landLevel: Number.isInteger(level) ? level : 1,
      slots: farm.slots.length, unlockedSlots, checkedAt, plots };
  }

  return { start() { timer = setInterval(() => void tick(), 30000); void tick(); },
    checkNow(id) { const added = !queuedChecks.has(id); queuedChecks.add(id); void tick(); return added; },
    inspect,
    stop() {
    clearInterval(timer); queuedChecks.clear(); sessions.clear(); connectionKeys.clear();
    for (const { agent } of dispatchers.values()) void agent.close();
    dispatchers.clear();
  } };
}

module.exports = { createFarmRunner, harvestFigures, isNightWindow, selectCrop, nightHarvestAt, BROWSER_HEADERS };
