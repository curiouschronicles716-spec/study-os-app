# Study OS — Firestore Security Specification (Phase 0)

## 1. Core Data Invariants
1. **Strict Multi-Tenant Ownership**: Every user document and subcollection record under `/users/{userId}/...` belongs solely to `userId` (`request.auth.uid == userId`), and every record embeds `ownerId == request.auth.uid`.
2. **Email Verification Gate**: All reads and writes of user data require `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate**: All subcollection creations verify `exists(/databases/$(database)/documents/users/$(userId))` so orphaned subcollection records cannot be created without an initialized user profile.
4. **Immutable Ownership & Temporal Integrity**: `ownerId` and `createdAt` cannot change after creation; `createdAt == request.time` on create and `updatedAt == request.time` on update.
5. **Anti-Update-Gap & Strict Schema Enforcement**: Every write (`create` and `update`) calls a dedicated `isValid[Entity](data)` helper enforcing exact allowed keys (`hasAll` + `hasOnly`), strict primitive types, string `.size()` bounds, bounded array sizes, and `affectedKeys().hasOnly(...)` on update.
6. **PII Isolation**: `/users/{userId}` forbids `list` queries (`allow list: if false;`) and restricts `get` strictly to `isVerifiedOwner(userId)`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Read/Write**: `getDoc('/users/u1/subjects/1')` with `auth == null`.
2. **Unverified Email Write**: `setDoc('/users/u1/subjects/1', {...})` with `email_verified: false`.
3. **Cross-Tenant Read/List**: User `u2` calling `getDocs('/users/u1/studyTasks')`.
4. **Cross-Tenant Ownership Spoof**: User `u1` creating `/users/u1/subjects/1` with `ownerId: 'u2'`.
5. **Shadow / Ghost Field Injection**: User `u1` adding `isAdmin: true` or `role: 'admin'` to `/users/u1` or `/users/u1/settings/main`.
6. **Oversized Path ID Poisoning**: Creating `/users/u1/subjects/${'a'.repeat(300)}`.
7. **Invalid Path ID Characters**: Creating `/users/u1/subjects/bad$id!`.
8. **Type Poisoning on Update**: Updating `StudyTask.estimatedMinutes` from number to `"999999"` string.
9. **String Size Exhaustion**: Writing `Subject.name` with length `> 180` or `Topic.notes` with length `> 8000`.
10. **Client-Spoofed Timestamp**: Creating a document with `createdAt: Timestamp.fromMillis(0)` instead of `serverTimestamp()`.
11. **Immutable Field Mutation**: Updating `Subject.ownerId` or `Subject.createdAt` after creation.
12. **Unbounded Array Attack**: Writing `UserSettings.blockedApps` with `> 60` items or `CustomTargetPlan.selectedChapterIds` with `> 300` items.
