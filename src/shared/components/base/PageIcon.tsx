import { memo, Suspense } from 'react';
import { clsx } from 'clsx';
import { pageIcon, pageIconName } from '../../page-icons';
import './PageIcon.css';

type Props = {
  name?: string;
  active?: boolean;
  size?: number;
  className?: string;
};
export default memo(function PageIcon({
  name,
  active,
  size = 28,
  className,
}: Props) {
  const id = pageIconName(name);
  const attributes = { 'data-icon': id, 'aria-hidden': true } as const;
  if (active)
    return (
      <span
        {...attributes}
        className={clsx('page-iconpark filled-icon', className)}
        data-theme="filled"
        style={{
          width: size,
          height: size,
          maskImage: `url(/images/iconpark-filled/${id}.svg)`,
        }}
      />
    );
  const Icon = pageIcon(id);
  return (
    <Suspense fallback={<span style={{ width: size, height: size }} />}>
      <Icon
        {...attributes}
        theme="outline"
        size={size}
        fill="currentColor"
        strokeWidth={3}
        className={clsx('page-iconpark', className)}
        data-theme="outline"
      />
    </Suspense>
  );
});
