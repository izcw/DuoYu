import { useLayoutEffect } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import './BottomWidgets.css';
import LibraryBoard from '../library/LibraryBoard';
import { ensureHomeGrid } from './home-grid';
import { HOME_GRID_ROWS } from '../library/grid-config';

type Props = React.HTMLAttributes<HTMLElement> & { active: boolean };
export default function BottomWidgets(props: Props) {
  useSignals();
  const ready = useSignal(false);
  const error = useSignal('');
  useLayoutEffect(() => {
    void (async () => {
      try {
        await ensureHomeGrid();
        ready.value = true;
      } catch {
        error.value = '首页布局读取失败，请刷新重试';
      }
    })();
  }, []);
  return (
    <section
      inert={props.inert}
      aria-hidden={props['aria-hidden']}
      aria-label="首页网格"
      className="bottom-widgets"
    >
      {ready.value && props.active ? (
        <LibraryBoard
          pageId="home"
          rows={HOME_GRID_ROWS}
          alignment="end"
          embedded
        />
      ) : null}
      {error.value ? <p role="alert">{error.value}</p> : null}
    </section>
  );
}
