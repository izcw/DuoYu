import { clsx } from 'clsx';
import {
  GlassButton,
  type GlassButtonProps,
} from '@/components/liquid-glass/glass-button';
import {
  GlassActionButton,
  type GlassActionButtonProps,
} from '@/components/liquid-glass/glass-action-button';
import '@/styles/controls.css';

type Tone = 'primary' | 'secondary' | 'danger';

const colors = {
  primary: 'bg-sky-600 text-white dark:bg-sky-500 dark:text-white',
  secondary: 'bg-zinc-100 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-50',
  danger: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200',
};

export function ActionButton({
  tone = 'secondary',
  className,
  ...button
}: GlassButtonProps & { tone?: Tone }) {
  return (
    <GlassButton
      material="tinted"
      className={clsx(colors[tone], className)}
      {...button}
    />
  );
}

type AsyncActionProps = Omit<GlassActionButtonProps, 'onAction'> & {
  onAction: () => Promise<unknown>;
};

export function AsyncAction({ className, ...button }: AsyncActionProps) {
  return (
    <GlassActionButton
      material="tinted"
      resetAfter={2200}
      className={clsx(colors.primary, className)}
      {...button}
    />
  );
}
