import './IconDragPreview.css';

type Props = { icon: string; x: number; y: number };
export default function IconDragPreview(props: Props) {
  return (
    <div
      aria-hidden="true"
      className="widget-link-drag-preview glass-surface"
      style={{ left: `${props.x}px`, top: `${props.y}px` }}
    >
      <img src={props.icon} alt="" />
    </div>
  );
}
