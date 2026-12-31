// Source hashes are taken from upstream Git blobs, before any formatter or
// shadcn transform can strip the original comments or use-client directive.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
const dir = new URL('../src/components/liquid-glass/', import.meta.url);
const manifest = JSON.parse(
  await readFile(
    new URL('./fixtures/liquid-glass.json', import.meta.url),
    'utf8',
  ),
);
assert.deepEqual(
  (await readdir(dir)).sort(),
  Object.keys(manifest.files).sort(),
);
for (const [name, expected] of Object.entries(manifest.files)) {
  const source = await readFile(new URL(name, dir));
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    expected,
    'Modified Liquid Glass source: ' + name,
  );
}
console.log(
  'PASS ' +
    Object.keys(manifest.files).length +
    ' unmodified Liquid Glass files at ' +
    manifest.revision,
);
