# Task Plan: Professional Supabase Cloud Accounts

## Goal
Upgrade Latex's existing authentication and account system to use Supabase as the canonical cloud identity and sync backend, while preserving all existing product areas and preventing regressions.

## Next Step
Replace the active legacy-auth adapter with one Electron-safe Supabase account service and add the database/RLS migration that service expects.

## Current Phase
Phase 2

## Phases

### Phase 1: Requirements, Repository, and Existing-Work Discovery
- [x] Capture the requested behavior and security constraints.
- [x] Confirm the working tree is already dirty and must be preserved.
- [x] Map current auth, session, account, IPC, local storage, and chat persistence paths.
- [x] Identify build/test commands and current baseline failures.
- [x] Record findings and implementation gaps.
- **Status:** complete

### Phase 2: Account and Supabase Architecture
- [ ] Consolidate public Supabase configuration and Electron-safe session persistence.
- [ ] Implement/repair canonical account bootstrap, profile handling, role safety, friendly errors, and auth state changes.
- [ ] Implement secure OAuth start/return handling without renderer secrets.
- [ ] Define Supabase schema, RLS, owner bootstrap, and provider owner setup instructions.
- **Status:** in_progress

### Phase 3: Renderer Account Experience
- [ ] Preserve the current visual language while completing sign-in, sign-up, reset-password, social sign-in, guest, and account states.
- [ ] Ensure Account cannot crash for loading, offline, missing-profile, or unauthenticated states.
- [ ] Remove legacy identity fallbacks and normal-user OAuth configuration UI.
- **Status:** pending

### Phase 4: Cloud Data, Switching, and Migration
- [ ] Wire safe profile/preferences/chat synchronization and offline queue behavior into existing storage paths.
- [ ] Clear per-user caches on account switching and protect provider secrets from cloud/plaintext persistence.
- [ ] Add explicit guest-to-account migration choice.
- **Status:** pending

### Phase 5: Verification and Delivery
- [ ] Run typecheck, lint if available, and renderer/Electron builds.
- [ ] Perform feasible runtime/unit checks and inspect shipped artifacts for exposed secrets.
- [ ] Document owner-side Supabase setup and untestable external-provider prerequisites accurately.
- **Status:** pending

## Key Questions
1. Which parts of the requested system already exist in the uncommitted working tree, and which are incomplete or unsafe?
2. How does the current Electron shell support OAuth redirects and durable secure credential storage?
3. What cloud-sync data model can be integrated without altering existing Latex feature behavior?
4. Which provider configuration and live OAuth checks require the owner's Supabase project and cannot be truthfully tested locally?

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Preserve all pre-existing changes unless directly required by this task | The repository is already materially dirty and those edits belong to the user. |
| Use Supabase Auth user IDs as canonical identity | This is the requested authority and avoids email/renderer-controlled identity. |
| Separate source implementation from owner-side Supabase provisioning | OAuth credentials, provider activation, and RLS deployment must remain outside the shipped Electron renderer. |
| Replace the legacy auth/sync adapter with a typed Supabase account service | Casting one auth service into another conceals missing methods and leaves cloud sync on the wrong backend. |
| Keep local provider credentials local-only | No backend vault exists, so cloud-uploading device-bound API-key ciphertext would be unsafe and unusable on another computer. |
| Model guest state explicitly rather than marking a guest authenticated | This prevents guest mode from being confused with a cloud account and preserves a visible sign-in route. |
| Repair baseline type errors in touched/shared surfaces | Successful verification must preserve existing OmniRoute and settings functionality. |

## Errors Encountered
| Error | Attempt | Resolution |
|-------|---------|------------|
| No planning files existed | 1 | Created task-scoped planning files before implementation. |
| Baseline typecheck failed | 1 | Repair duplicate SettingsScreen imports and missing OmniRoute map entries during implementation. |
| Planning patch context mismatch | 1 | Re-read current planning files and applied a narrower patch. |
| Bulk source patch rejected by patch tool | 1 | Apply the same changes as small per-file patches; no source was modified by the rejected patch. |
| Fresh `npm run dist` failed in Vite before packaging | 1 | Convert Vite root/output paths to absolute paths derived from the project root; rerun the full build. |
| Packaging approval rejected by environment usage limit | 1 | Verified source compilers independently; leave the existing installer untouched and report the packaging blocker. |
