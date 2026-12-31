import { useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import './WallpaperDownloadProgress.css';
import type { WallpaperProgress } from './download-wallpaper';

type Props = { progress?: WallpaperProgress };
export default function WallpaperDownloadProgress(props: Props) {
  useSignals();
  const progressInput = useInput(props.progress);
  const percent = useComputed(() =>
    progressInput.value?.complete
      ? 100
      : progressInput.value?.total
        ? Math.min(
            99,
            Math.floor(
              (progressInput.value.loaded / progressInput.value.total) * 100,
            ),
          )
        : undefined,
  );
  return (
    <span className="wallpaper-download">
      <progress max="100" value={percent.value} aria-label="壁纸下载进度" />
      <small>
        {props.progress?.complete
          ? '正在保存…'
          : percent.value !== undefined
            ? `下载 ${percent.value}%`
            : `下载中${props.progress?.loaded ? ' · ' + (props.progress.loaded / 1048576).toFixed(1) + ' MB' : '…'}`}
      </small>
    </span>
  );
}
