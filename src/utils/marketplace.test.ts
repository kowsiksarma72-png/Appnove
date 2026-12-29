import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatCompactNumber,
  detectVisitorAndroidHint,
  isCompatibleWithSdk,
  compareVersionCodes,
  safeHref,
} from './marketplace';

test('formatBytes formats sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(120 * 1024 * 1024), '120 MB');
});

test('formatCompactNumber compacts thousands and millions', () => {
  assert.equal(formatCompactNumber(42), '42');
  assert.equal(formatCompactNumber(1500), '1.5K');
  assert.equal(formatCompactNumber(2_350_000), '2.4M');
});

test('detectVisitorAndroidHint parses Android versions and desktop agents', () => {
  const android14 = detectVisitorAndroidHint('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36');
  assert.equal(android14.isAndroid, true);
  assert.equal(android14.estimatedSdk, 34);

  const desktop = detectVisitorAndroidHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)');
  assert.equal(desktop.isAndroid, false);
  assert.equal(desktop.estimatedSdk, null);
});

test('isCompatibleWithSdk validates minSdk against visitor device SDK', () => {
  assert.equal(isCompatibleWithSdk(26, 34), 'compatible');
  assert.equal(isCompatibleWithSdk(35, 33), 'incompatible');
  assert.equal(isCompatibleWithSdk(28, null), 'unknown');
});

test('compareVersionCodes catches upgrades, duplicates, and downgrades', () => {
  assert.equal(compareVersionCodes(100, 101).status, 'upgrade');
  assert.equal(compareVersionCodes(100, 100).status, 'same');
  assert.equal(compareVersionCodes(100, 99).status, 'downgrade');
  assert.equal(compareVersionCodes(null, 100).status, 'unknown');
});

test('safeHref blocks javascript: and data: schemes', () => {
  assert.equal(safeHref('javascript:alert(1)'), '#');
  assert.equal(safeHref('data:text/html,hi'), '#');
  assert.equal(safeHref('https://example.org/privacy'), 'https://example.org/privacy');
  assert.equal(safeHref('/api/downloads/123/file'), '/api/downloads/123/file');
});
