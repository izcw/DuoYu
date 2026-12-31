import { useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './CloudCatalog.css';
import { requireAccount } from '../auth/edit-access';
import type { WidgetSize } from '../../shared/storage/database';
import WallpaperDownloadProgress from '../wallpaper/WallpaperDownloadProgress';
import {
  downloadWallpaper,
  type WallpaperProgress,
} from '../wallpaper/download-wallpaper';
import WallpaperSelectionMark from '../wallpaper/WallpaperSelectionMark';
import { rpc, syncNow } from '../sync/client';
import { planJsonImport, commitJsonImport } from '../sync/import-json';
import { useWallpaperSelection } from '../wallpaper/useWallpaperSelection';
import { importWallpaper } from '../wallpaper/wallpaper-cache';

type Props = {
  kind: 'templates' | 'widgets' | 'wallpapers';
  onAdd?: (kind: 'calendar' | 'weather' | 'note', size?: WidgetSize) => void;
};
export default function CloudCatalog(props: Props) {
  useSignals();
  const kindInput = useInput(props.kind);
  const selectedWallpaper = useWallpaperSelection();
  const progress = useSignal<WallpaperProgress>();
  const rows = useSignal<any[]>([]),
    busy = useSignal(false),
    applying = useSignal<string>(),
    error = useSignal(''),
    message = useSignal(''),
    chosen = useSignal<any>();
  function wallpaperURLs(payload: any) {
    const original = new URL(payload?.url);
    if (
      original.origin !== new URL(import.meta.env.VITE_SYNC_URL).origin ||
      !/^\/catalog-assets\/[0-9a-f]{64}$/.test(original.pathname)
    )
      throw Error('壁纸地址无效');
    original.search = '';
    original.hash = '';
    const preview = new URL(payload?.preview_url || original.href);
    if (
      preview.origin !== original.origin ||
      preview.pathname !== original.pathname
    )
      throw Error('壁纸预览地址无效');
    preview.search = '?preview=1';
    preview.hash = '';
    return { original, preview };
  }
  const loadGeneration = useRef(0);
  useLayoutEffect(
    () => () => {
      loadGeneration.current++;
    },
    [],
  );
  async function load() {
    const request = ++loadGeneration.current;
    const kind = kindInput.value;
    busy.value = true;
    rows.value = [];
    chosen.value = undefined;
    applying.value = undefined;
    progress.value = undefined;
    error.value = '';
    message.value = '';
    try {
      const items = (await rpc('/api/v1/catalog/' + kind)).items;
      if (request !== loadGeneration.current) return;
      rows.value =
        kind === 'wallpapers'
          ? items.map((row: any) => {
              const { original, preview } = wallpaperURLs(row.payload);
              return {
                ...row,
                payload: {
                  ...row.payload,
                  url: original.href,
                  preview_url: preview.href,
                },
              };
            })
          : items;
    } catch (e) {
      if (request === loadGeneration.current)
        error.value = e instanceof Error ? e.message : '加载失败';
    } finally {
      if (request === loadGeneration.current) busy.value = false;
    }
  }
  useChange(
    kindInput.value,
    () => {
      chosen.value = undefined;
      void load();
    },
    { immediate: true },
  );
  async function apply(row: any) {
    if (!requireAccount()) return;
    if (busy.value) return;
    const request = loadGeneration.current;
    const kind = kindInput.value;
    busy.value = true;
    applying.value = String(row.id);
    progress.value = undefined;
    error.value = '';
    try {
      if (kind === 'widgets') {
        const kind = row.payload?.type;
        if (!['calendar', 'weather', 'note'].includes(kind))
          throw Error('当前扩展暂不支持这个组件类型');
        const {
          minWidth = 1,
          minHeight = 1,
          maxWidth = 9,
          maxHeight = 8,
          width = 3,
          height = 2,
        } = row.payload;
        props.onAdd?.(kind, {
          minWidth,
          minHeight,
          maxWidth,
          maxHeight,
          width,
          height,
        });
      } else if (kind === 'templates') {
        if (row.payload?.format === 'duoyu-template') {
          row.requestId ??= crypto.randomUUID();
          await rpc('/api/v1/templates/' + row.id + '/apply', 'POST', {
            request_id: row.requestId,
          });
          await syncNow();
        } else {
          const plan = await planJsonImport(JSON.stringify(row.payload));
          await commitJsonImport(plan);
        }
        if (request === loadGeneration.current)
          message.value = '模板已添加为新页面';
      } else {
        const { original: url } = wallpaperURLs(row.payload);
        const blob = await downloadWallpaper(
          url,
          (value) => {
            if (request === loadGeneration.current) progress.value = value;
          },
          { credentials: 'omit', redirect: 'error' },
        );
        await importWallpaper(blob, 'cloud:' + row.id);
        if (request === loadGeneration.current) message.value = '';
      }
      if (request === loadGeneration.current) chosen.value = undefined;
    } catch (e) {
      if (request === loadGeneration.current)
        error.value = e instanceof Error ? e.message : '操作失败';
    } finally {
      if (request === loadGeneration.current) {
        busy.value = false;
        applying.value = undefined;
        progress.value = undefined;
      }
    }
  }
  return (
    <div className="cloud-catalog">
      {error.value ? (
        <p role="alert">
          {error.value} <button onClick={load}>重新加载</button>
        </p>
      ) : null}
      {message.value ? <p role="status">{message.value}</p> : null}
      {busy.value && props.kind !== 'wallpapers' ? <p>正在处理…</p> : null}
      {chosen.value ? (
        <div className="catalog-confirm">
          <strong>{chosen.value.name}</strong>
          <p>{chosen.value.description}</p>
          {props.kind === 'templates' ? (
            <p>模板会添加到新页面，保留现有收藏。</p>
          ) : null}
          <button
            disabled={busy.value}
            onClick={() => {
              apply(chosen.value);
            }}
          >
            {props.kind === 'templates' ? '确认导入' : '使用'}
          </button>
          <button
            onClick={() => {
              chosen.value = undefined;
            }}
          >
            取消
          </button>
        </div>
      ) : null}
      <div
        className={clsx(
          'store-card-grid',
          props.kind === 'wallpapers'
            ? 'wallpaper-card-grid'
            : 'widget-card-grid',
        )}
      >
        {rows.value.map((row) => (
          <button
            key={row.id}
            disabled={busy.value}
            aria-pressed={
              props.kind === 'wallpapers'
                ? selectedWallpaper.value === 'cloud:' + row.id
                : undefined
            }
            className={clsx(
              'store-card glass-surface',
              props.kind === 'wallpapers'
                ? 'wallpaper-card'
                : 'store-widget-card',
            )}
            onClick={() => {
              props.kind === 'wallpapers' ? apply(row) : (chosen.value = row);
            }}
          >
            {props.kind === 'wallpapers' ? (
              <img
                src={row.payload.preview_url}
                alt={row.name}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="tool-symbol">
                {props.kind === 'templates' ? '▤' : '▦'}
              </span>
            )}
            {props.kind === 'wallpapers' ? (
              <span className="wallpaper-caption">
                <strong>{row.name}</strong>
                {busy.value && applying.value === String(row.id) ? (
                  <WallpaperDownloadProgress progress={progress.value} />
                ) : (
                  <small>{row.description}</small>
                )}
              </span>
            ) : (
              <strong>{row.name}</strong>
            )}
            <WallpaperSelectionMark
              selected={
                props.kind === 'wallpapers' &&
                selectedWallpaper.value === 'cloud:' + row.id
              }
            />
          </button>
        ))}
      </div>
      {props.kind === 'wallpapers' ? (
        <div aria-live="polite" className="wallpaper-load-status">
          {busy.value && applying.value === undefined ? (
            <span>正在加载壁纸…</span>
          ) : null}
        </div>
      ) : null}
      {!busy.value && !error.value && !rows.value.length ? (
        <p>暂无已发布资源</p>
      ) : null}
    </div>
  );
}
