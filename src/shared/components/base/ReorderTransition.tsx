import {
  Children,
  isValidElement,
  Component,
  createElement,
  createRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react';

type Props = HTMLAttributes<HTMLElement> & {
  tag?: 'div' | 'nav' | 'section';
  children: ReactNode;
};
type Positions = Map<Element, DOMRect>;

/** Capture geometry immediately before React commits a keyed reorder. */
export default class ReorderTransition extends Component<
  Props,
  unknown,
  Positions | null
> {
  private host = createRef<HTMLElement>();
  private moves = new Map<Element, Animation>();
  override getSnapshotBeforeUpdate(prev: Props) {
    const keys = (children: ReactNode) =>
      Children.map(children, (child) =>
        isValidElement(child) ? child.key : null,
      );
    const previous = keys(prev.children),
      next = keys(this.props.children);
    if (
      previous?.length === next?.length &&
      previous?.every((key, i) => key === next?.[i])
    )
      return null;
    const root = this.host.current;
    if (
      !root ||
      root.closest('.drag-landing') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return null;
    const old = new Map<Element, DOMRect>();
    for (const el of root.children) old.set(el, el.getBoundingClientRect());
    return old;
  }
  override componentDidUpdate(
    _prev: Props,
    _state: unknown,
    before?: Positions | null,
  ) {
    const root = this.host.current;
    if (!root || !before) return;
    const elements = [...root.children];
    this.stop();
    const destinations = elements.map((el) => el.getBoundingClientRect());
    elements.forEach((el, i) => {
      const old = before.get(el),
        next = destinations[i]!;
      const x = old ? old.left - next.left : 0,
        y = old ? old.top - next.top : 0;
      if (old && Math.abs(x) + Math.abs(y) < 1) return;
      const frames = old
        ? [{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const animation = el.animate(frames, { duration: 180, easing: 'ease' });
      this.moves.set(el, animation);
      animation.onfinish = () => {
        if (this.moves.get(el) === animation) this.moves.delete(el);
      };
    });
  }
  private stop() {
    this.moves.forEach((animation) => animation.cancel());
    this.moves.clear();
  }
  override componentWillUnmount() {
    this.stop();
  }
  override render() {
    const { tag = 'div', ...attrs } = this.props;
    return createElement(tag, { ...attrs, ref: this.host });
  }
}
