import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './EditLoginDialog.css';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogTitle,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogClose,
} from '@/components/liquid-glass/glass-dialog';
import '@/styles/controls.css';
import { useAccountSession } from './AccountSession';
import { loginPromptOpen } from './edit-access';

export default function EditLoginDialog() {
  const { busy, error, action } = useAccountSession();
  const layer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = layer.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      ref={layer}
      role="presentation"
      className="login-layer"
      onCancel={(event) => {
        event.preventDefault();
        loginPromptOpen.value = false;
      }}
    >
      <GlassDialog
        open
        onOpenChange={(open) => {
          loginPromptOpen.value = open;
        }}
      >
        <GlassDialogContent inline>
          <GlassDialogTitle>登录后编辑</GlassDialogTitle>
          <GlassDialogDescription>
            你正在浏览官方模板。登录后即可修改自己的桌面。
          </GlassDialogDescription>
          {error && <p role="alert">{error}</p>}
          <GlassDialogFooter>
            <GlassDialogClose>继续浏览</GlassDialogClose>
            <GlassDialogClose
              variant="solid"
              disabled={busy}
              onClick={() => void action('login')}
            >
              前往登录
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </dialog>,
    document.body,
  );
}
