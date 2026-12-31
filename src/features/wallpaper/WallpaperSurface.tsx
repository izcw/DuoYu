import { clsx } from 'clsx';
import './WallpaperSurface.css';

type Props = {
  source?: string;
  loaded?: boolean;
  contained?: boolean;
  onError?: () => void;
  onLoad?: () => void;
};
export default function WallpaperSurface(props: Props) {
  return (
    <div
      aria-hidden="true"
      className={clsx('wallpaper', {
        'wallpaper-contained': props.contained,
      })}
    >
      {props.source ? (
        <img
          src={props.source}
          alt=""
          referrerPolicy="no-referrer"
          className={clsx({ loaded: props.loaded })}
          onError={() => {
            props.onError?.();
          }}
          onLoad={() => {
            props.onLoad?.();
          }}
        />
      ) : null}
      <div className="wallpaper-shade" />
    </div>
  );
}
