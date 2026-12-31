import { useLayoutEffect } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import './ThemeSwitch.css';
import Sun from '@icon-park/react/es/icons/Sun';
import Moon from '@icon-park/react/es/icons/Moon';

export default function ThemeSwitch() {
  useSignals();
  const root = document.documentElement;
  const preference = useSignal(root.dataset.themePreference || 'auto');
  const dark = useSignal(root.dataset.fallbackTheme === 'dark');
  function refresh() {
    preference.value = root.dataset.themePreference || 'auto';
    dark.value = root.dataset.fallbackTheme === 'dark';
  }
  function change(event: React.SyntheticEvent) {
    localStorage.setItem(
      'duoyu-theme',
      (event.target as HTMLSelectElement).value,
    );
    window.dispatchEvent(new Event('duoyu-theme-change'));
  }
  useLayoutEffect(() => {
    window.addEventListener('duoyu-theme-applied', refresh);

    return () => {
      window.removeEventListener('duoyu-theme-applied', refresh);
    };
  }, []);
  const ThemeIcon = dark.value ? Moon : Sun;
  return (
    <label
      title={
        '主题 · ' +
        (preference.value === 'auto' ? '自动' : dark.value ? '黑色' : '白色')
      }
      className="theme-switch glass-interactive"
    >
      <ThemeIcon size={21} fill="currentColor" aria-hidden="true" />
      {preference.value === 'auto' ? <small aria-hidden="true">A</small> : null}
      <select aria-label="主题" value={preference.value} onChange={change}>
        <option value="light">☀ 白色</option>
        <option value="dark">☾ 黑色</option>
        <option value="auto">自动（跟随系统）</option>
      </select>
    </label>
  );
}
