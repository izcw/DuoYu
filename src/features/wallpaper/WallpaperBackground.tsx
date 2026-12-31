import { useState, useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import { saveWallpaperPreview } from './wallpaper-preview';
import WallpaperSurface from './WallpaperSurface';
import { getDailyWallpaperUrl } from './wallpaper';
import {
  prepareWallpaperImage,
  readDailyCache,
  prepareDailyWallpaper,
} from './wallpaper-cache';
import type { WallpaperRecord } from '../../shared/storage/database';

type Props = { desktop: string };
export default function WallpaperBackground(props: Props) {
  useSignals();
  const desktopInput = useInput(props.desktop);
  const source = useSignal('');
  const loaded = useSignal(false);
  const failed = useSignal(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const [controller] = useState(() => new AbortController());
  const displayedSource = useRef('');
  const cachedWallpaper = readDailyCache();
  const pending = useRef(false);
  const retryAfter = useRef(0);
  const revision = useRef(0);
  function display(
    record: WallpaperRecord,
    { url: next, image }: Awaited<ReturnType<typeof prepareWallpaperImage>>,
    request: number,
  ) {
    if (controller.signal.aborted || request !== revision.current) {
      URL.revokeObjectURL(next);
      return;
    }
    const previous = source.value;
    source.value = next;
    // Keep the original image available for wallpaper-store previews only.
    document.documentElement.style.setProperty(
      '--desktop-wallpaper-image',
      `url("${next}")`,
    );
    document.documentElement.dataset.desktopWallpaper = 'ready';
    loaded.value = true;
    displayedSource.current = record.sourceUrl;
    failed.value = false;
    if (previous) URL.revokeObjectURL(previous);
    // The validated image is already decoded. Reuse it for the startup thumbnail.
    saveWallpaperPreview(
      image,
      record.contentHash || record.sourceUrl,
      record.sourceUrl,
      desktopInput.value === 'default'
        ? 'duoyu:wallpaper-preview'
        : 'duoyu:desktop-preview:' + desktopInput.value,
    );
  }
  async function update() {
    const next = getDailyWallpaperUrl();
    if (
      pending.current ||
      controller.signal.aborted ||
      displayedSource.current === next ||
      Date.now() < retryAfter.current
    )
      return;
    pending.current = true;
    const request = revision.current;
    try {
      const prepared = await prepareDailyWallpaper(next, controller.signal);
      display(prepared.record, prepared, request);
      retryAfter.current = 0;
    } catch {
      if (!controller.signal.aborted) {
        failed.value = !source.value;
        retryAfter.current = Date.now() + 5 * 60_000;
      }
    } finally {
      pending.current = false;
      if (request !== revision.current && !controller.signal.aborted)
        void update();
    }
  }
  function online() {
    retryAfter.current = 0;
    void update();
  }
  useLayoutEffect(() => {
    void (async () => {
      window.addEventListener('online', online);

      const request = revision.current;
      const cached = await cachedWallpaper;
      if (controller.signal.aborted) return;
      if (cached) {
        try {
          display(cached, await prepareWallpaperImage(cached.blob), request);
        } catch {
          // Fall through to the network if the stored image cannot be decoded.
        }
      }
      if (controller.signal.aborted) return;
      void update();
      timer.current = setInterval(() => void update(), 60_000);
    })();

    return () => {
      revision.current++;
      controller.abort();
      clearInterval(timer.current);
      window.removeEventListener('online', online);

      document.documentElement.style.removeProperty(
        '--desktop-wallpaper-image',
      );
      delete document.documentElement.dataset.desktopWallpaper;
      document.documentElement.removeAttribute('data-bright-wallpaper');
      if (source.value) URL.revokeObjectURL(source.value);
    };
  }, []);
  return (
    <>
      <WallpaperSurface
        source={source.value}
        loaded={loaded.value}
        onError={() => {
          failed.value = true;
        }}
      />
      {failed.value ? (
        <p role="status" className="wallpaper-status">
          {' 壁纸暂未加载，已使用默认背景 '}
        </p>
      ) : null}
    </>
  );
}
