import { Activity, useLayoutEffect } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './DesktopTools.css';
import { accountEdit } from '../auth/edit-access';
import type { WidgetSize } from '../../shared/storage/database';
import WallpaperDownloadProgress from '../wallpaper/WallpaperDownloadProgress';
import type { WallpaperProgress } from '../wallpaper/download-wallpaper';
import WallpaperSelectionMark from '../wallpaper/WallpaperSelectionMark';
import { useWallpaperSelection } from '../wallpaper/useWallpaperSelection';
import { liveQuery } from 'dexie';
import { openWebTab } from '../../shared/open-web-tab';
import DialogLayout from '../../shared/components/base/DialogLayout';
import CloudCatalog from './CloudCatalog';
import MyWallpapers from '../wallpaper/MyWallpapers';
import BingWallpaperGallery from '../wallpaper/BingWallpaperGallery';
import './store-cards.css';
import BaseDialog from '../../shared/components/base/BaseDialog';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';
import { database, type LibraryItem } from '../../shared/storage/database';
import { getDailyWallpaperUrl } from '../wallpaper/wallpaper';
import { selectDailyWallpaper } from '../wallpaper/wallpaper-cache';

type Props = {
  tool: '' | 'widgets' | 'wallpaper' | 'search';
  automatic: boolean;
  error?: string;
  onClose?: () => void;
  onAdd?: (kind: 'calendar' | 'weather' | 'note', size?: WidgetSize) => void;
  onFolder?: () => void;
  onLayout?: (value: boolean) => void;
};
export default function DesktopTools(props: Props) {
  useSignals();
  const toolInput = useInput(props.tool);
  const selectedWallpaper = useWallpaperSelection();
  const title = useComputed(
    () =>
      ({
        widgets: '组件商店',
        wallpaper: '壁纸商店',
        search: '图标搜索',
      })[toolInput.value || 'search'],
  );
  const widgets = [
    { kind: 'calendar', icon: '▦', name: '日历', description: '查看本月日期' },
    {
      kind: 'weather',
      icon: '☀',
      name: '天气',
      description: '示例天气，暂未接入实时数据',
    },
    { kind: 'note', icon: '✎', name: '便签', description: '随手记下想法' },
  ] as const;
  const widgetCategory = useSignal('all');
  const wallpaperCategory = useSignal('daily');
  const todayWallpaper = useSignal(getDailyWallpaperUrl());
  const todayFailed = useSignal(false);
  const store = useComputed(
    () => toolInput.value === 'widgets' || toolInput.value === 'wallpaper',
  );
  const filteredWidgets = useComputed(() =>
    widgets.filter(
      (widget) =>
        widgetCategory.value === 'all' ||
        (widgetCategory.value === 'daily'
          ? widget.kind !== 'note'
          : widget.kind === 'note'),
    ),
  );
  const busy = useSignal(false);
  const progress = useSignal<WallpaperProgress>();
  const message = useSignal('');
  const query = useSignal('');
  const items = useSignal<LibraryItem[]>([]);
  useLayoutEffect(() => {
    if (props.tool !== 'search') return;
    const subscription = liveQuery(() =>
      database.libraryItems.toArray(),
    ).subscribe((value) => (items.value = value));
    return () => subscription.unsubscribe();
  }, [props.tool]);
  const results = useComputed(() =>
    items.value.filter((item) =>
      (item.name + ' ' + item.url)
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
    ),
  );
  useChange(toolInput.value, async () => {
    message.value = '';
    query.value = '';
    widgetCategory.value = 'all';
    wallpaperCategory.value = 'daily';
    todayWallpaper.value = getDailyWallpaperUrl();
    todayFailed.value = false;
  });
  async function run(action: () => Promise<unknown>) {
    if (busy.value) return;
    busy.value = true;
    message.value = '';
    try {
      await action();
    } catch (error) {
      message.value =
        error instanceof Error ? error.message : '操作失败，请重试';
    } finally {
      busy.value = false;
    }
  }
  async function daily() {
    progress.value = undefined;
    await selectDailyWallpaper((value) => (progress.value = value));
    message.value = '';
  }
  const selected = useSignal<LibraryItem>();
  useChange(toolInput.value, () => {
    selected.value = undefined;
  });
  async function open(item: LibraryItem) {
    if (item.kind === 'link') await run(() => openWebTab(item.url));
    else selected.value = item;
  }
  return (
    <BaseDialog
      open={!!props.tool}
      title={title.value}
      width={store.value ? 1160 : undefined}
      height={store.value ? 760 : undefined}
      solid
      closeButton
      onOpenChange={() => {
        props.onClose?.();
      }}
    >
      <div className={clsx('desktop-tools', { 'store-tools': store.value })}>
        {props.tool === 'widgets' ? (
          <DialogLayout
            value={widgetCategory.value}
            menus={[
              { id: 'all', name: '全部组件' },
              { id: 'daily', name: '日常生活' },
              { id: 'tools', name: '效率工具' },
              { id: 'cloud', name: '已发布组件' },
              { id: 'templates', name: '页面模板' },
            ]}
            onValueChange={(next) => {
              widgetCategory.value = next;
            }}
          >
            {widgetCategory.value === 'cloud' ||
            widgetCategory.value === 'templates' ? (
              <CloudCatalog
                kind={
                  widgetCategory.value === 'cloud' ? 'widgets' : 'templates'
                }
                onAdd={(kind, size) => props.onAdd?.(kind, size)}
              />
            ) : (
              <div className="store-card-grid widget-card-grid">
                {filteredWidgets.value.map((widget) => (
                  <button
                    key={widget.kind}
                    title={widget.description}
                    {...accountEdit}
                    className="store-card store-widget-card"
                    onClick={() => {
                      props.onAdd?.(widget.kind);
                    }}
                  >
                    <span className="tool-symbol">{widget.icon}</span>
                    <strong>{widget.name}</strong>
                  </button>
                ))}
                {widgetCategory.value !== 'daily' ? (
                  <button
                    {...accountEdit}
                    className="store-card store-widget-card"
                    onClick={() => {
                      props.onFolder?.();
                    }}
                  >
                    <span className="tool-symbol">▣</span>
                    <strong>新建文件夹</strong>
                  </button>
                ) : null}
              </div>
            )}
          </DialogLayout>
        ) : null}
        {props.tool === 'wallpaper' ? (
          <DialogLayout
            value={wallpaperCategory.value}
            menus={[
              { id: 'daily', name: '每日壁纸', icon: 'Sun' },
              { id: 'bing', name: '必应', icon: 'Picture' },
              { id: 'cloud', name: '精选', icon: 'Star' },
              { id: 'local', name: '我的壁纸', icon: 'Folder' },
            ]}
            onValueChange={(next) => {
              wallpaperCategory.value = next;
            }}
          >
            {wallpaperCategory.value === 'cloud' ? (
              <CloudCatalog kind="wallpapers" />
            ) : null}
            <Activity
              mode={wallpaperCategory.value === 'bing' ? 'visible' : 'hidden'}
            >
              <BingWallpaperGallery />
            </Activity>
            {wallpaperCategory.value === 'daily' ? (
              <div className="store-card-grid wallpaper-card-grid">
                {wallpaperCategory.value === 'daily' ? (
                  <button
                    aria-pressed={selectedWallpaper.value === 'daily'}
                    disabled={busy.value}
                    {...accountEdit}
                    className="store-card wallpaper-card glass-surface"
                    onClick={() => {
                      run(daily);
                    }}
                  >
                    {!todayFailed.value ? (
                      <img
                        src={todayWallpaper.value}
                        alt="今日必应壁纸"
                        referrerPolicy="no-referrer"
                        onError={() => {
                          todayFailed.value = true;
                        }}
                      />
                    ) : (
                      <span className="daily-preview-error">
                        今日预览加载失败
                      </span>
                    )}
                    <WallpaperSelectionMark
                      selected={selectedWallpaper.value === 'daily'}
                    />
                    <span className="wallpaper-caption">
                      <strong>每日壁纸</strong>
                      {busy.value ? (
                        <WallpaperDownloadProgress progress={progress.value} />
                      ) : (
                        <small>每天自动更新</small>
                      )}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {wallpaperCategory.value === 'local' ? <MyWallpapers /> : null}
          </DialogLayout>
        ) : null}
        {props.tool === 'search' ? (
          <>
            <input
              value={query.value}
              aria-label="搜索图标和组件"
              placeholder="搜索网址、文件夹、组件"
              type="search"
              onChange={(event) => {
                query.value = event.target.value;
              }}
            />
            <div className="tool-results">
              {results.value.map((item) => (
                <button
                  key={item.id}
                  className="tool-entry glass-control glass-interactive"
                  onClick={() => {
                    open(item);
                  }}
                >
                  <WorkspaceFavicon
                    src={item.icon}
                    pageUrl={item.url}
                    title={item.name}
                  />
                  <span>
                    {item.name}
                    <small>
                      {item.kind === 'folder'
                        ? '文件夹'
                        : item.kind === 'widget'
                          ? '组件'
                          : item.url}
                    </small>
                  </span>
                </button>
              ))}
              {!results.value.length ? <p>没有找到匹配项目</p> : null}
            </div>
            {selected.value ? (
              <div className="tool-detail">
                <strong>{selected.value.name}</strong>
                {selected.value.kind === 'folder' ? (
                  <>
                    {items.value
                      .filter((i) => i.parent === selected.value?.id)
                      .map((child) => (
                        <button
                          key={child.id}
                          className="tool-entry glass-control glass-interactive"
                          onClick={() => {
                            open(child);
                          }}
                        >
                          {child.name}
                        </button>
                      ))}
                  </>
                ) : (
                  <p>
                    {selected.value.widget === 'note'
                      ? selected.value.text || '这张便签还没有内容'
                      : selected.value.widget === 'calendar'
                        ? new Date().toLocaleDateString()
                        : '天气示例 · 24° 晴'}
                  </p>
                )}
              </div>
            ) : null}
          </>
        ) : null}
        {message.value ? <p role="status">{message.value}</p> : null}
        {props.error ? <p role="alert">{props.error}</p> : null}
      </div>
    </BaseDialog>
  );
}
