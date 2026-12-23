/**
 * A company name as a list row should print it.
 *
 * Listing feeds name the SECURITY, not the company: "AST SpaceMobile, Inc.
 * Class A Common Stock". The share class and the legal suffix are true but
 * they are not what a reader scans for, and on a phone they push the name past
 * its line. Only trailing descriptors are removed; a name that is nothing but
 * descriptors comes back unchanged rather than empty.
 */
const TRAILING_DESCRIPTOR = /[\s,\-–]*(?:class [a-z]\b|series [a-z0-9]+\b|common stock|capital stock|common shares|ordinary shares|american depositary (?:shares?|receipts?)|depositary shares?|units?|warrants?|shares|stock|\(the\))\s*$/i;

const LEGAL_SUFFIX = /(?:,?\s+(?:inc|incorporated|corp|corporation|co|company|ltd|limited|plc|n\.v|s\.a|ag|se|holdings?|group)\.?)$/i;

export function displayCompanyName(raw: string | null | undefined): string {
  const original = (raw ?? '').trim();
  if (!original) return '';
  let name = original;
  // Strip trailing security descriptors, one word group at a time.
  for (let guard = 0; guard < 6; guard += 1) {
    const next = name.replace(TRAILING_DESCRIPTOR, '').trim();
    if (next === name) break;
    name = next;
  }
  for (let guard = 0; guard < 3; guard += 1) {
    const next = name.replace(LEGAL_SUFFIX, '').replace(/[\s,]+$/, '').trim();
    if (next === name) break;
    name = next;
  }
  return name || original;
}
