'use client';

import {useEffect, useRef, useState} from 'react';
import {GameButton} from '@/components/ui';
import styles from './MobileFightDisplay.module.css';

type FullscreenRoot = HTMLElement & {webkitRequestFullscreen?: () => Promise<void> | void};
type FullscreenDocument = Document & {webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean};
type LockableOrientation = ScreenOrientation & {lock?: (orientation: 'landscape') => Promise<void>};

export default function MobileFightDisplay() {
  const [portrait, setPortrait] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const mounted = useRef(false);
  const ownsLock = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const root = document.documentElement as FullscreenRoot;
    const doc = document as FullscreenDocument;
    const sync = () => {
      setPortrait(window.matchMedia('(orientation: portrait)').matches);
      setFullscreen(!!(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    setSupported(!!(root.requestFullscreen || root.webkitRequestFullscreen) &&
      !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled));
    sync();
    window.addEventListener('resize', sync);
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      mounted.current = false;
      window.removeEventListener('resize', sync);
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
      // 仅释放本按钮申请的方向锁，离开对战后恢复手机的正常转屏行为。
      if (ownsLock.current) screen.orientation?.unlock?.();
      ownsLock.current = false;
    };
  }, []);

  const enlarge = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback('');
    const root = document.documentElement as FullscreenRoot;
    const doc = document as FullscreenDocument;
    const orientation = screen.orientation as LockableOrientation | undefined;
    try {
      // 全屏必须从本次点击直接申请，且使用根节点，确保虚拟按键也留在全屏内。
      if (!(doc.fullscreenElement || doc.webkitFullscreenElement)) {
        if (root.requestFullscreen) await root.requestFullscreen({navigationUI:'hide'});
        else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
      }
      if (!mounted.current) return;
      // 只在用户明确点击后尝试横屏；不支持或被系统拒绝时仍允许竖屏游玩。
      if (orientation?.lock) {
        await orientation.lock('landscape');
        if (!mounted.current) { orientation.unlock?.(); return; }
        ownsLock.current = true;
      }
      if (mounted.current) setFeedback('若没有自动横屏，请关闭方向锁定，再把手机横过来。');
    } catch {
      if (mounted.current) setFeedback('请关闭手机的竖屏锁定／方向锁定，再把手机横过来；也可以继续竖屏玩。');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (!portrait && (fullscreen || !supported)) return null;

  return (
    <aside className={`${styles.display} ${portrait ? styles.portrait : styles.landscape}`} aria-label="手机画面设置">
      {portrait && <>
        <strong>横屏玩，画面更大</strong>
        <p role={feedback ? 'status' : undefined}>{feedback || '关闭手机的竖屏锁定／方向锁定，再把手机横过来。'}</p>
      </>}
      {supported && <GameButton variant="primary" onClick={enlarge} disabled={busy}>
        {busy ? '正在调整…' : portrait ? '横屏大画面' : '全屏放大'}
      </GameButton>}
      {!portrait && feedback && <p role="status">{feedback}</p>}
    </aside>
  );
}
