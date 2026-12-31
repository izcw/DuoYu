import { useState, useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';

export default function ClockWidget() {
  useSignals();
  const now = useSignal(new Date());
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = useComputed(
    () =>
      `${pad(now.value.getHours())}:${pad(now.value.getMinutes())}:${pad(now.value.getSeconds())}`,
  );
  const today = useSignal(now.value);
  const date = useComputed(
    () =>
      `${pad(today.value.getMonth() + 1)}月${pad(today.value.getDate())}日  星期${'日一二三四五六'[today.value.getDay()]}`,
  );
  const [lunarFormatter] = useState(
    () =>
      new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
        month: 'long',
        day: 'numeric',
      }),
  );
  const lunarDays = [
    '初一',
    '初二',
    '初三',
    '初四',
    '初五',
    '初六',
    '初七',
    '初八',
    '初九',
    '初十',
    '十一',
    '十二',
    '十三',
    '十四',
    '十五',
    '十六',
    '十七',
    '十八',
    '十九',
    '二十',
    '廿一',
    '廿二',
    '廿三',
    '廿四',
    '廿五',
    '廿六',
    '廿七',
    '廿八',
    '廿九',
    '三十',
  ];
  const lunarDate = useComputed(() => {
    const parts = lunarFormatter.formatToParts(today.value);
    const month = parts.find((part) => part.type === 'month')?.value ?? '';
    const day = Number(parts.find((part) => part.type === 'day')?.value);
    return `${month}${lunarDays[day - 1] ?? ''}`;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function tick() {
    clearTimeout(timer.current);
    if (document.hidden) return;
    const current = new Date();
    if (current.toDateString() !== today.value.toDateString())
      today.value = current;
    now.value = current;
    timer.current = setTimeout(tick, 1000 - current.getMilliseconds());
  }
  useLayoutEffect(() => {
    document.addEventListener('visibilitychange', tick);
    tick();

    return () => {
      document.removeEventListener('visibilitychange', tick);
      clearTimeout(timer.current);
    };
  }, []);
  return (
    <div className="clock">
      <p className="clock-date">
        <span>{date.value}</span>
        <span className="clock-lunar">农历{lunarDate.value}</span>
      </p>
      <time className="clock-time">{time.value}</time>
    </div>
  );
}
