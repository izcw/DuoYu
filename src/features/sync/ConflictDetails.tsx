import { memo, useMemo } from 'react';
import type { Change, Entity, Row } from './model';
import './ConflictDetails.css';

export const DETAILS_PER_PAGE = 3;

const labels: Record<string, string> = {
  libraryPages: '收藏页',
  libraryItems: '图标',
  workspaceSpaces: '工作区',
  tabCollections: '集合',
  savedTabs: '标签页',
  memoPages: '便签分组',
  memos: '便签',
  shortcuts: '快捷轮盘',
  shortcutItems: '快捷方式',
  wallpapers: '壁纸',
  preferences: '设置',
};
const preferences: Record<string, string> = {
  dockOrder: 'Dock 顺序',
  wallpaperMode: '壁纸模式',
  wallpaperSelection: '壁纸选择',
  glassMode: '玻璃效果',
  searchEngine: '搜索引擎',
  wallpaperResumeDesktop: '上次使用的桌面',
};
function summary(change: Change, row?: Row) {
  const label = labels[change.table] || '项目';
  const name = (r?: Row | null) => String(r?.name || r?.title || '').trim();
  if (!row)
    return {
      title: name(change.base) || name(change.value) || label,
      detail: '此版本没有此项',
    };
  if (change.table === 'preferences') {
    const id = change.id;
    const value = row.value;
    const title =
      preferences[id] ??
      (id.startsWith('layout:')
        ? '图标布局'
        : id.startsWith('wallpaper') || id.startsWith('savedWallpaper:')
          ? '桌面壁纸'
          : '设置');
    const detail = Array.isArray(value)
      ? value.length + ' 项'
      : (['glassMode', 'wallpaperMode', 'searchEngine'].includes(id) ||
            id.startsWith('layout:')) &&
          typeof value === 'string'
        ? value
        : label;
    return { title, detail };
  }
  const title = name(row) || label;
  const parts: string[] = [];
  if (typeof row.url === 'string' && row.url) {
    try {
      // Show the destination without printing credentials, query values
      // or fragments in the comparison. Never turn a preview into a link.
      const url = new URL(row.url);
      if (['https:', 'http:'].includes(url.protocol))
        parts.push(
          url.origin +
            (url.pathname === '/' ? '' : url.pathname) +
            (url.search || url.hash ? '…' : ''),
        );
    } catch {
      /* Legacy records can have no usable destination. */
    }
  }
  if (Number.isInteger(row.gridX) && Number.isInteger(row.gridY) && !row.parent)
    parts.push('第 ' + (row.gridY + 1) + ' 行 ' + (row.gridX + 1) + ' 列');
  if (row.kind === 'widget' && row.width && row.height)
    parts.push(row.width + ' × ' + row.height);
  if (Number.isInteger(row.position))
    parts.push('第 ' + (row.position + 1) + ' 项');
  if (row.starred) parts.push('已标记');
  return { title, detail: parts.join(' · ') || label };
}

type Props = { entities: Entity[]; changes: Change[]; start: number };
export default memo(function ConflictDetails({
  entities,
  changes,
  start,
}: Props) {
  const byKey = useMemo(
    () => new Map(entities.map((e) => [e.table + ':' + e.id, e.payload])),
    [entities],
  );
  if (!changes.length) return null;
  return (
    <ol
      start={start + 1}
      aria-label="此版本涉及的项目"
      className="conflict-details"
    >
      {changes.slice(start, start + DETAILS_PER_PAGE).map((change) => {
        const key = change.table + ':' + change.id;
        const { title, detail } = summary(change, byKey.get(key));
        return (
          <li key={key}>
            <strong dir="auto">{title}</strong>
            <span dir="auto">{detail}</span>
          </li>
        );
      })}
    </ol>
  );
});
