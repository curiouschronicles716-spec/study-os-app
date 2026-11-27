/**
 * Security Rules Test Specification (Dirty Dozen Verification Suite)
 * Run against Firebase Emulator Suite (@firebase/rules-unit-testing) when testing locally.
 */
import { readFileSync } from 'node:fs';

export const DIRTY_DOZEN_CASES = [
  { name: '1. Unauthenticated access to user profile', auth: null, path: 'users/u1', op: 'get', expected: 'PERMISSION_DENIED' },
  { name: '2. Unverified email write blocked', auth: { uid: 'u1', email_verified: false }, path: 'users/u1/subjects/1', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: '3. Cross-tenant list blocked', auth: { uid: 'u2', email_verified: true }, path: 'users/u1/studyTasks', op: 'list', expected: 'PERMISSION_DENIED' },
  { name: '4. Cross-tenant ownerId spoof blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/subjects/1', op: 'create', payload: { ownerId: 'u2' }, expected: 'PERMISSION_DENIED' },
  { name: '5. Ghost field injection blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1', op: 'create', payload: { role: 'admin' }, expected: 'PERMISSION_DENIED' },
  { name: '6. Oversized document ID (>128 chars) blocked', auth: { uid: 'u1', email_verified: true }, path: `users/u1/subjects/${'x'.repeat(200)}`, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: '7. Invalid document ID characters blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/subjects/bad$id', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: '8. Type poisoning on task update blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/studyTasks/1', op: 'update', payload: { estimatedMinutes: 'invalid' }, expected: 'PERMISSION_DENIED' },
  { name: '9. Oversized subject name (>180 chars) blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/subjects/1', op: 'create', payload: { name: 'a'.repeat(500) }, expected: 'PERMISSION_DENIED' },
  { name: '10. Client-forged createdAt timestamp blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/subjects/1', op: 'create', payload: { createdAt: new Date(0) }, expected: 'PERMISSION_DENIED' },
  { name: '11. Mutating immutable ownerId on update blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/subjects/1', op: 'update', payload: { ownerId: 'u2' }, expected: 'PERMISSION_DENIED' },
  { name: '12. Unbounded blockedApps array (>60) blocked', auth: { uid: 'u1', email_verified: true }, path: 'users/u1/settings/main', op: 'update', payload: { blockedApps: Array(80).fill('App') }, expected: 'PERMISSION_DENIED' },
] as const;

export function verifyRulesFileExists(): boolean {
  const content = readFileSync('firestore.rules', 'utf8');
  return content.includes("rules_version = '2';") && content.includes('email_verified == true');
}
