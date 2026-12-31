import { useState, useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { afterLayout, useElement } from '@/shared/react';
import { accountEdit } from '../auth/edit-access';
import WallpaperDownloadProgress from './WallpaperDownloadProgress';
import {
  downloadWallpaper,
  type WallpaperProgress,
} from './download-wallpaper';
import WallpaperSelectionMark from './WallpaperSelectionMark';
import { useWallpaperSelection } from './useWallpaperSelection';
import { importWallpaper } from './wallpaper-cache';
import { getBingOriginalUrl } from './wallpaper';
import { readResponseBytes } from '../../shared/response-body';
interface Wallpaper {
  id: number;
  title: string;
  url: string;
  datetime: string;
  copyright: string;
}

export default function BingWallpaperGallery() {
  useSignals();
  const selectedWallpaper = useWallpaperSelection();
  const progress = useSignal<WallpaperProgress>();
  const entries = useSignal<Wallpaper[]>([]);
  const loading = useSignal(false);
  const error = useSignal('');
  const message = useSignal('');
  const applying = useSignal<number>();
  const more = useSignal(true);
  const sentinel = useElement<HTMLElement>();
  const [controller] = useState(() => new AbortController());
  const page = useRef(1);
  const observer = useRef<IntersectionObserver | undefined>(undefined);
  const disposed = useRef(false);
  async function load() {
    if (loading.value || !more.value || disposed.current) return;
    loading.value = true;
    error.value = '';
    try {
      const response = await fetch(
        `https://api.bimg.cc/all?page=${page.current}&order=desc&limit=18&w=1920&h=1080&mkt=zh-CN`,
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      const data = JSON.parse(
        new TextDecoder().decode(await readResponseBytes(response, 512 * 1024)),
      );
      if (data.code !== 200 || !Array.isArray(data.data)) throw new Error();
      const known = new Set(entries.value.map((item) => item.id));
      const incoming = (data.data as Wallpaper[]).filter((item) => {
        if (
          !item ||
          !Number.isSafeInteger(item.id) ||
          known.has(item.id) ||
          typeof item.title !== 'string' ||
          typeof item.datetime !== 'string' ||
          typeof item.url !== 'string' ||
          !/^https:\/\/(?:www\.)?bing\.com\//.test(item.url)
        )
          return false;
        known.add(item.id);
        return true;
      });

      entries.value = [...entries.value, ...incoming].sort((a, b) =>
        b.datetime.localeCompare(a.datetime),
      );
      more.value =
        data.data.length > 0 && page.current * 18 < Number(data.total);
      page.current++;
    } catch {
      if (!disposed.current) error.value = '壁纸加载失败，请重试';
    } finally {
      loading.value = false;
      await afterLayout();
      if (!disposed.current && !error.value && more.value && sentinel.value) {
        observer.current?.unobserve(sentinel.value);
        observer.current?.observe(sentinel.value);
      }
    }
  }
  function isSelected(item: Wallpaper) {
    if (selectedWallpaper.value === 'bing:' + item.id) return true;
    // Preserve selections saved before gallery IDs replaced download URLs.
    if (!selectedWallpaper.value.startsWith('bing:https://')) return false;
    try {
      const saved = new URL(selectedWallpaper.value.slice(5));
      const current = new URL(item.url);
      const identity = (url: URL) =>
        (url.searchParams.get('id') || url.pathname).replace(
          /_(?:\d+x\d+|UHD)(?=\.)/i,
          '',
        );
      return identity(saved) === identity(current);
    } catch {
      return false;
    }
  }
  async function apply(item: Wallpaper) {
    if (applying.value !== undefined) return;
    applying.value = item.id;
    progress.value = undefined;
    message.value = '';
    try {
      const blob = await downloadWallpaper(
        getBingOriginalUrl(item.url),
        (value) => (progress.value = value),
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
          referrerPolicy: 'no-referrer',
        },
      );
      await importWallpaper(blob, 'bing:' + item.id);
      message.value = '';
    } catch {
      if (!disposed.current) message.value = '壁纸应用失败，请重试';
    } finally {
      applying.value = undefined;
    }
  }
  useLayoutEffect(() => {
    observer.current = new IntersectionObserver(
      (records) => {
        if (records.some((r) => r.isIntersecting) && !error.value) void load();
      },
      {
        root: sentinel.value?.closest('.store-content'),
        rootMargin: '180px',
      },
    );
    if (sentinel.value) observer.current.observe(sentinel.value);

    return () => {
      disposed.current = true;
      controller.abort();
      observer.current?.disconnect();
    };
  }, []);
  return (
    <>
      <div className="store-card-grid wallpaper-card-grid">
        {entries.value.map((item) => (
          <button
            key={item.id}
            disabled={applying.value !== undefined}
            aria-label={`应用壁纸 ${item.title}`}
            title={item.copyright}
            aria-pressed={isSelected(item)}
            {...accountEdit}
            className="store-card wallpaper-card glass-surface"
            onClick={() => {
              apply(item);
            }}
          >
            <img
              src={item.url.replace('_1920x1080', '_800x480')}
              alt={item.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
            <WallpaperSelectionMark selected={isSelected(item)} />
            <span className="wallpaper-caption">
              <strong>{item.title}</strong>
              {applying.value === item.id ? (
                <WallpaperDownloadProgress progress={progress.value} />
              ) : (
                <small>{item.datetime}</small>
              )}
            </span>
          </button>
        ))}
      </div>
      {message.value ? <p role="status">{message.value}</p> : null}
      <div
        ref={sentinel.attach}
        aria-live="polite"
        className="wallpaper-load-status"
      >
        {loading.value ? (
          <span>正在加载壁纸…</span>
        ) : error.value ? (
          <button className="glass-control glass-interactive" onClick={load}>
            {error.value}
          </button>
        ) : !more.value ? (
          <span>已显示全部壁纸</span>
        ) : null}
      </div>
    </>
  );
}
