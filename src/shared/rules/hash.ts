/**
 * Rules (SPEC §7 "Rules") — the fingerprint of what decides a question's
 * answer. The rev pin (`tests/fixtures/rules-item-revs.json`) stores it per
 * item; a changed fingerprint without a bumped rev fails `npm test`, so a
 * learner's progress can never survive a changed rule unnoticed.
 *
 * Change detection only, not security: FNV-1a (32-bit) over canonical JSON
 * (object keys sorted at every depth, arrays in order). Pure, import-free.
 */

/** JSON with every object's keys sorted, so equal values give equal text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value);
    // `undefined` and functions have no JSON form: refuse them rather than
    // fingerprint a silently dropped value.
    if (text === undefined) throw new TypeError('canonicalJson: value has no JSON form');
    return text;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** FNV-1a 32-bit of `text` (UTF-16 code units), as 8 lowercase hex digits. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The fingerprint of a value: FNV-1a over its canonical JSON. */
export function fingerprint(value: unknown): string {
  return fnv1a(canonicalJson(value));
}
