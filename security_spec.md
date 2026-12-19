# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Ownership**: Every document under `/users/{userId}/...` belongs strictly to `userId == request.auth.uid` with `request.auth.token.email_verified == true`.
2. **Master Gate for Messages**: A message at `/users/{userId}/conversations/{conversationId}/messages/{messageId}` can only be read, created, updated, or deleted if the parent conversation at `/users/{userId}/conversations/{conversationId}` exists (or is created in the same atomic batch via `getAfter`) and has `userId == request.auth.uid`.
3. **Immutable Ownership & Creation Time**: `id`, `userId`, `conversationId`, and `createdAt` can never be changed after creation.
4. **Strict Temporal Integrity**: `createdAt == request.time` on creation and `updatedAt == request.time` on creation and every update.
5. **Bounded Sizes & Strict Keys**: Every string and array is strictly bounded (`title <= 120`, `content <= 32000`, `attachmentNames <= 5`), and no undeclared shadow fields are permitted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly` on update).

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/u1/conversations/c1`.
2. Unverified email user (`email_verified: false`) writing a conversation.
3. Cross-tenant read (`get` or `list`) by `u2` on `/users/u1/conversations`.
4. Identity spoofing on create: `u1` creating `/users/u1/conversations/c1` with `userId: "u2"`.
5. Shadow field injection on create: adding `isAdmin: true` to a conversation or message.
6. Shadow field injection on update: updating `title` along with `userId` or `ghostField`.
7. Client-forged timestamps: `createdAt` or `updatedAt` set to a past client timestamp instead of `request.time`.
8. Mutating `createdAt` or `userId` on update.
9. Oversized ID poisoning: document ID > 128 chars or containing invalid characters (`../`).
10. Oversized payload DoW: `content` > 32000 chars or `attachmentNames` array with > 5 entries.
11. Orphaned message creation: creating a message when parent conversation does not exist and is not created in the same batch.
12. Cross-conversation message spoofing: `conversationId` field inside message does not match `{conversationId}` path segment.
13. Regular user reading/listing `/accountPresence` across other users or reading/writing `/adminMetrics/usageSummary`.
14. Spoofed developer claim with `email_verified: false` attempting to list `/accountPresence` or read/write `/adminMetrics`.
15. Non-developer user reading/writing `/adminCharacter/global`, or developer writing out-of-range slider values (`friendliness: 150`) or oversized `customInstruction` (> 2000 chars).
