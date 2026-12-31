import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './ConflictDesktopPreview.css';
import WorkspaceCardMain from '../workspace/WorkspaceCardMain';
import '../workspace/workspace.css';
import {
  collectionColor,
  collectionColors,
} from '../../shared/collection-colors';
import LibraryGrid from '../library/LibraryGrid';
import WallpaperSurface from '../wallpaper/WallpaperSurface';
import { getDailyWallpaperUrl } from '../wallpaper/wallpaper';
import { assetObjectUrl } from './assets';
import { previewItems, previewPreference } from './conflict-preview';
import type { Entity } from './model';
import {
  HOME_GRID_ROWS,
  LIBRARY_GRID_ROWS,
  DESKTOP_GRID_COLUMNS,
  DESKTOP_GRID_CELL_WIDTH,
  DESKTOP_GRID_CELL_HEIGHT,
} from '../library/grid-config';

type Props = {
  entities: Entity[];
  view: string;
  highlightIds?: string[];
  highlightRegion?: boolean;
};
export default memo(ConflictDesktopPreview);
function ConflictDesktopPreview(props: Props) {
  useSignals();
  const viewInput = useInput(props.view);
  const entitiesInput = useInput(props.entities);
  const highlighted = useMemo(
    () => new Set(props.highlightIds),
    [props.highlightIds],
  );
  const workspace = useComputed(() => /^(space|tabs):/.test(viewInput.value));
  const groups = useComputed(() => {
    const tabs = viewInput.value.startsWith('tabs:'),
      id = viewInput.value.slice(viewInput.value.indexOf(':') + 1);
    const entities = entitiesInput.value.filter((e) => !e.deleted);
    const ordered = (a: Entity, b: Entity) =>
      Number(a.payload.position || 0) - Number(b.payload.position || 0) ||
      a.id.localeCompare(b.id);
    const tabsByGroup = new Map<string, Entity[]>();
    for (const e of entities)
      if (e.table === 'savedTabs') {
        const rows = tabsByGroup.get(e.payload.collectionId);
        if (rows) rows.push(e);
        else tabsByGroup.set(e.payload.collectionId, [e]);
      }
    return entities
      .filter(
        (e) =>
          e.table === 'tabCollections' &&
          (tabs ? e.id === id : (e.payload.spaceId || '') === id),
      )
      .sort(ordered)
      .map((group) => ({
        ...group,
        tabs: (tabsByGroup.get(group.id) ?? []).sort(ordered),
      }));
  });
  const content = useComputed(() =>
    previewItems(entitiesInput.value, viewInput.value),
  );
  const viewport = useElement<HTMLElement>();
  // Fit the read-only desktop grid, including the preview-grid insets.
  // A portrait window's aspect ratio would push the home row off screen.
  const desktopWidth = DESKTOP_GRID_COLUMNS * DESKTOP_GRID_CELL_WIDTH + 36;
  const home = useComputed(() => viewInput.value === 'page:home');
  const desktopHeight = useComputed(
    () =>
      (home.value ? HOME_GRID_ROWS : LIBRARY_GRID_ROWS) *
        DESKTOP_GRID_CELL_HEIGHT +
      48,
  );
  const scale = useSignal(0);
  const observer = useRef<ResizeObserver>(undefined);
  function measure() {
    scale.value = (viewport.value?.clientWidth || 0) / desktopWidth;
  }
  useLayoutEffect(() => {
    observer.current = new ResizeObserver(measure);
    observer.current.observe(viewport.value!);
    measure();
  }, []);
  const source = useSignal(''),
    loaded = useSignal(false),
    error = useSignal('');
  const request = useRef(0);
  const ownedUrl = useRef('');
  const material = useComputed(
    () =>
      previewPreference(entitiesInput.value, 'glassMode') ||
      document.documentElement.dataset.glassMode ||
      'real',
  );
  useChange(
    [
      entitiesInput.value,
      previewPreference(entitiesInput.value, 'wallpaperMode'),
    ],
    async () => {
      const id = ++request.current;
      error.value = '';
      let next = '',
        own = '';
      try {
        const wallpaper = entitiesInput.value.find(
          (e) => e.table === 'wallpapers' && e.id === 'daily',
        )?.payload;
        const mode = previewPreference(entitiesInput.value, 'wallpaperMode');
        if (wallpaper && mode !== 'daily') {
          const asset = wallpaper.asset ?? wallpaper.blob;
          if (asset instanceof Blob) {
            own = URL.createObjectURL(asset);
            next = own;
          } else if (
            typeof asset === 'string' &&
            asset.startsWith('duoyu-asset:')
          )
            next = await assetObjectUrl(asset);
          else if (typeof asset === 'string' && asset.startsWith('data:image/'))
            next = asset;
          else throw Error('壁纸资源暂不可用');
        } else if (mode === 'daily') next = getDailyWallpaperUrl();
        else
          next =
            document.querySelector<HTMLImageElement>(
              '.wallpaper:not(.wallpaper-contained) > img.loaded',
            )?.src || getDailyWallpaperUrl();
        if (id !== request.current) {
          if (own) URL.revokeObjectURL(own);
          return;
        }
        if (ownedUrl.current) URL.revokeObjectURL(ownedUrl.current);
        ownedUrl.current = own;
        if (source.value !== next) loaded.value = false;
        source.value = next;
      } catch (e) {
        if (id === request.current) {
          source.value = '';
          error.value = e instanceof Error ? e.message : '壁纸加载失败';
        }
      }
    },
    { immediate: true },
  );
  useLayoutEffect(
    () => () => {
      observer.current?.disconnect();
      request.current++;
      if (ownedUrl.current) URL.revokeObjectURL(ownedUrl.current);
    },
    [],
  );
  return (
    <>
      <div
        ref={viewport.attach}
        className="preview-viewport"
        style={{
          aspectRatio: desktopWidth + ' / ' + desktopHeight.value,
        }}
      >
        <div
          data-glass-mode={material.value}
          className={clsx('preview-desktop glass-material-scope', {
            'conflict-region': props.highlightRegion,
          })}
          style={{
            width: desktopWidth + 'px',
            height: desktopHeight.value + 'px',
            transform: 'scale(' + scale.value + ')',
          }}
        >
          <WallpaperSurface
            contained
            source={source.value}
            loaded={loaded.value}
            onLoad={() => {
              loaded.value = true;
            }}
            onError={() => {
              error.value = '壁纸预览加载失败';
            }}
          />
          {!home.value ? (
            <div className="preview-focus glass-focus-layer" />
          ) : null}
          {workspace.value ? (
            <section className="workspace-board workspace-preview">
              {groups.value.map((group) => (
                <article key={group.id} className="workspace-collection">
                  <header className="workspace-collection-heading">
                    <strong
                      className="workspace-collection-name"
                      style={{
                        color:
                          collectionColors[
                            collectionColor(group.payload.color)
                          ][1],
                      }}
                    >
                      {group.payload.name}
                    </strong>
                  </header>
                  <div className="workspace-saved-tabs">
                    {group.tabs.map((tab) => (
                      <div
                        key={tab.id}
                        className={clsx('workspace-saved-tab glass-surface', {
                          'conflict-region': highlighted.has(tab.id),
                        })}
                      >
                        <WorkspaceCardMain
                          readonly
                          title={
                            tab.payload.title || tab.payload.url || '标签页'
                          }
                          url={tab.payload.url || ''}
                          icon={tab.payload.icon}
                        >
                          {tab.payload.starred ? (
                            <span aria-label="已标记">★</span>
                          ) : null}
                        </WorkspaceCardMain>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          ) : (
            <div
              className={clsx('preview-grid', {
                'preview-folder glass-surface':
                  props.view.startsWith('folder:'),
              })}
            >
              <LibraryGrid
                key={props.view}
                preview
                highlightIds={props.highlightIds}
                items={content.value.items}
                all={content.value.all}
                rows={home.value ? HOME_GRID_ROWS : LIBRARY_GRID_ROWS}
                alignment={home.value ? 'end' : 'center'}
                managing={false}
                disabled
              />
            </div>
          )}
          {workspace.value ? (
            !groups.value.length
          ) : !content.value.items.length ? (
            <span className="preview-empty">此版本在这里没有项目</span>
          ) : null}
        </div>
      </div>
      {error.value ? (
        <p role="status" className="preview-warning">
          {error.value}
        </p>
      ) : null}
    </>
  );
}
