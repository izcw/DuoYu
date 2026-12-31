import { database } from '../../shared/storage/database';
import { type CapturedOperation, capturedOperation } from './capture';
import { rowChanges, type Change } from './model';

const maxChanges = 2000;
// The service accepts 4 MiB including the operation envelope. Leave room for
// encoded asset references, revision strings and identifiers added on upload.
const targetBytes = 3 * 1024 * 1024;
export const batchMessage = '单次导入最多2000条，较大的备份可选择分批同步。';

function rank(change: Change) {
  switch (change.table) {
    case 'libraryPages':
    case 'workspaceSpaces':
    case 'memoPages':
    case 'shortcuts':
      return 0;
    case 'libraryItems':
      return change.value?.parent ? 2 : 1;
    case 'savedTabs':
    case 'shortcutItems':
      return 2;
    case 'preferences':
      return change.id === 'wallpaperResumeDesktop' ? 4 : 3;
    default:
      return 1;
  }
}

/** Parent objects precede children, even if the file stored them in reverse. */
export function partitionImport(changes: Change[]) {
  const encoder = new TextEncoder();
  const batches: CapturedOperation['rows'][] = [];
  let current: CapturedOperation['rows'] = {};
  let count = 0,
    bytes = 0;
  for (const change of changes.sort((a, b) => rank(a) - rank(b))) {
    const size = encoder.encode(JSON.stringify(change)).byteLength + 1;
    if (count && (count === maxChanges || bytes + size > targetBytes)) {
      batches.push(current);
      current = {};
      bytes = count = 0;
    }
    // These are already normalized. In particular, a collection's children
    // retain their original positions even if they span several requests.
    const { table, id, base, value } = change;
    current[table + ':' + id] = { table, id, base, value };
    bytes += size;
    count++;
  }
  if (count) batches.push(current);
  return batches;
}

/** Split only this import's new outbox entry inside the original transaction.
 * File receipt, all local rows and the entire ordered upload queue commit or
 * abort together. Ordinary editor operations remain indivisible. */
export async function finalizeImportQueue(
  transaction: IDBTransaction,
  allowBatches: boolean,
) {
  const operation = capturedOperation(transaction);
  if (!operation) return;
  const batches = partitionImport(rowChanges(operation.rows));
  if (batches.length < 2) return;
  if (!allowBatches) throw Error(batchMessage);
  const queue = batches.map((rows, index) => ({
    id: index ? crypto.randomUUID() : operation.id,
    createdAt: operation.createdAt + index,
    rows,
  }));
  await database.syncOutbox.bulkPut(queue);
  await database.syncMeta.put({
    id: 'outboxClock',
    value: queue.at(-1)!.createdAt,
  });
}
