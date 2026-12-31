import { useEffect, useState, type ComponentType } from 'react';
import BaseDialog from './BaseDialog';

/** Dialog code is fetched on intent. Mount it as soon as the chunk resolves,
 * without mounting a Suspense fallback or retaining a closed dialog's state. */
export function deferredDialog(
  load: () => Promise<{ default: ComponentType }>,
  dismiss: () => void,
) {
  let cached: ComponentType | undefined;
  let pending: Promise<ComponentType> | undefined;
  function request() {
    return (pending ??= load()
      .then((module) => (cached = module.default))
      .catch((error) => {
        pending = undefined;
        throw error;
      }));
  }
  function Dialog() {
    const [Panel, setPanel] = useState(() => cached);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Panel || failed) return;
      let live = true;
      function cancel(event: KeyboardEvent) {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          dismiss();
        }
      }
      window.addEventListener('keydown', cancel, true);
      void request().then(
        (component) => {
          if (live) setPanel(() => component);
        },
        () => {
          if (live) setFailed(true);
        },
      );
      return () => {
        live = false;
        window.removeEventListener('keydown', cancel, true);
      };
    }, [Panel, failed]);
    if (Panel) return <Panel />;
    if (!failed) return null;
    return (
      <BaseDialog
        open
        title="无法加载弹窗"
        width={400}
        solid
        closeButton
        onOpenChange={dismiss}
      >
        <p role="alert">请重新打开此窗口。若扩展已更新，请刷新新标签页。</p>
      </BaseDialog>
    );
  }
  return Object.assign(Dialog, {
    preload: () => {
      void request().catch(() => {});
    },
  });
}
