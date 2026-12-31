import { useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useElement } from '@/shared/react';
import './MyWallpapers.css';
import { accountEdit } from '../auth/edit-access';
import WallpaperDownloadProgress from './WallpaperDownloadProgress';
import type { WallpaperProgress } from './download-wallpaper';
import WallpaperSelectionMark from './WallpaperSelectionMark';
import { liveQuery } from 'dexie';
import { database } from '../../shared/storage/database';
import { getAsset } from '../sync/assets';
import { getDailyWallpaperUrl } from './wallpaper';
import {
  importWallpaper,
  selectDailyWallpaper,
  removeUploadedWallpaper,
} from './wallpaper-cache';
import { useWallpaperSelection } from './useWallpaperSelection';
type Choice = { selection: string; blob?: Blob | string; contentHash?: string };

export default function MyWallpapers() {
  useSignals();
  const selected = useWallpaperSelection();
  const input = useElement<HTMLInputElement>();
  const busy = useSignal(false);
  const progress = useSignal<WallpaperProgress>();
  const applying = useSignal<string>();
  const error = useSignal('');
  const previewError = useSignal('');
  const store = useSignal<Choice>({ selection: 'daily' });
  const upload = useSignal<Choice>();
  const previews = useSignal({ store: '', upload: '' });
  const generation = useRef(0);
  const urls = useRef<string[]>([]);
  useLayoutEffect(() => {
    const subscription = liveQuery(async () => ({
      store: (await database.preferences.get('savedWallpaper:store'))?.value as
        Choice | undefined,
      upload: (await database.preferences.get('savedWallpaper:upload'))
        ?.value as Choice | undefined,
      current: await database.wallpapers.get('daily'),
      selection: (await database.preferences.get('wallpaperSelection'))
        ?.value as string | undefined,
    })).subscribe(async (value) => {
      const request = ++generation.current;
      const selection = value.current?.selection || value.selection || 'upload';
      const legacy = value.current?.sourceUrl.startsWith('local:')
        ? { selection, blob: value.current.blob }
        : undefined;
      store.value = value.store ||
        (legacy?.selection !== 'upload' ? legacy : undefined) || {
          selection: 'daily',
        };
      upload.value =
        value.upload || (legacy?.selection === 'upload' ? legacy : undefined);
      const owned: string[] = [];
      async function preview(choice?: Choice) {
        if (!choice) return '';
        if (choice.selection === 'daily') return getDailyWallpaperUrl();
        if (!choice.blob) return '';
        const blob =
          choice.blob instanceof Blob
            ? choice.blob
            : await getAsset(choice.blob);
        const url = URL.createObjectURL(blob);
        owned.push(url);
        return url;
      }
      const [a, b] = await Promise.allSettled([
        preview(store.value),
        preview(upload.value),
      ]);
      if (request !== generation.current) {
        owned.forEach(URL.revokeObjectURL);
        return;
      }
      urls.current.forEach(URL.revokeObjectURL);
      urls.current = owned;
      previews.value = {
        store: a.status === 'fulfilled' ? a.value : '',
        upload: b.status === 'fulfilled' ? b.value : '',
      };
      previewError.value =
        a.status === 'rejected' || b.status === 'rejected'
          ? '壁纸预览暂未加载完成'
          : '';
    });
    return () => {
      generation.current++;
      subscription.unsubscribe();
      urls.current.forEach(URL.revokeObjectURL);
    };
  }, []);
  async function run(task: () => Promise<unknown>, selection?: string) {
    if (busy.value) return;
    busy.value = true;
    applying.value = selection;
    progress.value = undefined;
    error.value = '';
    try {
      await task();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '壁纸应用失败';
    } finally {
      busy.value = false;
      applying.value = undefined;
    }
  }
  async function apply(choice?: Choice) {
    if (!choice) {
      input.value?.click();
      return;
    }
    await run(async () => {
      if (choice.selection === 'daily')
        return selectDailyWallpaper((value) => (progress.value = value));
      if (!choice.blob) throw Error('壁纸图片尚未下载完成');
      const blob =
        choice.blob instanceof Blob ? choice.blob : await getAsset(choice.blob);
      progress.value = { loaded: blob.size, total: blob.size, complete: true };
      await importWallpaper(blob, choice.selection);
    }, choice.selection);
  }
  async function choose(event: React.SyntheticEvent) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file)
      await run(() => {
        progress.value = {
          loaded: file.size,
          total: file.size,
          complete: true,
        };
        return importWallpaper(file);
      }, 'upload');
    (event.target as HTMLInputElement).value = '';
  }
  return (
    <>
      <div className="my-wallpapers">
        <button
          disabled={busy.value}
          aria-pressed={selected.value === store.value.selection}
          {...accountEdit}
          className="store-card wallpaper-card"
          onClick={() => {
            apply(store.value);
          }}
        >
          {previews.value.store ? (
            <img src={previews.value.store} alt="商店壁纸" />
          ) : null}
          <WallpaperSelectionMark
            selected={selected.value === store.value.selection}
          />
          <span className="wallpaper-caption">
            <strong>商店壁纸</strong>
            {applying.value === store.value.selection ? (
              <WallpaperDownloadProgress progress={progress.value} />
            ) : (
              <small>
                {store.value.selection === 'daily'
                  ? '每日壁纸'
                  : store.value.selection.startsWith('bing:')
                    ? '必应壁纸'
                    : '精选壁纸'}
              </small>
            )}
          </span>
        </button>
        <div className="upload-card">
          <button
            disabled={busy.value}
            aria-pressed={selected.value === 'upload'}
            {...accountEdit}
            className="store-card wallpaper-card"
            onClick={() => {
              apply(upload.value);
            }}
          >
            {previews.value.upload ? (
              <img src={previews.value.upload} alt="自定义上传壁纸" />
            ) : (
              <span className="upload-empty">
                <span>＋</span>上传壁纸<small>选择图片 · 最大 20 MB</small>
              </span>
            )}
            <WallpaperSelectionMark
              selected={!!upload.value && selected.value === 'upload'}
            />
            {upload.value ? (
              <span className="wallpaper-caption">
                <strong>自定义上传</strong>
              </span>
            ) : null}
          </button>
          {upload.value ? (
            <button
              disabled={busy.value}
              {...accountEdit}
              className="replace-upload"
              onClick={() => {
                input.value?.click();
              }}
            >
              {' 更换图片 '}
            </button>
          ) : null}
          {upload.value ? (
            <button
              disabled={busy.value}
              aria-label="删除上传图片"
              title="删除上传图片"
              {...accountEdit}
              className="delete-upload"
              onClick={() => {
                run(removeUploadedWallpaper);
              }}
            >
              {' × '}
            </button>
          ) : null}
        </div>
      </div>
      <input
        ref={input.attach}
        hidden
        type="file"
        accept="image/*"
        onChange={choose}
      />
      {error.value || previewError.value ? (
        <p role="alert">{error.value || previewError.value}</p>
      ) : null}
    </>
  );
}
