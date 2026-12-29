# APPNOVA Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Master Gate & Ownership**: Every `/users/{userId}/favorites/{appId}` and `/users/{userId}/private/{docId}` operation requires `userId == request.auth.uid` (or `isAdmin()`) AND a verified Firebase Auth email (`request.auth.token.email_verified == true`), and `/users/{userId}/favorites/{appId}` requires parent `/users/{userId}` existence (`exists` on create/update/list/get or `existsAfter` inside an atomic batch).
2. **PII Isolation**: Email addresses and role assignments exist strictly in `/users/{userId}/private/{docId}` (`docId == 'profile'`), never on `/users/{userId}` public docs. Only the document owner (`userId == request.auth.uid`) or a verified Super Admin (`isAdmin()`) may `get` or `list` private records.
3. **Anti-Privilege Escalation**: On `/users/{userId}/private/{docId}` creation, non-admin clients may only set `role == 'user'`. On update, `role`, `uid`, and `createdAt` are immutable unless `isAdmin()`.
4. **Strict Field Allowlist & No Ghost Fields**: Every `create` check requires `keys().hasAll(...) && keys().hasOnly(...)`, and every `update` action explicitly restricts `affectedKeys().hasOnly(...)`.
5. **Path Variable & Payload Size Hardening**: Every document ID (`userId`, `appId`, `docId`, `adminId`) must match `^[a-zA-Z0-9_-]+$` and `size() <= 128`. Every string field has strict `.size()` bounds.
6. **Temporal Integrity**: `createdAt == request.time` on `create`; `createdAt == existing().createdAt` and `updatedAt == request.time` on `update`.
7. **Admin Protection**: `/admins/{adminId}` forbids all client writes; verified Super Admin identity is anchored on `request.auth.token.email_verified == true` + verified admin record or bootstrapped owner email.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read on Private Profile**: `get /users/u1/private/profile` with `auth = null`.
2. **Cross-User PII Snooping**: `get /users/victim/private/profile` with `auth = { uid: 'attacker', token: { email_verified: true } }`.
3. **Self-Role Escalation on Create**: `create /users/attacker/private/profile` with `{ uid: 'attacker', email: 'a@b.com', role: 'admin', createdAt: request.time, updatedAt: request.time }`.
4. **Role Escalation on Update**: `update /users/attacker/private/profile` changing `{ role: 'admin', updatedAt: request.time }`.
5. **Ghost Field Injection (Shadow Update)**: `update /users/u1` adding `{ displayName: 'Legit', isAdmin: true, updatedAt: request.time }`.
6. **Unverified Email Spoofing**: `create /users/spoof/private/profile` with `auth = { uid: 'spoof', token: { email: 'sh7052968@gmail.com', email_verified: false } }`.
7. **UID Spoofing in Payload**: `create /users/u1` with `{ uid: 'victim_uid', displayName: 'Fake', photoUrl: '', createdAt: request.time, updatedAt: request.time }`.
8. **Client-Forged Timestamp**: `create /users/u1` with `createdAt: '2020-01-01T00:00:00Z'` instead of `request.time`.
9. **ID Poisoning (>128 chars or special chars)**: `create /users/u1/favorites/${'a'.repeat(200)}` or invalid characters `app$1`.
10. **Payload Size Exhaustion (1MB String)**: `create /users/u1` with `displayName: 'x'.repeat(10000)`.
11. **Orphaned Favorite Without Parent Profile**: `create /users/u_no_parent/favorites/app1` when `/users/u_no_parent` does not exist (and not created in the same batch).
12. **Blanket Collection Enumeration**: `list /users` or `list /users/u2/favorites` as `'u1'`.
