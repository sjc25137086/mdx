export interface NetPick {id: string | null; locked: boolean}
export interface NetControlContext {
  role: 'host' | 'join';
  phase: string;
  round: number;
  mine: NetPick;
  opponent: NetPick;
  characters: Set<string>;
  stages: Set<string>;
  groups: Set<string>;
  peerFinished: boolean;
  last: {p1: string; p2: string; stage: string} | null;
}

/** 对端身份来自本地连接角色，不能相信消息里自称的 role。 */
export function acceptsNetControl(message: Record<string, unknown>, context: NetControlContext): boolean {
  const {role, phase, round, mine, opponent} = context;
  const type = message.t;
  if (type === 'leave') return !['idle', 'role', 'error'].includes(phase);
  if (!Number.isSafeInteger(message.seq) || (message.seq as number) < 0) return false;
  // 客端先锁定会进入 waiting，仍必须接收房主随后到达的锁定/解锁。
  const selection = ['connecting', 'groupselect', 'charselect', 'waiting', 'stageselect'].includes(phase);
  const fromHost = role === 'join';
  const current = message.seq === round;
  const index = (limit: number) => Number.isSafeInteger(message.idx) &&
    (message.idx as number) >= 0 && (message.idx as number) < limit;
  if (type === 'go') {
    if (!fromHost || message.seq !== round + 1 ||
      !['waiting', 'stageselect', 'postfight'].includes(phase)) return false;
    const {p1, p2, stage, dm} = message;
    if (typeof p1 !== 'string' || typeof p2 !== 'string' || typeof stage !== 'string' ||
      !context.characters.has(p1) || !context.characters.has(p2) || !context.stages.has(stage) ||
      !['4:3', '16:9', 'tall', '3:2', '14:9', '5:3'].includes(String(dm))) return false;
    // 重赛只能复用双方刚完成的配置；首次/换人开局必须与双方锁定的选择一致。
    if (phase === 'postfight') return context.peerFinished && !!context.last &&
      p1 === context.last.p1 && p2 === context.last.p2 && stage === context.last.stage;
    return mine.locked && opponent.locked && p1 === opponent.id && p2 === mine.id;
  }
  if (!current) return false;
  if (type === 'postfight-ready' || type === 'rematch') return round > 0 &&
    (phase === 'fight' || phase === 'postfight') && (type !== 'rematch' || role === 'host');
  if (type === 'boot-ready') return phase === 'fight' && round > 0;
  if (type === 'back') return fromHost && phase === 'postfight' && context.peerFinished;
  if (type === 'group') return fromHost && ['connecting', 'groupselect'].includes(phase) &&
    typeof message.src === 'string' && context.groups.has(message.src);
  if (type === 'gcursor') return fromHost && ['connecting', 'groupselect'].includes(phase) && index(context.groups.size);
  if (type === 'scursor') return fromHost && ['waiting', 'stageselect'].includes(phase) &&
    index(context.stages.size) && typeof message.id === 'string' && context.stages.has(message.id);
  if (type === 'cursor' || type === 'lock' || type === 'unlock') {
    if (!selection || message.role !== (fromHost ? 'host' : 'guest')) return false;
    if (type === 'unlock') return true;
    return index(context.characters.size) && (type !== 'lock' ||
      (typeof message.id === 'string' && context.characters.has(message.id)));
  }
  return false;
}

/** 两端先清旧字节、确认资源就绪，之后才允许任一引擎发送本局握手。 */
export class NetBootBarrier {
  private peerRound = 0;
  private pending: {round: number; finish: (error?: Error) => void} | null = null;

  accept(round: number) {
    this.peerRound = round;
    if (this.pending?.round === round) this.pending.finish();
  }

  reset() {
    this.cancel();
    this.peerRound = 0;
  }

  cancel() { this.pending?.finish(new Error('对局准备已取消')); }

  // 弱网首次下载人物可能超过一分钟；准备期间允许取消，避免把正常冷下载误判为断线。
  wait(round: number, flush: () => void, ready: () => boolean, valid: () => boolean, timeout = 180000): Promise<void> {
    this.cancel();
    return new Promise((resolve, reject) => {
      // 在发送确认前安装等待器，也支持对手的确认早于本机资源加载完成。
      const finish = (error?: Error) => {
        if (this.pending?.finish !== finish) return;
        clearTimeout(deadline);
        clearInterval(poll);
        this.pending = null;
        if (error) reject(error); else resolve();
      };
      const deadline = setTimeout(() => finish(new Error('等待对手准备超时，请重新进入房间')), timeout);
      const poll = setInterval(() => { if (!valid()) finish(new Error('准备期间连接已断开')); }, 250);
      this.pending = {round, finish};
      try {
        if (!valid()) throw new Error('准备期间连接已断开');
        flush();
        if (!ready()) throw new Error('无法发送对局准备确认');
        if (this.peerRound === round) finish();
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    });
  }
}
