import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = (await readFile('src/entrypoints/background.ts', 'utf8'))
  .replace(/^import[\s\S]*?from ['"][^'"]+['"];\s*/gm, '')
  .replace('export default defineBackground', 'defineBackground')
  .replaceAll('import.meta.env.VITE_SYNC_URL', "'https://sync.example.test'");
const js = ts
  .transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  })
  .outputText.replace(/export \{\};?/g, '');
class AuthError extends Error {
  constructor(message, invalidSession = false) {
    super(message);
    this.invalidSession = invalidSession;
  }
}
class AccessTokenRejected extends AuthError {}
const account = { issuer: 'https://id.example.test', sub: 'test' };
const initial = () => ({
  clientId: 'client',
  account,
  access: 'access',
  identity: 'identity',
  refresh: 'refresh',
  expires: Date.now() + 300000,
});
async function setup(seed, overrides = {}, site = {}) {
  const local = { authRenewal: seed },
    cache = {},
    listeners = [];
  const storage = (data) => ({
    setAccessLevel: async () => {},
    get: async (k) => ({ [k]: data[k] }),
    set: async (v) => Object.assign(data, structuredClone(v)),
    remove: async (k) => {
      delete data[k];
    },
  });
  let exchanges = 0;
  const browser = {
    storage: { local: storage(local), session: storage(cache) },
    tabs: { query: async () => site.tabs || [] },
    permissions: { contains: async () => site.permission === true },
    runtime: {
      id: 'ext',
      getURL: (p) => 'chrome-extension://ext' + p,
      onMessage: { addListener: (fn) => listeners.push(fn) },
    },
    identity: {
      getRedirectURL: () => 'https://ext.chromiumapp.org/oidc',
      launchWebAuthFlow: async () => {
        throw Error('No center cookie');
      },
    },
  };
  const scope = {
    browser,
    defineBackground: (fn) => fn(),
    AUTH_SESSION_KEY: 'auth',
    authConfig: { issuer: account.issuer, clientId: 'client', scope: 'openid' },
    AuthError,
    AccessTokenRejected,
    navigator: { onLine: true },
    discovery: async () => ({
      authorization_endpoint: account.issuer + '/authorize',
    }),
    exchange: async () => {
      exchanges++;
      return {
        access_token: 'rotated-access',
        refresh_token: 'rotated-refresh',
        id_token: 'rotated-id',
        expires_in: 300,
      };
    },
    verifyID: async () => 'test',
    userInfo: async () => account,
    random: () => 'random',
    challenge: async () => 'challenge',
    ...overrides,
  };
  new Function(...Object.keys(scope), js)(...Object.values(scope));
  const status = () =>
    new Promise((resolve) =>
      listeners[1](
        { type: 'duoyu-auth', action: 'status' },
        { id: 'ext', url: 'chrome-extension://ext/newtab.html' },
        resolve,
      ),
    );
  const icon = (url) =>
    new Promise((resolve, reject) => {
      const pending = listeners[0](
        { type: 'website-icon', url },
        { id: 'ext', url: 'chrome-extension://ext/newtab.html' },
        resolve,
      );
      if (!pending) reject(Error('Icon message was ignored'));
    });
  return { status, icon, local, cache, exchanges: () => exchanges };
}
// An optional site lookup must never spend a refresh token or clear a session.
// Use the real worker and metadata client with a transport confined to this test.
{
  const metadataSource = (
    await readFile('src/features/library/remote-metadata.ts', 'utf8')
  ).replaceAll('import.meta.env.VITE_SYNC_URL', "'https://sync.example.test'");
  const compiled = ts.transpileModule(metadataSource, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const api = {};
  const requests = [];
  const mockFetch = async (target, options) => {
    requests.push([target, options]);
    if (requests.length === 1) throw new TypeError('network unavailable');
    return Response.json({ title: '', icon: '' });
  };
  new Function('exports', 'fetch', compiled)(api, mockFetch);
  const url = 'https://site.example.test/';
  const site = { permission: false, tabs: [] };
  const stored = initial();
  let localLookups = 0;
  const worker = await setup(
    structuredClone(stored),
    {
      remoteMetadata: api.remoteMetadata,
      websiteIcon: async () => {
        localLookups++;
        return 'local-icon';
      },
    },
    site,
  );
  const missing = await worker.icon(url);
  assert.ok(missing.error && !missing.icon);
  assert.equal(localLookups, 0);
  site.permission = true;
  assert.equal((await worker.icon(url)).icon, 'local-icon');
  assert.equal(localLookups, 1);
  site.tabs = [{ url, favIconUrl: url + 'favicon.ico' }];
  assert.equal((await worker.icon(url)).icon, url + 'favicon.ico');
  assert.equal(requests.length, 2);
  for (const [target, options] of requests) {
    assert.equal(
      target,
      'https://sync.example.test/api/v1/website-metadata?url=' +
        encodeURIComponent(url),
    );
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
  }
  assert.deepEqual(worker.local.authRenewal, stored);
  assert.deepEqual((await worker.status()).view.account, account);
  assert.equal(worker.exchanges(), 0);
  console.log(
    'PASS icon lookup failure respects site access, preserves account and never rotates or transmits login credentials',
  );
}

{
  let checks = 0;
  const worker = await setup(initial(), {
    userInfo: async () => {
      checks++;
      return account;
    },
  });
  const results = await Promise.all(
    Array.from({ length: 8 }, () => worker.status()),
  );
  assert.equal(checks, 1);
  for (const result of results) assert.deepEqual(result.view.account, account);
  await worker.status();
  assert.equal(checks, 2);
  console.log(
    'PASS eight simultaneous status callers share one verification and later requests revalidate',
  );
}

let t = await setup(initial());
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.exchanges(), 0); // Empty session cache after browser restart.
t = await setup({ ...initial(), expires: 0 });
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.local.authRenewal.refresh, 'rotated-refresh');
assert.equal(t.local.authRenewal.identity, 'rotated-id');
t = await setup(
  { ...initial(), expires: 0 },
  {
    discovery: async () => {
      throw Error('offline');
    },
  },
);
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.local.authRenewal.refreshPending, undefined);
t = await setup(
  { ...initial(), expires: 0 },
  {
    exchange: async () => {
      throw Error('response lost');
    },
  },
);
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.local.authRenewal.refreshPending, true);
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.local.authRenewal.refresh, 'refresh');
t = await setup({ ...initial(), expires: 0 }, { navigator: { onLine: false } });
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.exchanges(), 0);
let infoCalls = 0;
t = await setup(initial(), {
  userInfo: async () => {
    if (++infoCalls === 1) throw new AccessTokenRejected('expired', true);
    return account;
  },
});
assert.deepEqual((await t.status()).view.account, account);
assert.equal(t.exchanges(), 1);
t = await setup(
  { ...initial(), expires: 0 },
  {
    exchange: async () => {
      throw new AuthError('revoked', true);
    },
  },
);
assert.equal((await t.status()).view.account, null);
assert.equal(t.local.authRenewal, undefined);
console.log(
  'PASS restart, durable rotation, discovery outage, lost response, interrupted worker, offline, access-token recovery, explicit revocation',
);
