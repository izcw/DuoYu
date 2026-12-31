import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import './WorkspaceFavicon.css';
import { tintImage } from '../../shared/image-tint';
import { limitIconText } from '../../shared/icon-text';
import { iconForeground } from '../../shared/icon-material';
import TextIcon from '../../shared/components/base/TextIcon';
import { assetObjectUrl } from '../sync/assets';
import { browser } from 'wxt/browser';
import { automaticIcon } from '../library/auto-icon';

type Props = {
  className?: string;
  style?: React.CSSProperties;
  src?: string;
  title: string;
  pageUrl?: string;
  refreshKey?: number;
  pictureFilter?: string;
};
export default function WorkspaceFavicon(props: Props) {
  useSignals();
  const srcInput = useInput(props.src);
  const titleInput = useInput(props.title);
  const pageUrlInput = useInput(props.pageUrl);
  const refreshKeyInput = useInput(props.refreshKey);
  const pictureFilterInput = useInput(props.pictureFilter);
  const appearance = useComputed(() => {
    try {
      return srcInput.value?.startsWith('duoyu-icon:')
        ? JSON.parse(srcInput.value.slice(11))
        : null;
    } catch {
      return null;
    }
  });
  const iconText = useComputed(() =>
    limitIconText(appearance.value?.text || titleInput.value || '↗'),
  );
  const root = useElement<HTMLElement>();
  useLayoutEffect(() => {
    const surface = root.value?.closest<HTMLElement>('.cell-icon');
    const icon = appearance.value;
    if (!surface || !icon) return;
    if (typeof icon.color === 'string' && /^#[0-9a-f]{6}$/i.test(icon.color)) {
      surface.style.setProperty('--icon-hover-fill', icon.color);
    }
    surface.dataset.material = icon.material === 'fill' ? 'fill' : 'glass';
    surface.dataset.transparent = String(!icon.color);
    surface.style.setProperty(
      '--icon-padding',
      `${Math.max(0, Math.min(8, Number(icon.padding ?? 4) || 0))}px`,
    );
    surface.style.setProperty(
      '--icon-foreground',
      iconForeground(icon.material, icon.color),
    );
    return () => {
      surface.style.removeProperty('--icon-hover-fill');
      surface.style.removeProperty('--icon-foreground');
      surface.style.removeProperty('--icon-padding');
      delete surface.dataset.transparent;
      delete surface.dataset.material;
    };
  }, [appearance.value, root]);
  const customFailed = useSignal(false);
  const pageAddress = useComputed(() => {
    if (!pageUrlInput.value) return null;
    try {
      const url = new URL(pageUrlInput.value);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
    } catch {
      return null;
    }
  });
  const failed = useSignal(false);
  const hdFailed = useSignal(false);
  const discoveredIcon = useSignal('');
  useChange(
    [pageAddress.value?.href, refreshKeyInput.value, srcInput.value] as const,
    async ([url, refresh], _, cleanup) => {
      let current = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      cleanup(() => {
        clearTimeout(timer);
        current = false;
      });
      discoveredIcon.value = '';
      if (
        !url ||
        (appearance.value && appearance.value.mode !== 'auto') ||
        (!appearance.value && srcInput.value)
      )
        return;
      timer = setTimeout(async () => {
        const icon = await automaticIcon(url, refresh);
        if (current) discoveredIcon.value = icon;
      }, 450);
    },
    { immediate: true },
  );
  const assetReference = useComputed(() =>
    appearance.value?.mode === 'upload'
      ? appearance.value.image
      : srcInput.value,
  );
  const assetUrl = useSignal('');
  const assetRequest = useRef(0);
  const lastAsset = useRef('');
  async function loadAsset() {
    const reference = assetReference.value;
    const request = ++assetRequest.current;
    if (reference !== lastAsset.current) {
      assetUrl.value = '';
      lastAsset.current = reference || '';
    }
    if (typeof reference !== 'string' || !reference.startsWith('duoyu-asset:'))
      return;
    try {
      const url = await assetObjectUrl(reference);
      if (request === assetRequest.current) assetUrl.value = url;
    } catch {
      /* Keep the normal fallback; metadata sync must not depend on this image. */
    }
  }
  useChange(
    assetReference.value,
    (reference, _, cleanup) => {
      void loadAsset();
      if (
        typeof reference !== 'string' ||
        !reference.startsWith('duoyu-asset:')
      )
        return;
      window.addEventListener('duoyu-assets-retry', loadAsset);
      cleanup(() => {
        assetRequest.current++;
        window.removeEventListener('duoyu-assets-retry', loadAsset);
      });
    },
    { immediate: true },
  );
  const source = useComputed(() => {
    if (assetUrl.value) return assetUrl.value;
    const value = appearance.value
      ? appearance.value.mode === 'upload'
        ? appearance.value.image
        : ''
      : srcInput.value || '';
    if (
      !customFailed.value &&
      /^(https?:\/\/|data:image\/|\/(?:images|icons)\/)/i.test(value) &&
      value.length < 200000
    )
      return value;
    if (pageAddress.value) {
      const host = pageAddress.value.hostname;
      if (
        !hdFailed.value &&
        (host === 'douyin.com' || host.endsWith('.douyin.com'))
      )
        return '/images/douyin-hd.png';
      if (discoveredIcon.value) return discoveredIcon.value;
      const url = new URL('/_favicon/', browser.runtime.getURL('/'));
      url.searchParams.set('pageUrl', pageAddress.value.href);
      url.searchParams.set('size', '128');
      if (refreshKeyInput.value)
        url.searchParams.set('refresh', String(refreshKeyInput.value));
      return url.href;
    }
    return '';
  });
  useChange([srcInput.value, pageUrlInput.value], () => {
    hdFailed.value = false;
    customFailed.value = false;
    failed.value = false;
  });
  useChange(source.value, () => {
    failed.value = false;
  });
  const pictureTint = useComputed(
    () => pictureFilterInput.value ?? appearance.value?.pictureFilter ?? '',
  );
  const filteredSource = useSignal('');
  const filterRequest = useRef(0);
  useChange(
    [source.value, pictureTint.value] as const,
    async ([url, color]) => {
      const request = ++filterRequest.current;
      filteredSource.value = '';
      if (!url || !color) return;
      try {
        const result = await tintImage(url, color);
        if (request === filterRequest.current) filteredSource.value = result;
      } catch {
        // Unreadable or cross-origin images retain their original appearance.
      }
    },
    { immediate: true },
  );
  useLayoutEffect(
    () => () => {
      filterRequest.current++;
    },
    [],
  );
  function onError() {
    if (discoveredIcon.value && source.value === discoveredIcon.value) {
      discoveredIcon.value = '';
      return;
    }
    if (source.value === '/images/douyin-hd.png') {
      hdFailed.value = true;
      return;
    }
    if (
      pageUrlInput.value &&
      !customFailed.value &&
      source.value === srcInput.value
    )
      customFailed.value = true;
    else failed.value = true;
  }
  return (
    <span
      aria-hidden="true"
      ref={root.attach}
      className={'workspace-favicon ' + (props.className || '')}
      style={props.style}
    >
      {appearance.value?.mode === 'text' ? (
        <TextIcon text={iconText.value} />
      ) : source.value && !failed.value ? (
        <img
          src={filteredSource.value || source.value}
          alt=""
          draggable="false"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={onError}
        />
      ) : (
        <span>{props.title.trim().slice(0, 1).toUpperCase() || '↗'}</span>
      )}
    </span>
  );
}
