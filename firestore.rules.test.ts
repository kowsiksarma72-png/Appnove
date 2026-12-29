import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8'),
) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number; enum?: string[]; pattern?: string }> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

test('Firestore Rules Phase 6: uses rules_version = 2 and global default-deny catch-all first', () => {
  assert.match(rules, /^rules_version = '2';/);
  const catchAllIdx = rules.indexOf('match /{document=**}');
  const firstCollectionIdx = rules.indexOf('match /admins/');
  assert.ok(catchAllIdx > 0 && catchAllIdx < firstCollectionIdx, 'Default-deny catch-all must precede all resource match blocks');
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('Firestore Rules: every collection in firebase-blueprint.json has a hardened match block', () => {
  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/private/{docId}']);
  assert.ok(blueprint.firestore['/users/{userId}/favorites/{appId}']);
  assert.ok(blueprint.firestore['/admins/{adminId}']);

  assert.match(rules, /match \/users\/\{userId\}/);
  assert.match(rules, /match \/private\/\{docId\}/);
  assert.match(rules, /match \/favorites\/\{appId\}/);
  assert.match(rules, /match \/admins\/\{adminId\}/);
});

test('Firestore Rules Dirty Dozen: blocks unverified emails, ghost fields, role escalation, and unauthenticated reads', () => {
  // 1 & 2: verified user check mandatory for profile & PII
  assert.match(rules, /function isVerifiedUser\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/);
  // 3 & 4: non-admin client can only create role == 'user' and role is immutable on update
  assert.match(rules, /isOwner\(userId\) && incoming\(\)\.role == 'user'/);
  assert.match(rules, /incoming\(\)\.role == existing\(\)\.role/);
  // 5: strict keys check against ghost fields (Shadow Update test)
  assert.match(rules, /hasAll\(\['uid', 'displayName', 'photoUrl', 'createdAt', 'updatedAt'\]\)/);
  assert.match(rules, /hasOnly\(\['uid', 'displayName', 'photoUrl', 'createdAt', 'updatedAt'\]\)/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['displayName', 'photoUrl', 'updatedAt'\]\)/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['email', 'updatedAt'\]\)/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['appName', 'appSlug', 'listType', 'updatedAt'\]\)/);
  // 6: Email spoofing test requires email_verified == true inside isAdmin()
  assert.match(rules, /function isAdmin\(\)\s*\{\s*return isVerifiedUser\(\)/);
  // 7 & 8: UID & timestamp integrity
  assert.match(rules, /incoming\(\)\.uid == request\.auth\.uid/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  // 9 & 10: ID regex and size boundaries synced with blueprint
  const maxDisplayLen = blueprint.entities.UserPublicProfile.properties.displayName.maxLength;
  assert.ok(maxDisplayLen && rules.includes(`data.displayName.size() <= ${maxDisplayLen}`));
  assert.match(rules, /id\.size\(\) <= 128 && id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
  // 11: Orphaned favorite prevented by Master Gate exists/existsAfter
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);
  // 12: No blanket allow list without resource.data owner/uid guard
  assert.doesNotMatch(rules, /allow list:\s*if\s*isSignedIn\(\)\s*;/);
  assert.match(rules, /resource\.data\.uid == request\.auth\.uid/);
});
