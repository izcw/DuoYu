import type { LibraryItem } from '../../shared/storage/database';
import {
  DESKTOP_GRID_COLUMNS,
  itemMaxColumns,
  itemMaxRows,
} from './grid-config';
export function sizeLimits(
  kind: LibraryItem['kind'],
  bounds?: LibraryItem['widgetSize'],
) {
  function limit(value: number | undefined, fallback: number, max: number) {
    return Number.isFinite(value)
      ? Math.min(max, Math.max(1, Math.round(value!)))
      : fallback;
  }
  const cols = itemMaxColumns(kind),
    rows = itemMaxRows(kind);
  const maxWidth = limit(bounds?.maxWidth, cols, cols);
  const maxHeight = limit(bounds?.maxHeight, rows, rows);
  return {
    maxWidth,
    maxHeight,
    minWidth: limit(bounds?.minWidth, 1, maxWidth),
    minHeight: limit(bounds?.minHeight, 1, maxHeight),
  };
}
export function normalizeSize(
  width: number,
  height: number,
  kind: LibraryItem['kind'] = 'folder',
  bounds?: LibraryItem['widgetSize'],
) {
  let w = Math.max(
      1,
      Math.min(
        itemMaxColumns(kind),
        Math.round(Number.isFinite(width) ? width : 1),
      ),
    ),
    h = Math.max(
      1,
      Math.min(
        itemMaxRows(kind),
        Math.round(Number.isFinite(height) ? height : 1),
      ),
    );
  if (bounds) {
    const limits = sizeLimits(kind, bounds);
    return {
      width: Math.min(limits.maxWidth, Math.max(limits.minWidth, w)),
      height: Math.min(limits.maxHeight, Math.max(limits.minHeight, h)),
    };
  }
  if (kind !== 'link' && w * h < 3) {
    if (h > w) h = 3;
    else w = 3;
  }
  return { width: w, height: h };
}
export function layoutLibraryItems(
  source: LibraryItem[],
  rows: number,
  priority: ReadonlySet<string> = new Set(),
) {
  const items: { item: LibraryItem; x: number; y: number }[] = [],
    occupied = new Uint8Array(DESKTOP_GRID_COLUMNS * rows);
  let overflow = 0;
  const positioned = (item: LibraryItem) =>
    item.gridX != null && item.gridY != null;
  const ordered = [...source].sort(
    (a, b) =>
      Number(positioned(b) && priority.has(b.id)) -
        Number(positioned(a) && priority.has(a.id)) ||
      Number(positioned(b)) - Number(positioned(a)),
  );
  for (const item of ordered) {
    const { width: w, height: h } = normalizeSize(
      item.width || (item.kind === 'link' ? 1 : 3),
      Math.min(item.height || 1, rows),
      item.kind,
      item.widgetSize,
    );
    const fits = (x: number, y: number) => {
      if (x < 0 || y < 0 || x + w > DESKTOP_GRID_COLUMNS || y + h > rows)
        return false;
      for (let dy = 0; dy < h; dy++) {
        const start = (y + dy) * DESKTOP_GRID_COLUMNS + x;
        for (let dx = 0; dx < w; dx++) if (occupied[start + dx]) return false;
      }
      return true;
    };
    let x = !Number.isFinite(item.gridX)
        ? -1
        : Math.min(Math.round(item.gridX!), DESKTOP_GRID_COLUMNS - w),
      y = !Number.isFinite(item.gridY)
        ? -1
        : Math.min(Math.round(item.gridY!), rows - h);
    if (!fits(x, y)) {
      let slot = 0;
      while (
        slot < occupied.length &&
        !fits(
          slot % DESKTOP_GRID_COLUMNS,
          Math.floor(slot / DESKTOP_GRID_COLUMNS),
        )
      )
        slot++;
      if (slot === occupied.length) {
        overflow++;
        continue;
      }
      x = slot % DESKTOP_GRID_COLUMNS;
      y = Math.floor(slot / DESKTOP_GRID_COLUMNS);
    }
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++)
        occupied[(y + dy) * DESKTOP_GRID_COLUMNS + x + dx] = 1;
    items.push({ item, x, y });
  }
  return { items, overflow };
}
