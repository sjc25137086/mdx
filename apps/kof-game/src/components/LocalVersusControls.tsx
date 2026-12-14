import styles from './LocalVersusControls.module.css';

export default function LocalVersusControls() {
  return (
    <details className={styles.controls}>
      <summary>同屏双人键位</summary>
      <p><strong>P1 · 左半边</strong><br />WASD 移动 · R / T 轻拳 / 重拳<br />F / G 轻脚 / 重脚 · 空格 Start</p>
      <p><strong>P2 · 右半边</strong><br />方向键移动 · U / I 轻拳 / 重拳<br />J / K 轻脚 / 重脚 · Enter Start</p>
      <p>P2 也可用小键盘：4 / 5 拳，1 / 2 脚。<br />额外按键：P1 Y / H；P2 O / L 或小键盘 6 / 3，效果随角色而异。</p>
      <p>选人时：P1 用 WASD＋U，P2 用方向键＋Enter。</p>
    </details>
  );
}
