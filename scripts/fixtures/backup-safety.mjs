import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// The fixture uses a unique server account from cloud-integration. Only the
// explicitly malformed replies below are simulated. Revision, receipt,
// snapshot and restore checks run through the service and PostgreSQL.
export async function verifyBackupSafety({ client, browser, database }) {
  const send = browser.runtime.sendMessage;
  const snapshot = () => client.rpc('/api/v1/sync/snapshot');
  const latest = async () =>
    (await client.rpc('/api/v1/sync/backups')).backups[0];
  const cursor = async () => (await database.syncMeta.get('cursor')).value;
  const page = { id: randomUUID(), name: '原始记录', order: 55 };
  await database.libraryPages.put(page);
  await client.syncNow();
  const current = await snapshot();
  const before = await cursor();
  const pending = await database.syncOutbox.count();
  const original = await database.libraryPages.toArray();
  let stalled = 0;
  try {
    browser.runtime.sendMessage = async (message) => {
      if (message.path === '/api/v1/sync/snapshot')
        return {
          status: 200,
          data: {
            ...current,
            entities: [{ table: 'libraryPages', id: page.id }],
          },
        };
      if (message.path?.startsWith('/api/v1/sync/changes?')) {
        if (++stalled > 1) throw Error('repeated stalled request');
        return {
          status: 200,
          data: {
            schemaVersion: 1,
            epoch: current.epoch,
            operations: [],
            revision: before,
            head: String(BigInt(before) + 1n),
          },
        };
      }
      return send(message);
    };
    await assert.rejects(client.refreshSnapshot(), /不完整/);
    await client.syncNow();
    assert.equal(stalled, 1);
    assert.match(client.syncState.value.error, /同步进度异常/);
    assert.equal(await cursor(), before);
    assert.equal(await database.syncOutbox.count(), pending);
    assert.deepEqual(await database.libraryPages.toArray(), original);

    browser.runtime.sendMessage = async (message) =>
      message.path === '/api/v1/sync/backups' && message.method === 'POST'
        ? { status: 201, data: {} }
        : send(message);
    await assert.rejects(client.backupCloudNow(), /无法确认/);
    console.log(
      'PASS malformed snapshot, stalled delta and incomplete backup receipt fail closed',
    );
  } finally {
    browser.runtime.sendMessage = send;
  }

  await client.backupCloudNow();
  const selected = await latest();
  assert.deepEqual((await client.listCloudBackups())[0], selected);
  try {
    for (const backups of [
      [null],
      [selected, selected],
      [{ ...selected, entity_count: -1 }],
      [{ ...selected, created_at: 'invalid' }],
    ]) {
      browser.runtime.sendMessage = async (message) =>
        message.path === '/api/v1/sync/backups'
          ? { status: 200, data: { backups } }
          : send(message);
      await assert.rejects(client.listCloudBackups(), /列表格式错误/);
    }
    browser.runtime.sendMessage = async (message) =>
      message.path === '/api/v1/sync/snapshot?head=1'
        ? {
            status: 200,
            data: { epoch: selected.epoch, revision: 'not-a-revision' },
          }
        : send(message);
    await assert.rejects(client.restoreHead(), /版本信息不完整/);
  } finally {
    browser.runtime.sendMessage = send;
  }
  console.log(
    'PASS invalid backup lists and invalid restore versions cannot become selectable',
  );

  const calls = [];
  const trackers = [
    'syncShadow',
    'tabCollections',
    'libraryItems',
    'memos',
  ].map((name) => {
    const table = database.table(name);
    const read = table.toArray;
    table.toArray = function (...args) {
      calls.push(name);
      return read.apply(this, args);
    };
    return () => {
      table.toArray = read;
    };
  });
  try {
    await database.libraryPages.update(page.id, { name: '更新后的记录' });
    await client.syncNow();
    assert.equal(client.syncState.value.error, '');
    assert.deepEqual(
      calls,
      [],
      'a single flat edit should not read unrelated stores or the entire shadow',
    );
    console.log(
      'PASS one page rename reads no full shadow, memo, collection or library item table',
    );
  } finally {
    for (const restore of trackers) restore();
  }

  const changed = await snapshot();
  assert.ok(BigInt(changed.revision) > BigInt(selected.revision));
  const stale = { epoch: selected.epoch, revision: selected.revision };
  const restore = (expected, id) =>
    client.restoreCloudBackup(selected.id, expected, id);
  if (client.syncState.value.conflicts) {
    await assert.rejects(restore(stale, randomUUID()), /更改/);
    const { discardConflict } =
      await import('../../work/sync-integration/conflicts.mjs');
    const unresolved = await database.syncConflicts
      .filter((row) => !row.resolvedAt)
      .toArray();
    for (const row of unresolved) await discardConflict(row.id);
  }
  await assert.rejects(restore(stale, randomUUID()), /backup_revision_changed/);
  assert.equal((await database.libraryPages.get(page.id)).name, '更新后的记录');
  assert.equal((await snapshot()).revision, changed.revision);
  const expected = { epoch: changed.epoch, revision: changed.revision },
    requestId = randomUUID();
  const sent = [];
  try {
    browser.runtime.sendMessage = async (message) => {
      const response = await send(message);
      if (message.path?.endsWith('/restore')) {
        sent.push(message.body);
        if (sent.length === 1 && response.status === 200)
          throw Error('lost restore receipt');
      }
      return response;
    };
    await assert.rejects(restore(expected, requestId), /lost restore receipt/);
    const committed = await snapshot();
    assert.equal(BigInt(committed.revision), BigInt(changed.revision) + 1n);
    await restore(expected, requestId);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], sent[1]);
    assert.equal((await snapshot()).revision, committed.revision);
    assert.equal(await cursor(), committed.revision);
    assert.equal((await database.libraryPages.get(page.id)).name, '原始记录');
    assert.equal(client.syncState.value.pending, 0);
    assert.equal(client.syncState.value.status, '已同步');
    assert.equal(
      client.syncState.value.lastSyncedAt,
      (await database.syncMeta.get('lastSyncedAt')).value,
    );
    console.log(
      'PASS stale restore refused; lost restore response retried with same identity and exactly one committed revision',
    );
  } finally {
    browser.runtime.sendMessage = send;
  }

  const staleSnapshot = await snapshot();
  const remote = { id: randomUUID(), name: '增量顺序恢复', order: 57 };
  const prepared = await client.rpc('/api/v1/sync/operations', 'POST', {
    id: randomUUID(),
    deviceId: randomUUID(),
    epoch: staleSnapshot.epoch,
    changes: [
      {
        table: 'libraryPages',
        id: remote.id,
        value: remote,
        base: null,
        revision: '0',
      },
    ],
  });
  assert.equal(prepared.status, 'applied');
  const advanced = await client.rpc('/api/v1/sync/backups', 'POST', {});
  let lagging = true,
    refreshed = 0;
  try {
    browser.runtime.sendMessage = async (message) => {
      if (message.path === '/api/v1/sync/snapshot') {
        refreshed++;
        if (lagging) return { status: 200, data: staleSnapshot };
      }
      const response = await send(message);
      if (
        message.path?.startsWith('/api/v1/sync/changes?') &&
        response.data.operations.length > 1
      ) {
        // Older deployments can return 100 before 90, or a page missing
        // earlier rows. Never accept the page as a complete local projection.
        response.data.operations.reverse();
        response.data.revision = response.data.operations.at(-1).revision;
      }
      return response;
    };
    await client.syncNow();
    assert.match(client.syncState.value.error, /版本落后/);
    assert.equal(await cursor(), staleSnapshot.revision);
    assert.equal(await database.libraryPages.get(remote.id), undefined);
    lagging = false;
    await client.syncNow();
    assert.equal(client.syncState.value.error, '');
    assert.equal(refreshed, 2);
    assert.equal(await cursor(), advanced.revision);
    assert.equal(
      (await database.libraryPages.get(remote.id)).name,
      remote.name,
    );
    console.log(
      'PASS out-of-order legacy revisions reject stale snapshots and recover the omitted row at the verified head',
    );
  } finally {
    browser.runtime.sendMessage = send;
  }

  const protectedPage = { id: randomUUID(), name: '尚未收到回执', order: 61 };
  await database.libraryPages.put(protectedPage);
  const outbox = (await database.syncOutbox.toArray()).find(
    (op) => op.rows['libraryPages:' + protectedPage.id],
  );
  const anchor = await snapshot();
  const revision = String(BigInt(anchor.revision) + 1n);
  const entity = {
    table: 'libraryPages',
    id: protectedPage.id,
    payload: protectedPage,
    deleted: false,
    revision,
  };
  const ok = { status: 'applied', revision, epoch: anchor.epoch };
  try {
    for (const data of [
      {},
      { ...ok },
      { ...ok, status: 'conflict' },
      { ...ok, changes: [{ ...entity, revision: anchor.revision }] },
      { ...ok, changes: [entity, entity] },
      { ...ok, changes: [{ ...entity, id: 'wrong-id' }] },
      {
        ...ok,
        changes: [
          {
            ...entity,
            id: 'elsewhere',
            payload: { ...protectedPage, id: 'elsewhere' },
          },
        ],
      },
      { ...ok, changes: [{ ...entity, deleted: true }] },
    ]) {
      browser.runtime.sendMessage = async (message) =>
        message.path === '/api/v1/sync/operations'
          ? { status: 200, data }
          : send(message);
      await client.syncNow();
      assert.ok(
        await database.syncOutbox.get(outbox.id),
        'a malformed 2xx upload receipt must not remove the pending write',
      );
      assert.deepEqual(
        await database.libraryPages.get(protectedPage.id),
        protectedPage,
      );
      assert.equal(await cursor(), anchor.revision);
      assert.match(client.syncState.value.error, /回执/);
    }
  } finally {
    browser.runtime.sendMessage = send;
  }
  await client.syncNow();
  assert.equal(await database.syncOutbox.get(outbox.id), undefined);
  const final = await snapshot();
  assert.equal(final.revision, revision);
  assert.equal(
    final.entities.filter((row) => row.id === protectedPage.id).length,
    1,
  );
  assert.equal(client.syncState.value.error, '');
  try {
    browser.runtime.sendMessage = async (message) =>
      message.path === '/api/v1/sync/snapshot'
        ? { status: 200, data: anchor }
        : send(message);
    await assert.rejects(client.refreshSnapshot(), /版本落后/);
    assert.equal(await cursor(), revision);
    assert.deepEqual(
      await database.libraryPages.get(protectedPage.id),
      protectedPage,
    );
    console.log(
      'PASS eight malformed upload receipts retain local edits, replay once and reject a same-epoch snapshot rollback',
    );
  } finally {
    browser.runtime.sendMessage = send;
  }

  // Simulate a transport loss after the real DB commit, then a manual retry.
  const origin = await snapshot();
  let committed;
  try {
    browser.runtime.sendMessage = async (message) => {
      const response = await send(message);
      if (
        message.path === '/api/v1/sync/backups' &&
        message.method === 'POST' &&
        response.status === 201
      ) {
        committed = response.data;
        throw Error('lost backup receipt');
      }
      return response;
    };
    await assert.rejects(client.backupCloudNow(), /lost backup receipt/);
  } finally {
    browser.runtime.sendMessage = send;
  }
  assert.equal(committed.revision, String(BigInt(origin.revision) + 1n));
  const beforeRetry = await client.listCloudBackups();
  await client.backupCloudNow();
  const afterRetry = await client.listCloudBackups();
  const newHead = await snapshot();
  console.log(
    'BACKUP_RETRY',
    JSON.stringify({
      before: origin.revision,
      committed: committed.revision,
      after: newHead.revision,
      kept: afterRetry.filter((x) => beforeRetry.some((y) => y.id === x.id))
        .length,
    }),
  );
  assert.equal(
    newHead.revision,
    committed.revision,
    'a manual retry after a lost reply must not evict an older backup',
  );
  assert.deepEqual(afterRetry, beforeRetry);
  await client.backupCloudNow();
  assert.equal(
    (await snapshot()).revision,
    String(BigInt(committed.revision) + 1n),
    'a separate explicit backup still advances the head',
  );
  console.log(
    'PASS lost manual backup reply retried without evicting a retained snapshot',
  );

  let firstAttempt;
  try {
    browser.runtime.sendMessage = async (message) => {
      const response = await send(message);
      if (
        message.path === '/api/v1/sync/backups' &&
        message.method === 'POST'
      ) {
        firstAttempt = response.data;
        return {
          ...response,
          data: { ...response.data, requestId: randomUUID() },
        };
      }
      return response;
    };
    await assert.rejects(client.backupCloudNow(), /无法确认/);
  } finally {
    browser.runtime.sendMessage = send;
  }
  const local = { ...protectedPage, name: '上次备份后新修改' };
  await database.libraryPages.put(local);
  await client.backupCloudNow();
  const newer = await snapshot();
  assert.equal(
    newer.revision,
    String(BigInt(firstAttempt.revision) + 2n),
    'submit only the new edit and its updated backup after a lost receipt',
  );
  const retained = await client.listCloudBackups();
  assert.equal(retained[0].revision, newer.revision);
  assert.equal(retained.filter((x) => x.id === firstAttempt.id).length, 1);
  assert.equal(
    newer.entities.find((x) => x.id === local.id).payload.name,
    local.name,
  );
  assert.equal(await database.syncMeta.get('manualBackupRequest'), undefined);
  console.log(
    'PASS a mismatched backup receipt cannot hide an intervening change or leave a stale pending request',
  );
}
