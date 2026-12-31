import { useMouseDrag } from '../../shared/useDragSession';
import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement } from '@/shared/react';
import { clsx } from 'clsx';
import Portal from '@/shared/components/base/Portal';
import './DesktopSwitcher.css';
import { accountEdit, accountDrag } from '../auth/edit-access';
import { guestMode } from '../../shared/storage/account';
import { useDragLanding } from '../../shared/drag-landing';
import { accountStorage } from '../../shared/storage/account';
import { saveWallpaperPreview } from './wallpaper-preview';
import DeleteIcon from '@icon-park/react/es/icons/Delete';
import { liveQuery } from 'dexie';
import { database } from '../../shared/storage/database';
import { assetObjectUrl } from '../sync/assets';
import {
  activeDesktop,
  addDesktop,
  chooseDesktop,
  renameDesktop,
  deleteDesktop,
  prefix,
  switchDesktop,
  type Desktop,
} from './desktops';
import { readDesktop } from './desktop-profile';
import WallpaperBackground from './WallpaperBackground';
import WallpaperSurface from './WallpaperSurface';
import { getDailyWallpaperUrl } from './wallpaper';
import ReorderTransition from '@/shared/components/base/ReorderTransition';

export type DesktopSwitcherHandle = { open: () => Promise<void> };
type Props = { onSelected?: () => void; ref?: Ref<DesktopSwitcherHandle> };
export default function DesktopSwitcher(props: Props) {
  useSignals();
  const editing = useSignal<{
    id: string;
    name: string;
    action: 'rename' | 'delete';
  }>();
  async function editName(id: string) {
    editing.value = { id, name: cardName(id), action: 'rename' };
    await afterLayout();
    dialog.value
      ?.querySelector<HTMLInputElement>('.desktop-name-input')
      ?.select();
  }
  function wheel(event: React.WheelEvent) {
    const el = event.currentTarget as HTMLElement;
    if (
      event.ctrlKey ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
      el.scrollWidth <= el.clientWidth
    )
      return;
    event.preventDefault();
    el.scrollLeft +=
      event.deltaY *
      (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1);
  }
  async function submitAction() {
    const item = editing.value;
    if (!item) return;
    try {
      if (item.action === 'rename') await renameDesktop(item.id, item.name);
      else if (item.action === 'delete') {
        const wasActive = activeDesktop.value === item.id;
        await deleteDesktop(item.id);
        if (wasActive) {
          await closeDrawer();
          props.onSelected?.();
        }
      }
      if (editing.value === item) editing.value = undefined;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '桌面操作失败';
    }
  }
  const dialog = useElement<HTMLDialogElement>();
  const profiles = useSignal<Desktop[]>([]);
  const active = useComputed(() =>
    profiles.value.find((p) => p.id === activeDesktop.value),
  );
  const legacyBlob = useSignal<Blob>();
  const error = useSignal('');
  useLayoutEffect(() => {
    const subscription = liveQuery(async () => {
      const [profiles, first, deleted] = await Promise.all([
        database.preferences.where('id').startsWith(prefix).toArray(),
        readDesktop('default'),
        database.syncShadow.get('preferences:' + prefix + activeDesktop.value),
      ]);
      return {
        desktops: profiles.map((p) => p.value as Desktop),
        first,
        deleted,
      };
    }).subscribe({
      next: ({ desktops, first, deleted }) => {
        if (
          activeDesktop.value !== 'default' &&
          !desktops.some((d) => d.id === activeDesktop.value) &&
          deleted?.deleted &&
          deleted.entityId === prefix + activeDesktop.value
        ) {
          switchDesktop('default');
          props.onSelected?.();
        }
        profiles.value = [
          first,
          ...desktops.filter((d) => d.id !== 'default'),
        ].sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
        legacyBlob.value = first.legacyBlob;
      },
      error: () => {
        error.value = '无法读取桌面壁纸';
      },
    });
    return () => subscription.unsubscribe();
  }, []);
  const cards = useComputed(() => [
    profiles.value.find((p) => p.id === 'default') ?? {
      id: 'default',
      created: 0,
      selection: 'legacy',
      name: undefined,
    },
    ...profiles.value.filter((p) => p.id !== 'default'),
  ]);
  const orderKey = 'duoyu-desktop-order';
  function savedOrder(): string[] {
    try {
      const ids = JSON.parse(accountStorage.getItem(orderKey) || '[]');
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  }
  const order = useSignal(savedOrder());
  const orderedCards = useComputed(() => {
    const positions = new Map(order.value.map((id, index) => [id, index]));
    return [...cards.value].sort(
      (a, b) =>
        (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity),
    );
  });
  const dragged = useSignal('');
  const original = useRef<string[]>([]);
  const slots = useRef<{ id: string; center: number }[]>([]);
  const landing = useDragLanding();
  const trackMouse = useMouseDrag();
  const suppressClick = useRef(false);
  function press(event: React.MouseEvent, id: string) {
    if (guestMode || event.button !== 0 || landing.committing) return;
    const button = (event.currentTarget as HTMLElement).closest<HTMLElement>(
        '[data-desktop]',
      )!,
      strip = button.parentElement!;
    function inside(e: MouseEvent) {
      return strip.contains(document.elementFromPoint(e.clientX, e.clientY));
    }
    function move(e: MouseEvent) {
      if (!dragged.value) {
        original.current = orderedCards.value.map((card) => card.id);
        slots.current = Array.from(
          strip.querySelectorAll<HTMLElement>('[data-desktop]'),
          (el) => {
            const rect = el.getBoundingClientRect();
            return {
              id: el.dataset.desktop!,
              center: rect.left + rect.width / 2 + strip.scrollLeft,
            };
          },
        );
        landing.capture(
          event,
          button,
          '[data-desktop="' + CSS.escape(id) + '"]',
        );
        dragged.value = id;
        suppressClick.current = true;
      }
      landing.track(e);
      if (!inside(e)) return;
      const x = e.clientX + strip.scrollLeft,
        next = original.current.filter((value) => value !== id);
      next.splice(
        slots.current.filter((slot) => slot.id !== id && x > slot.center)
          .length,
        0,
        id,
      );
      order.value = next;
    }
    function cleanup() {
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    }
    function cancel() {
      cleanup();
      if (dragged.value) order.value = original.current;
      dragged.value = '';
      landing.dispose();
    }
    function release(e: MouseEvent) {
      if (!dragged.value || !inside(e)) {
        cancel();
        return;
      }
      cleanup();
      landing.track(e);
      void landing
        .commit(
          async () => {
            accountStorage.setItem(orderKey, JSON.stringify(order.value));
          },
          () => {
            dragged.value = '';
          },
          afterLayout,
        )
        .catch(() => {
          order.value = original.current;
          error.value = '桌面顺序保存失败';
        });
    }
    trackMouse(event, { move, release, cancel });
  }
  function cardName(id: string) {
    const i = cards.value.findIndex((card) => card.id === id);
    return cards.value[i]?.name || '桌面' + (i + 1);
  }
  const daily = useSignal(getDailyWallpaperUrl());
  useLayoutEffect(() => {
    const timer = setInterval(() => {
      daily.value = getDailyWallpaperUrl();
    }, 60000);
    return () => clearInterval(timer);
  }, []);
  const legacyUrl = useSignal('');
  useChange(legacyBlob.value, (blob, _, cleanup) => {
    legacyUrl.value = blob ? URL.createObjectURL(blob) : '';
    const url = legacyUrl.value;
    if (url) cleanup(() => URL.revokeObjectURL(url));
  });
  const retryImages = useSignal(0);
  const retryAssets = () => {
    retryImages.value++;
  };
  useLayoutEffect(() => {
    window.addEventListener('duoyu-assets-retry', retryAssets);
    window.addEventListener('online', retryAssets);
  }, []);
  const imageCache = useSignal<Record<string, string>>({});
  const imageKey = (card: Desktop) =>
    card.asset || (card.selection === 'daily' ? daily.value : legacyUrl.value);
  const images = useComputed(() =>
    Object.fromEntries(
      cards.value.map((card) => [
        card.id,
        imageCache.value[imageKey(card)] || '',
      ]),
    ),
  );
  const opened = useSignal(false);
  useChange(
    [
      cards.value,
      activeDesktop.value,
      opened.value,
      daily.value,
      legacyUrl.value,
      retryImages.value,
    ] as const,
    async (_, __, cleanup) => {
      let valid = true;
      cleanup(() => {
        valid = false;
      });
      for (const card of cards.value) {
        if (
          !opened.value &&
          (card.id !== activeDesktop.value ||
            card.selection === 'legacy' ||
            card.selection === 'daily')
        )
          continue;
        try {
          const image = card.asset
            ? await assetObjectUrl(card.asset)
            : card.id === 'default' && legacyUrl.value
              ? legacyUrl.value
              : card.selection === 'daily'
                ? daily.value
                : '';
          if (valid && image)
            imageCache.value = { ...imageCache.value, [imageKey(card)]: image };
        } catch {
          if (valid)
            error.value = '壁纸暂时无法加载，请检查网络后重新打开切换面板';
        }
      }
    },
    { immediate: true },
  );
  const source = useComputed(() => images.value[activeDesktop.value] || '');
  useChange(
    [source.value, active.value] as const,
    ([url, profile], _, cleanup) => {
      if (!profile || profile.selection === 'daily' || !url) return;
      const preview = new Image();
      preview.onload = () =>
        saveWallpaperPreview(
          preview,
          profile.asset || url,
          profile.asset ? 'local:' + profile.asset : url,
          profile.id === 'default'
            ? 'duoyu:wallpaper-preview'
            : 'duoyu:desktop-preview:' + profile.id,
        );
      preview.src = url;
      document.documentElement.style.setProperty(
        '--desktop-wallpaper-image',
        `url("${url}")`,
      );
      document.documentElement.dataset.desktopWallpaper = 'ready';
      cleanup(() => {
        preview.onload = null;
        document.documentElement.style.removeProperty(
          '--desktop-wallpaper-image',
        );
        delete document.documentElement.dataset.desktopWallpaper;
        document.documentElement.removeAttribute('data-bright-wallpaper');
      });
    },
  );
  const adding = useSignal(false);
  async function add() {
    if (adding.value) return;
    adding.value = true;
    try {
      const id = await addDesktop();
      await select(id);
    } catch {
      error.value = '桌面创建失败，请重试';
    } finally {
      adding.value = false;
    }
  }
  const closing = useSignal(false);
  async function closeDrawer() {
    const element = dialog.value;
    if (!element?.open || closing.value) return;
    closing.value = true;
    await afterLayout();
    await Promise.allSettled(
      element.getAnimations().map((animation) => animation.finished),
    );
    element.close();
  }
  useImperativeHandle(props.ref, () => ({ open }));
  async function open() {
    closing.value = false;
    opened.value = true;
    error.value = '';
    await afterLayout();
    dialog.value?.showModal();
  }
  async function select(id: string) {
    if (suppressClick.current || landing.committing) return;
    try {
      if (guestMode) switchDesktop(id);
      else await chooseDesktop(id);
      await closeDrawer();
      props.onSelected?.();
    } catch {
      error.value = '桌面选择保存失败，请重试';
    }
  }
  useLayoutEffect(
    () => () => {
      landing.dispose();
      window.removeEventListener('duoyu-assets-retry', retryAssets);
      window.removeEventListener('online', retryAssets);
    },
    [],
  );
  return (
    <>
      {active.value?.selection === 'daily' ? (
        <WallpaperBackground
          key={activeDesktop.value}
          desktop={activeDesktop.value}
        />
      ) : (
        <WallpaperSurface source={source.value} loaded={!!source.value} />
      )}
      <Portal>
        <dialog
          ref={dialog.attach}
          aria-labelledby="desktop-drawer-title"
          className={clsx('desktop-drawer', { 'is-closing': closing.value })}
          onCancel={(event) => {
            event.preventDefault();
            closeDrawer();
          }}
          onClose={() => {
            opened.value = false;
            editing.value = undefined;
          }}
          onClick={(event) => {
            event.target === dialog.value && closeDrawer();
          }}
        >
          <section>
            <header>
              <h2 id="desktop-drawer-title">切换桌面</h2>
              <button
                aria-label="关闭切换桌面"
                onClick={() => {
                  closeDrawer();
                }}
              >
                ×
              </button>
            </header>
            <ReorderTransition
              tag="div"
              className="desktop-cards"
              onWheel={wheel}
            >
              {orderedCards.value.map((card) => (
                <div
                  key={card.id}
                  data-desktop={card.id}
                  className={clsx({ dragging: dragged.value === card.id })}
                >
                  <button
                    {...accountDrag()}
                    aria-label={`切换到${cardName(card.id)}`}
                    aria-pressed={activeDesktop.value === card.id}
                    className="desktop-preview"
                    onMouseDown={(event) => {
                      press(event, card.id);
                    }}
                    onClick={() => {
                      select(card.id);
                    }}
                  >
                    <span className="desktop-thumb">
                      {opened.value && images.value[card.id] ? (
                        <img
                          draggable="false"
                          key={images.value[card.id]}
                          src={images.value[card.id]}
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                          onLoad={(event) => {
                            event.currentTarget.hidden = false;
                          }}
                          alt=""
                        />
                      ) : null}
                    </span>
                  </button>
                  <div className="desktop-caption">
                    {editing.value?.action === 'rename' &&
                    editing.value.id === card.id ? (
                      <input
                        value={editing.value.name}
                        aria-label="桌面名称"
                        maxLength={40}
                        className="desktop-name-input"
                        onChange={(event) => {
                          editing.value = {
                            ...editing.value!,
                            name: event.target.value,
                          };
                        }}
                        onBlur={() => {
                          editing.value?.id === card.id &&
                            editing.value.action === 'rename' &&
                            submitAction();
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            !event.nativeEvent.isComposing &&
                              (event.target as HTMLInputElement).blur();
                          }
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            editing.value = undefined;
                          }
                        }}
                      />
                    ) : (
                      <button
                        {...accountEdit}
                        title="修改桌面名称"
                        className="desktop-name"
                        onClick={() => {
                          editName(card.id);
                        }}
                      >
                        {cardName(card.id)}
                      </button>
                    )}
                    <button
                      {...accountEdit}
                      disabled={card.id === 'default'}
                      title={
                        card.id === 'default' ? '默认桌面需要保留' : '删除桌面'
                      }
                      aria-label={`删除${cardName(card.id)}`}
                      className="desktop-delete"
                      onClick={() => {
                        editing.value = {
                          id: card.id,
                          name: cardName(card.id),
                          action: 'delete',
                        };
                      }}
                    >
                      <DeleteIcon size={16} />
                    </button>
                  </div>
                </div>
              ))}
              <button
                {...accountEdit}
                key="add"
                aria-label="添加桌面"
                disabled={adding.value}
                onClick={add}
              >
                <span className="desktop-thumb desktop-plus">＋</span>
                <strong>添加桌面</strong>
              </button>
            </ReorderTransition>
            {editing.value?.action === 'delete' ? (
              <form
                className="desktop-actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitAction();
                }}
              >
                <span>删除「{editing.value.name}」？</span>
                <button>确认删除</button>
                <button
                  type="button"
                  onClick={() => {
                    editing.value = undefined;
                  }}
                >
                  取消
                </button>
              </form>
            ) : null}
            {error.value ? <p role="alert">{error.value}</p> : null}
          </section>
        </dialog>
      </Portal>
    </>
  );
}
