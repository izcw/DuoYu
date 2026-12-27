import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The desktop layout keeps ID next to DuoYu/, CI keeps all three repos together.
const candidates = ['../../../DuoYu-ID/', '../../../../DuoYu-ID/'].map(
  (relative) => new URL(relative, import.meta.url),
);
export const idURL = candidates.find((url) =>
  existsSync(new URL('server/oidc.go', url)),
);
if (!idURL)
  throw new Error('Cannot find DuoYu-ID beside DuoYu-Extensions or its parent');
export const idRoot = fileURLToPath(idURL);
