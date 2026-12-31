import type { ReactNode } from 'react';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import PageIcon from './PageIcon';
import '@/styles/controls.css';
import './DialogLayout.css';

type Props<T extends string> = {
  menus: readonly { id: T; name: string; icon?: string }[];
  value: T;
  label?: string;
  children: ReactNode;
  onValueChange: (next: T) => void;
};
export default function DialogLayout<T extends string>({
  menus,
  label = '分类菜单',
  value,
  onValueChange,
  children,
}: Props<T>) {
  return (
    <div className="dialog-layout">
      <nav className="dialog-menu" aria-label={label}>
        <GlassTabs
          aria-label={label}
          orientation="vertical"
          className="w-full"
          size="lg"
          options={menus.map((item) => ({
            value: item.id,
            label: item.name,
            icon: item.icon ? (
              <PageIcon name={item.icon} size={18} />
            ) : undefined,
          }))}
          value={value}
          onValueChange={onValueChange}
        />
      </nav>
      <section className="dialog-content store-content">{children}</section>
    </div>
  );
}
