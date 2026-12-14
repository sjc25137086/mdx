'use client';

import {useEffect, useRef, useState} from 'react';
import {GameButton} from '@/components/ui';
import styles from './RoomLobby.module.css';

interface PublicRoom {
  id: string;
  name: string;
  players: number;
  capacity: number;
  locked: boolean;
  createdAt: number;
}

export interface RoomConnectionRequest {
  create: boolean;
  name?: string;
  code?: string;
  password?: string;
}

export default function RoomLobby({onConnect, onBack}: {
  onConnect: (request: RoomConnectionRequest) => void;
  onBack: () => void;
}) {
  const [rooms, setRooms] = useState<PublicRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [selected, setSelected] = useState<PublicRoom | null>(null);
  const [joinPassword, setJoinPassword] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let disposed = false;
    let request: AbortController | null = null;
    const load = async () => {
      // 上次请求没结束时不叠加轮询；离开大厅后立即中止，游戏运行期不产生列表请求。
      if (request) return;
      request = new AbortController();
      const deadline = setTimeout(() => request?.abort(), 5000);
      setLoading(true);
      try {
        const response = await fetch('/api/kof-rooms', {cache:'no-store', signal:request.signal});
        if (!response.ok) throw new Error('rooms unavailable');
        const data = await response.json();
        if (!Array.isArray(data.rooms)) throw new Error('invalid room list');
        if (!disposed) {
          setRooms(data.rooms);
          setError('');
        }
      } catch {
        if (!disposed) setError('房间列表暂时不可用，请刷新重试。');
      } finally {
        clearTimeout(deadline);
        request = null;
        if (!disposed) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => { disposed = true; clearInterval(timer); request?.abort(); };
  }, [refreshKey]);

  useEffect(() => {
    // 原生 dialog 负责键盘焦点约束、Escape 和关闭后的焦点恢复，手机/键盘入口行为一致。
    if (selected && !dialog.current?.open) dialog.current?.showModal();
    if (!selected && dialog.current?.open) dialog.current.close();
  }, [selected]);

  const waiting = rooms.filter(room => room.players < room.capacity).length;
  return (
    <main className={styles.lobby}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>魔道轩 · 双人联机</p>
            <h1>拳皇房间大厅</h1>
            <p className={styles.description}>选一个房间直接加入，或开一间等对手。</p>
            <p className={`${styles.description} ${styles.mobileHint}`}>手机想看大画面：关闭方向锁定，将手机横过来。支持全屏的浏览器，开战后还可点“横屏大画面”。</p>
          </div>
          <GameButton onClick={onBack}>返回格斗大厅</GameButton>
        </header>
        <div className={styles.columns}>
          <section className={styles.panel} aria-labelledby="kof-create-title">
            <h2 id="kof-create-title">创建房间</h2>
            <p className={styles.description}>房间会公开显示在大厅。</p>
            <form onSubmit={event => {
              event.preventDefault();
              onConnect({create:true, name:name.trim(), password:password.trim()});
            }} className={styles.form}>
              <label>房间名称
                <input value={name} onChange={e=>setName(e.target.value)} maxLength={40} placeholder="来一局拳皇" autoComplete="off" />
              </label>
              <label>房间密码（选填）
                <input type="password" value={password} onChange={e=>setPassword(e.target.value)} maxLength={80} placeholder="留空，所有人可直接加入" autoComplete="new-password" />
              </label>
              <GameButton variant="primary" type="submit">创建房间</GameButton>
            </form>
            <p className={styles.hint}>每房 2 人。双方进入后选择人物，房主选择场景开始对战。</p>
          </section>
          <section className={styles.panel} aria-labelledby="kof-rooms-title">
            <div className={styles.listHeader}>
              <div>
                <h2 id="kof-rooms-title">在线房间</h2>
                <p className={styles.description}>{rooms.length} 个房间 · {waiting} 个可加入</p>
              </div>
              <GameButton onClick={()=>setRefreshKey(key=>key+1)} disabled={loading}>刷新房间</GameButton>
            </div>
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <div className={styles.list} aria-busy={loading}>
              {rooms.length === 0 && <p className={styles.empty} role="status">
                {loading ? '正在获取房间…' : error ? '暂时无法获取房间' : '暂时没有房间，创建一间等人来战吧。'}
              </p>}
              {rooms.map(room => {
                const full = room.players >= room.capacity;
                return <article className={styles.room} key={room.id} aria-label={room.name}>
                  <div className={styles.roomInfo}>
                    <h3>{room.name}</h3>
                    <p>{room.players}/{room.capacity} 人 · {full ? '已满员' : '等待对手'} · {room.locked ? '需要密码' : '公开房间'}</p>
                  </div>
                  <GameButton variant={full ? 'secondary' : 'primary'} disabled={full}
                    aria-label={full ? `${room.name}已满员` : `加入${room.name}`}
                    onClick={()=>{
                      if (room.locked) {setJoinPassword(''); setSelected(room);}
                      else onConnect({create:false, code:room.id});
                    }}>{full ? '已满员' : '加入房间'}</GameButton>
                </article>;
              })}
            </div>
            <p className={styles.hint}>列表自动刷新；房主离开后，房间自动关闭。</p>
          </section>
        </div>
      </div>
      <dialog ref={dialog} className={styles.dialog} onCancel={()=>setSelected(null)} onClose={()=>setSelected(null)} aria-labelledby="kof-password-title">
        <h2 id="kof-password-title">加入加密房间</h2>
        <p className={styles.description}>{selected?.name}</p>
        <form className={styles.form} onSubmit={event=>{
          event.preventDefault();
          if (selected) onConnect({create:false, code:selected.id, password:joinPassword.trim()});
        }}>
          <label>房间密码
            <input type="password" value={joinPassword} onChange={e=>setJoinPassword(e.target.value)} maxLength={80} required autoFocus autoComplete="off" />
          </label>
          <div className={styles.actions}>
            <GameButton onClick={()=>setSelected(null)}>取消</GameButton>
            <GameButton type="submit" variant="primary">确认加入</GameButton>
          </div>
        </form>
      </dialog>
    </main>
  );
}
