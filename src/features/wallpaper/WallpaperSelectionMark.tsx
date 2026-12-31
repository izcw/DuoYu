import './WallpaperSelectionMark.css';

type Props = { selected: boolean };
export default function WallpaperSelectionMark(props: Props) {
  return (
    <>
      {props.selected ? (
        <span
          role="img"
          aria-label="已选中"
          className="wallpaper-selected-overlay"
        >
          <span />
        </span>
      ) : null}
    </>
  );
}
