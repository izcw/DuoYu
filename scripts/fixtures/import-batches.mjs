import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyImportBatches({
  importer,
  client,
  database,
  browser,
}) {
  const count = 2001;
  const tabs = Array.from({ length: count }, (_, i) => ({
    id: 'tab-' + i,
    title: 'Batch ' + i,
    url: 'https://example.invalid/' + i,
    savedAt: 1,
  }));
  const content = JSON.stringify({
    format: 'duoyu-backup',
    version: 1,
    tables: {
      tabCollections: [{ id: randomUUID(), name: 'Batch import', tabs }],
    },
  });
  await assert.rejects(importer.planJsonImport(content), /单次导入最多2000条/);
  const plan = await importer.planJsonImport(content, false, undefined, true);
  assert.equal(plan.batches, 2);
  const group = plan.tables.tabCollections[0].id;
  const read = () => database.tabCollections.get(group);
  const queue = () => database.syncOutbox.orderBy('createdAt').toArray();
  assert.equal((await queue()).length, 0);

  // Fail while saving the split queue, after all visible application rows were written.
  const write = database.syncOutbox.bulkPut;
  try {
    database.syncOutbox.bulkPut = async function (parts) {
      await write.call(this, [parts[0]]);
      throw Error('simulate second queue insert failure');
    };
    await assert.rejects(
      importer.commitJsonImport(plan),
      /queue insert failure/,
    );
  } finally {
    database.syncOutbox.bulkPut = write;
  }
  assert.equal(await read(), undefined);
  assert.equal(await database.syncMeta.get('import:' + plan.digest), undefined);
  assert.equal((await queue()).length, 0);
  await importer.commitJsonImport(plan);
  await assert.rejects(importer.commitJsonImport(plan), /已经导入/);
  const queued = await queue();
  assert.equal(queued.length, 2);
  assert.ok(queued[1].createdAt > queued[0].createdAt);
  assert.equal((await read()).tabs.length, count);
  console.log(
    'PASS explicit 2001-tab import rolls back a partial queue, commits atomically and rejects duplicate files',
  );

  const send = browser.runtime.sendMessage;
  const sizes = [];
  try {
    browser.runtime.sendMessage = async (message) => {
      if (message.path === '/api/v1/sync/operations') {
        sizes.push(message.body.changes.length);
        if (sizes.length === 2) throw Error('disconnected between batches');
      }
      return send(message);
    };
    await client.syncNow();
    assert.deepEqual(sizes, [2000, 3]);
    assert.equal((await queue())[0].id, queued[1].id);
    assert.equal((await read()).tabs.length, count);
    await client.refreshSnapshot();
    assert.equal((await read()).tabs.length, count);
    await client.syncNow();
    assert.deepEqual(sizes, [2000, 3, 3]);
  } finally {
    browser.runtime.sendMessage = send;
  }
  assert.equal(client.syncState.value.error, '');
  assert.equal((await queue()).length, 0);
  const remote = await client.rpc('/api/v1/sync/snapshot');
  const head = await client.rpc('/api/v1/sync/snapshot?head=1');
  assert.deepEqual(head, {
    schemaVersion: 1,
    epoch: remote.epoch,
    revision: remote.revision,
  });
  assert.deepEqual(await client.restoreHead(), {
    epoch: remote.epoch,
    revision: remote.revision,
  });
  console.log(
    'RESTORE_READ',
    JSON.stringify({
      records: remote.entities.length,
      snapshot: Buffer.byteLength(JSON.stringify(remote)),
      head: Buffer.byteLength(JSON.stringify(head)),
    }),
  );
  console.log(
    'PASS restore confirmation reads only the current epoch and head for a large account',
  );
  const records = remote.entities.filter(
    (row) => row.table === 'savedTabs' && row.payload.collectionId === group,
  );
  assert.equal(records.length, count);
  assert.deepEqual(
    records
      .sort((a, b) => a.payload.position - b.payload.position)
      .map((row) => row.payload.title),
    tabs.map((tab) => tab.title),
  );
  assert.deepEqual(
    (await read()).tabs.map((row) => row.title),
    tabs.map((tab) => tab.title),
  );
  console.log(
    'PASS two bounded uploads, offline interruption, snapshot overlay, retry and exact 2001-tab order in PostgreSQL',
  );
}
