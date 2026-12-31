import { useSignals } from '@preact/signals-react/runtime';
import { useElement } from '@/shared/react';
import { clsx } from 'clsx';
import './HomeNavigationHint.css';
import NavigationKeys from './NavigationKeys';
import { useDockClearance } from './useDockClearance';

export default function HomeNavigationHint() {
  useSignals();
  const hint = useElement<HTMLElement>();
  const aboveDock = useDockClearance(hint, 'right');
  return (
    <aside
      ref={hint.attach}
      aria-label="桌面导航快捷键"
      className={clsx('home-nav-hint', { stacked: aboveDock.value })}
      style={aboveDock.value ? { bottom: aboveDock.value + 'px' } : undefined}
    >
      <div aria-label="鼠标滚轮、W/S 或上下方向键翻页">
        <svg
          viewBox="0 0 16 22"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="mouse"
        >
          <rect x="1.5" y="1.5" width="13" height="19" rx="6.5" />
          <path d="M8 4v5" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        <NavigationKeys axis="vertical" />
        <span className="arrows">↑ ↓</span>
        <span>翻页</span>
      </div>
      <div aria-label="A/D 或左右方向键切换页面，Esc 返回首页">
        <NavigationKeys axis="horizontal" />
        <span className="arrows">← →</span>
        <span>切换页面</span>
      </div>
    </aside>
  );
}
