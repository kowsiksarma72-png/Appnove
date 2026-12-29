import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { inspectPackageBuffer, detectFrameworkFromEntries, sdkToAndroidLabel } from './apk-inspector';
import { resolveSafePath, sanitizeFilename, safeExternalUrl, hashPassword, verifyPassword } from './security';

test('inspectPackageBuffer extracts real XAPK manifest.json, ABIs, split APKs, and framework', () => {
  const zip = new AdmZip();
  zip.addFile(
    'manifest.json',
    Buffer.from(
      JSON.stringify({
        name: 'UnitTest App',
        package_name: 'com.example.unittest',
        version_name: '1.2.3',
        version_code: '10203',
        min_sdk_version: '26',
        target_sdk_version: '35',
        permissions: ['INTERNET', 'CAMERA'],
      }),
    ),
  );
  zip.addFile('com.example.unittest.apk', Buffer.from('fake-base-apk'));
  zip.addFile('config.arm64_v8a.apk', Buffer.from('fake-split-apk'));
  zip.addFile('lib/arm64-v8a/libflutter.so', Buffer.from('binary'));
  zip.addFile('classes.dex', Buffer.from('dex'));
  zip.addFile('AndroidManifest.xml', Buffer.from('xml'));

  const result = inspectPackageBuffer(zip.toBuffer(), 'unit_test.xapk');
  assert.equal(result.validArchive, true);
  assert.equal(result.format, 'XAPK');
  assert.equal(result.appName, 'UnitTest App');
  assert.equal(result.packageName, 'com.example.unittest');
  assert.equal(result.versionName, '1.2.3');
  assert.equal(result.versionCode, 10203);
  assert.equal(result.minSdk, 26);
  assert.equal(result.targetSdk, 35);
  assert.deepEqual(result.permissions, ['INTERNET', 'CAMERA']);
  assert.equal(result.frameworkDetected, 'Flutter');
  assert.ok(result.cpuArchitectures.includes('arm64-v8a'));
  assert.equal(result.splitApks.length, 2);
  assert.equal(result.dexCount, 1);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('inspectPackageBuffer safely handles invalid archive bytes without throwing', () => {
  const result = inspectPackageBuffer(Buffer.from('not a zip file'), 'corrupt.apk');
  assert.equal(result.validArchive, false);
  assert.equal(result.appName, null);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('detectFrameworkFromEntries identifies React Native, Unity, and Kotlin', () => {
  assert.equal(detectFrameworkFromEntries(['assets/index.android.bundle']), 'React Native');
  assert.equal(detectFrameworkFromEntries(['lib/arm64-v8a/libunity.so']), 'Unity');
  assert.equal(detectFrameworkFromEntries(['kotlin/kotlin.kotlin_builtins']), 'Native Android (Kotlin)');
});

test('sdkToAndroidLabel formats API levels honestly', () => {
  assert.equal(sdkToAndroidLabel(26, 35), 'Android 8.0 (Oreo)+ (target Android 15)');
  assert.match(sdkToAndroidLabel(null, null), /Unavailable/);
});

test('security helpers prevent path traversal and verify scrypt password hashes', () => {
  assert.throws(() => resolveSafePath('/tmp/base', '../../etc/passwd'));
  assert.equal(resolveSafePath('/tmp/base', 'sub/file.apk'), '/tmp/base/sub/file.apk');
  assert.equal(sanitizeFilename('../../evil name?.apk'), 'evil_name_.apk');
  assert.equal(safeExternalUrl('javascript:alert(1)'), '');
  assert.equal(safeExternalUrl('https://appnova.dev'), 'https://appnova.dev/');

  const hash = hashPassword('StrongPass!2026');
  assert.equal(verifyPassword('StrongPass!2026', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);
});
