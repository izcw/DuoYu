// Chromium runtime messaging uses JSON. Keep binary conversion on typed
// arrays. Array.from(string, map) can allocate a slot per input character.
type Base64Constructor = typeof Uint8Array & {
  fromBase64?: (value: string) => Uint8Array<ArrayBuffer>;
};
type Base64Bytes = Uint8Array & { toBase64?: () => string };

export function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const BufferType = Uint8Array as Base64Constructor;
  if (BufferType.fromBase64) return BufferType.fromBase64(value);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeBase64(bytes: Base64Bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  const chunks: string[] = [];
  // Complete groups of three bytes keep padding confined to the last chunk.
  for (let i = 0; i < bytes.length; i += 12288)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  return chunks.join('');
}
