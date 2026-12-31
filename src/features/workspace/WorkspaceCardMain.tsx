import { useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import WorkspaceFavicon from './WorkspaceFavicon';
import { hostname, webUrl } from './collections';

type Props = {
  title: string;
  url: string;
  icon?: string;
  readonly?: boolean;
  openUrls?: ReadonlySet<string>;
  onOpen?: () => void;
  checkbox?: React.ReactNode;
  children?: React.ReactNode;
};
export default function WorkspaceCardMain(props: Props) {
  useSignals();
  const urlInput = useInput(props.url);
  const href = useComputed(() => webUrl(urlInput.value));
  const CardTitle = props.readonly ? 'span' : 'button';
  return (
    <div className="workspace-card-main">
      <span className="workspace-icon-slot">
        <WorkspaceFavicon
          src={props.icon}
          pageUrl={props.url}
          title={props.title}
        />
        {props.checkbox}
      </span>
      <CardTitle
        title={props.url}
        className="workspace-link glass-control"
        onClick={() => {
          props.onOpen?.();
        }}
      >
        <span>
          <strong>{props.title}</strong>
          <small>{hostname(props.url)}</small>
        </span>
      </CardTitle>
      {props.children}
      {href.value && props.openUrls?.has(href.value) ? (
        <span
          role="img"
          aria-label="此链接已打开"
          className="workspace-open-dot"
        />
      ) : null}
    </div>
  );
}
