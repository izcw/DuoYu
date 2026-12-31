import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './ConflictCenter.css';
import { liveQuery } from 'dexie';
import { ActionButton } from '../../shared/components/base/Actions';
import PageIcon from '../../shared/components/base/PageIcon';
import BaseDialog from '../../shared/components/base/BaseDialog';
import { database } from '../../shared/storage/database';
import type { SyncConflict } from './capture';
import type { Entity } from './model';
import {
  conflictChanges,
  conflictReasons,
  discardConflicts,
  retryConflict,
} from './conflicts';
import { formatSyncTime, syncNow, refreshConflictPreview } from './client';
import ConflictDetails, { DETAILS_PER_PAGE } from './ConflictDetails';
import ConflictDesktopPreview from './ConflictDesktopPreview';
import {
  groupPreviewMenus,
  previewVersion,
  previewPages,
  previewConflictViews,
  prepareLocalPreview,
  previewResolutionChanges,
} from './conflict-preview';

type Props = { open: boolean; onOpenChange: (next: boolean) => void };
export default function ConflictCenter(props: Props) {
  useSignals();
  const open = useInput(props.open);
  const records = useSignal<SyncConflict[]>([]),
    shadow = useSignal<Entity[]>([]),
    selected = useSignal(''),
    busy = useSignal(false),
    latestReady = useSignal(false),
    error = useSignal(''),
    message = useSignal('');
  const subscription =
    useRef<ReturnType<ReturnType<typeof liveQuery>['subscribe']>>(undefined);
  useLayoutEffect(() => {
    subscription.current = liveQuery(async () => ({
      records: await database.syncConflicts
        .orderBy('createdAt')
        .reverse()
        .toArray(),
      shadow: await database.syncShadow.toArray(),
    })).subscribe((value) => {
      records.value = value.records.filter((r) => !r.resolvedAt);
      shadow.value = value.shadow.map((e) => ({
        table: e.table,
        id: e.entityId,
        payload: e.payload as Record<string, any>,
        revision: e.revision,
        deleted: e.deleted,
      }));
    });

    return () => {
      subscription.current?.unsubscribe();
    };
  }, []);
  const groups = useComputed(() =>
    groupPreviewMenus(records.value, conflictChanges, shadow.value),
  );
  useChange(
    groups.value,
    (value) => {
      if (!value.some((group) => group.id === selected.value))
        selected.value = value[0]?.id || '';
    },
    { immediate: true },
  );
  const current = useComputed(() =>
    groups.value.find((group) => group.id === selected.value),
  );
  const changes = useComputed(() => current.value?.changes ?? []);
  const offset = useSignal(0);
  const detailStart = useComputed(() =>
    offset.value < changes.value.length ? offset.value : 0,
  );
  useChange(selected.value, () => {
    offset.value = 0;
  });
  const reasons = useComputed(() => [
    ...new Set(
      current.value?.records.map(
        (record) => conflictReasons[record.reason] || record.reason,
      ) ?? [],
    ),
  ]);
  const resolving = useComputed(() =>
    current.value?.records.some((record) => record.state === 'resolving'),
  );
  const localLayout = useComputed(() =>
    prepareLocalPreview(shadow.value, changes.value),
  );
  const local = useComputed(() => localLayout.value.entities),
    cloud = useComputed(() =>
      previewVersion(shadow.value, changes.value, false),
    );
  const views = useComputed(() =>
    previewConflictViews(changes.value, [local.value, cloud.value]),
  );
  const chosenView = useSignal('');
  useChange(selected.value, () => {
    chosenView.value = '';
  });
  const view = useComputed(() =>
    views.value.includes(chosenView.value)
      ? chosenView.value
      : (views.value[0] ?? ''),
  );
  const highlightedIds = useComputed(() =>
    changes.value.flatMap((c) => [
      c.id,
      ...(c.table === 'tabCollections' ? ['preview-group-' + c.id] : []),
      ...(c.table === 'savedTabs'
        ? [c.value?.collectionId, c.base?.collectionId]
            .filter(Boolean)
            .map((id) => 'preview-group-' + id)
        : []),
    ]),
  );
  useChange(selected.value, () => {
    message.value = '';
  });
  const pageIcons = useComputed(() => {
    const icons = new Map<string, string>();
    for (const entry of shadow.value)
      if (
        !entry.deleted &&
        entry.table === 'libraryPages' &&
        entry.payload.icon
      )
        icons.set(entry.id, entry.payload.icon);
    for (const group of groups.value)
      for (const change of group.changes)
        if (change.table === 'libraryPages' && change.value?.icon)
          icons.set(change.id, change.value.icon);
    return icons;
  });
  const pageNames = useComputed(
    () =>
      new Map(
        previewPages([local.value, cloud.value]).map((p) => [p.id, p.name]),
      ),
  );
  const versionNames = useComputed(() => ({
    local:
      previewPages([local.value]).find((p) => p.id === view.value)?.name ||
      '此版本没有该区域',
    cloud:
      previewPages([cloud.value]).find((p) => p.id === view.value)?.name ||
      '此版本没有该区域',
  }));
  const highlighted = useComputed(() => new Set(highlightedIds.value));
  function menuIcon(menu: string) {
    if (menu.startsWith('memo:')) return 'Notes';
    if (menu === 'page:home') return 'Home';
    if (menu === 'page:__dock') return 'Computer';
    const id = menu.slice(menu.indexOf(':') + 1);
    return pageIcons.value.get(id) || 'Bookmark';
  }
  function memoPreview(entities: Entity[]) {
    return entities.filter(
      (e) =>
        !e.deleted &&
        ((e.table === 'memoPages' && view.value === 'memo:' + e.id) ||
          (e.table === 'memos' &&
            view.value === 'memo:' + (e.payload.pageId || 'wall'))) &&
        highlighted.value.has(e.id),
    );
  }
  const memoVersions = useComputed(() => ({
    local: memoPreview(local.value),
    cloud: memoPreview(cloud.value),
  }));
  useChange(
    open.value,
    async (value) => {
      latestReady.value = false;
      if (value) await refreshLatest();
    },
    { immediate: true },
  );
  async function readLatest(remote = true) {
    if (remote) {
      latestReady.value = false;
      await refreshConflictPreview();
    }
    // Read both together: liveQuery notifications can arrive after the refresh promise.
    const [entries, conflicts] = await Promise.all([
      database.syncShadow.toArray(),
      database.syncConflicts.orderBy('createdAt').reverse().toArray(),
    ]);
    shadow.value = entries.map((e) => ({
      table: e.table,
      id: e.entityId,
      payload: e.payload as Record<string, any>,
      revision: e.revision,
      deleted: e.deleted,
    }));
    records.value = conflicts.filter((record) => !record.resolvedAt);
    await afterLayout();
    latestReady.value = true;
  }
  async function refreshLatest() {
    if (busy.value) return;
    await run(() => readLatest(), '预览已更新，请选择要应用的版本。');
  }
  async function run(
    action: () => Promise<unknown>,
    success = '所选版本已应用。',
  ) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    message.value = '';
    try {
      await action();
      message.value = success;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '处理失败';
    } finally {
      busy.value = false;
    }
  }
  async function apply(side: 'local' | 'cloud') {
    if (side === 'local' && localLayout.value.overflow) return;
    const group = current.value;
    if (!group || busy.value) return;
    const chosenIds = new Set(group.records.map((record) => record.id));
    await run(async () => {
      if (!latestReady.value) await readLatest();
      const remaining = records.value.filter((record) =>
        chosenIds.has(record.id),
      );
      if (!remaining.length) {
        // Already resolved by another device or an administrator during refresh.
        return;
      }
      const refreshed = groups.value.find((candidate) =>
        candidate.records.some((record) => chosenIds.has(record.id)),
      );
      if (
        !refreshed ||
        refreshed.id !== group.id ||
        refreshed.records.length !== remaining.length ||
        refreshed.records.some((record) => !chosenIds.has(record.id))
      )
        throw Error('刷新后冲突分组已变化，请查看更新后的预览并重新选择');
      if (
        refreshed.records.some((record) => record.state === 'resolving') &&
        side === 'local'
      ) {
        await syncNow();
        await refreshConflictPreview();
        const pending = await database.syncOutbox.toArray();
        if (
          pending.some((op) =>
            group.records.some((record) => record.id === op.resolutionOf),
          )
        )
          throw Error('上次选择仍在待上传队列，请检查云同步状态后重试');
        return;
      }
      const members = [...remaining].reverse();
      const map = new Map(
        shadow.value.map((e) => [e.table + ':' + e.id, e.revision]),
      );
      let resolved = refreshed.changes;
      if (side === 'local') {
        const layout = prepareLocalPreview(shadow.value, resolved);
        if (layout.overflow)
          throw Error('刷新后的桌面空间不足，请重新查看预览');
        resolved = previewResolutionChanges(
          shadow.value,
          resolved,
          layout.entities,
        );
      }
      const expected = Object.fromEntries(
        resolved.map((c) => [
          c.table + ':' + c.id,
          map.get(c.table + ':' + c.id) ?? '0',
        ]),
      );
      if (side === 'local') {
        // Stage the complete menu version durably before acknowledging redundant records.
        // A failed upload remains in the outbox (or a new conflict), never only in this UI.
        await retryConflict(members[0]!.id, {}, expected, true, resolved);
        if (
          (await database.syncOutbox.toArray()).some(
            (op) => op.resolutionOf === members[0]!.id,
          )
        )
          throw Error('本机版本已保存，仍在等待上传。可重试上次处理。');
        const failure = (await database.syncConflicts.toArray()).find(
          (record) =>
            !record.resolvedAt &&
            (record.operation as { resolutionOf?: string })?.resolutionOf ===
              members[0]!.id,
        );
        if (failure) throw Error('云端未接受这次处理：' + failure.reason);
        if (members.length > 1)
          await discardConflicts(members.slice(1).map((record) => record.id));
      } else {
        await discardConflicts(
          members.map((record) => record.id),
          expected,
        );
      }
      await readLatest(false);
    });
  }
  return (
    <BaseDialog
      open={open.value}
      title="处理同步更改"
      width={1680}
      height={940}
      solid
      closeButton
      onOpenChange={(next) => {
        props.onOpenChange(next);
      }}
    >
      <div className="conflict-content">
        <div className="conflict-heading">
          <span className="menu-summary">
            {groups.value.length}
            {' 个待处理菜单'}
          </span>
          <ActionButton
            type="button"
            size="sm"
            disabled={busy.value}
            onClick={refreshLatest}
          >
            刷新预览
          </ActionButton>
        </div>
        {error.value ? (
          <p role="alert" className="error">
            {error.value}
            {!latestReady.value ? <>。请点击「刷新预览」重试。</> : null}
          </p>
        ) : busy.value && !latestReady.value ? (
          <p role="status">{' 正在读取最新云端版本，完成后即可选择。 '}</p>
        ) : null}
        {records.value.length ? (
          <div className="conflict-layout">
            <aside aria-label="冲突菜单" className="conflict-list">
              {groups.value.map((group) => (
                <button
                  key={group.id}
                  aria-pressed={selected.value === group.id}
                  disabled={busy.value}
                  className={clsx({ selected: selected.value === group.id })}
                  onClick={() => {
                    selected.value = group.id;
                  }}
                >
                  <div className="menu-title">
                    {group.menus.map((menu) => (
                      <PageIcon
                        key={menu}
                        name={menuIcon(menu)}
                        size={22}
                        active={selected.value === group.id}
                      />
                    ))}
                    <strong>{group.name}</strong>
                  </div>
                  <span>
                    {group.changes.length}
                    {' 项相关更改'}
                  </span>
                  <small>
                    {formatSyncTime(group.records.at(-1)!.createdAt)}
                  </small>
                </button>
              ))}
            </aside>
            {current.value ? (
              <section className="comparison">
                <div className="comparison-info">
                  <strong>{current.value.name}</strong>
                  <span className="frame-legend">
                    <i />
                    {changes.value.length}
                    {' 项相关更改'}
                  </span>
                </div>
                {reasons.value.map((reason) => (
                  <p key={reason}>{reason}</p>
                ))}
                {views.value.length > 1 ? (
                  <nav aria-label="预览区域" className="preview-views">
                    {views.value.map((region) => (
                      <button
                        key={region}
                        aria-pressed={region === view.value}
                        onClick={() => {
                          chosenView.value = region;
                        }}
                      >
                        {pageNames.value.get(region) || region}
                      </button>
                    ))}
                  </nav>
                ) : null}
                {changes.value.length > DETAILS_PER_PAGE && (
                  <nav className="conflict-pages" aria-label="更改明细分页">
                    <ActionButton
                      type="button"
                      size="sm"
                      disabled={!detailStart.value}
                      onClick={() => {
                        offset.value = detailStart.value - DETAILS_PER_PAGE;
                      }}
                    >
                      上一组
                    </ActionButton>
                    <span aria-live="polite">
                      {detailStart.value + 1}–
                      {Math.min(
                        detailStart.value + DETAILS_PER_PAGE,
                        changes.value.length,
                      )}{' '}
                      / {changes.value.length}
                    </span>
                    <ActionButton
                      type="button"
                      size="sm"
                      disabled={
                        detailStart.value + DETAILS_PER_PAGE >=
                        changes.value.length
                      }
                      onClick={() => {
                        offset.value = detailStart.value + DETAILS_PER_PAGE;
                      }}
                    >
                      下一组
                    </ActionButton>
                  </nav>
                )}
                <div className="version-panels">
                  {(['local', 'cloud'] as const).map((side) => (
                    <article
                      key={side}
                      data-version={side}
                      className="version-panel"
                    >
                      {view.value.startsWith('memo:') ? (
                        <div className="memo-conflict-preview">
                          {memoVersions.value[side].map((entry) => (
                            <p key={entry.id}>
                              <strong>
                                {entry.payload.name || entry.payload.title}
                              </strong>{' '}
                              {entry.table === 'memos'
                                ? entry.payload.body || '空白便签'
                                : ''}
                            </p>
                          ))}
                          {!memoVersions.value[side].length ? (
                            <p>此版本没有对应便签或分组</p>
                          ) : null}
                        </div>
                      ) : view.value ? (
                        <ConflictDesktopPreview
                          entities={
                            side === 'local' ? local.value : cloud.value
                          }
                          view={view.value}
                          highlightIds={highlightedIds.value}
                          highlightRegion={changes.value.some(
                            (c) =>
                              c.table === 'wallpapers' ||
                              c.table === 'preferences' ||
                              (c.table === 'libraryPages' &&
                                view.value === 'page:' + c.id),
                          )}
                        />
                      ) : null}
                      <ConflictDetails
                        entities={side === 'local' ? local.value : cloud.value}
                        changes={changes.value}
                        start={detailStart.value}
                      />
                      <footer>
                        <span
                          aria-hidden="true"
                          className={clsx('version-dot', {
                            'cloud-dot': side === 'cloud',
                          })}
                        />
                        <h3>{side === 'local' ? '本机版本' : '云端版本'}</h3>
                        <span
                          title={versionNames.value[side]}
                          className="version-location"
                        >
                          {versionNames.value[side]}
                        </span>
                        <small>
                          {resolving.value
                            ? '正在同步处理结果'
                            : side === 'local'
                              ? changes.value.length + ' 项更改'
                              : '当前已同步数据'}
                        </small>
                        <ActionButton
                          type="button"
                          tone="primary"
                          size="sm"
                          disabled={
                            busy.value ||
                            (side === 'local' && localLayout.value.overflow > 0)
                          }
                          onClick={() => {
                            apply(side);
                          }}
                        >
                          {resolving.value && side === 'local'
                            ? '重试上次处理'
                            : side === 'local'
                              ? '应用本机版本'
                              : '应用云端版本'}
                        </ActionButton>
                      </footer>
                    </article>
                  ))}
                </div>
                {localLayout.value.overflow ? (
                  <p className="preview-note">
                    {' 本机版本布局空间不足，暂时无法应用。 '}
                  </p>
                ) : null}
              </section>
            ) : null}
          </div>
        ) : (
          <div className="empty">
            <span>✓</span>
            <strong>更改已处理</strong>
            <p>没有需要处理的更改。</p>
          </div>
        )}
        {message.value ? (
          <p role="status" className="success">
            {message.value}
          </p>
        ) : null}
      </div>
    </BaseDialog>
  );
}
