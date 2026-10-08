# Findings & Decisions

## Requirements
- Preserve Latex's existing UI, architecture, and all non-account functionality.
- Make Supabase Auth and `auth.users.id` the sole identity authority for email/password plus Google, GitHub, and Microsoft/Azure sign-in.
- Persist Electron sessions safely across launches, retain guest mode, and support explicit guest-to-account migration.
- Create cloud profiles, user-scoped/RLS-protected data, friendly error states, account switching hygiene, and safe cloud synchronization.
- Never ship a Supabase service-role key or provider secret to the renderer, and never expose owner OAuth configuration to normal users.

## Research Findings
- The project is an Electron/Vite TypeScript application with existing Supabase-related source files: `src/main/supabaseAuth.ts`, `src/main/authService.ts`, `src/main/syncService.ts`, `src/config/supabaseConfig.ts`, `src/shared/accountTypes.ts`, `src/renderer/src/components/AccountSettings.tsx`, and `src/renderer/src/components/WelcomeScreen.tsx`.
- The worktree is already dirty across core/main/renderer source and build/package artifacts. Those changes must be treated as pre-existing until ownership and relevance are established.
- No prior planning files were present at the workspace root.
- `@supabase/supabase-js` is already declared in `package.json`.
- The preload bridge already exposes account state, email login/register/reset/logout, sync methods, and one Google-specific method; it also exposes legacy owner OAuth configuration IPC that normal product code should not need.
- Existing `src/config/googleAuth.ts` and `src/server/*` implement a separate Google/custom JSON-server path, which conflicts with the requested single Supabase authority and must be carefully retired from the active flow rather than copied forward.
- The current Supabase config permits a per-install writable config file. This must be assessed against the requirement that provider/application configuration belongs to the owner deployment rather than ordinary users.
- `SupabaseAuthService` already stores an encrypted serialized session with Electron `safeStorage`, initializes with a Supabase client in the main process, and maps some email/password/Google/reset flows into friendly UI messages. Its current configuration has `persistSession: false` because it owns the secure persistence layer.
- The existing Supabase implementation currently derives the owner role from an email comparison and only starts Google OAuth. Both conflict with the requested backend/profile-based role authority and three-provider architecture.
- `SyncService` is wired to the legacy `AuthService` HTTP API rather than the Supabase service, makes requests to a custom server, and leaves provider-key synchronization as a placeholder. It cannot satisfy the requested Supabase/RLS cloud sync without replacement or a compatibility adapter.
- The shared account types lack profile, connected-provider, guest/offline, and migration-choice state needed by the requested UX.
- `main.ts` currently starts a local JSON account server even when Supabase is configured, then casts the Supabase service into the legacy `AuthService` interface for sync. This leaves active sync pointed at a local HTTP server instead of Supabase.
- `main.ts` also exposes Google OAuth configuration loading and owner IPC backed by the local server. This violates the request to keep provider credentials/configuration out of the normal application flow.
- The app has no Electron deep-link callback handler for `latex://auth-callback`; the Google OAuth start flow opens a browser but cannot securely exchange a returned PKCE code in the current source.
- The welcome UI implements email/password/reset and a conditional Google button, but lacks GitHub/Microsoft buttons and hides rather than gracefully disables unavailable providers. It calls guest mode “Continue without account” and treats it as authenticated state with no user, rather than a first-class guest state.
- The account screen safely handles a null user, but it cannot open sign-in from guest mode, lacks real profile/provider/creation-date data, and presents migration as an immediate action instead of an explicit choice after a guest signs in.
- `AppStore` stores settings, conversations, and encrypted local provider keys in one application-wide Electron store. Its conversation IPC handlers do not currently notify cloud sync after a save/delete, so continuous chat synchronization is not active.
- Main-process account startup executes before window creation, and a Supabase-configured startup still initializes the local server and makes it the sync endpoint. The safe integration point is to initialize one Supabase account service before creating the window, then construct a Supabase-native sync service from it.
- `SettingsScreen` has active owner-only Google client-ID forms that call renderer-exposed owner IPC. These must be removed from the product UI and replaced with non-secret provider/status guidance.
- Provider API keys use Electron `safeStorage` when available, but a base64 fallback exists. Cloud sync must not attempt to upload these keys; only non-sensitive provider metadata belongs in Supabase.
- The renderer loads general settings/conversations independently of account state. Auth-state events currently preserve the previous user object when an unauthenticated event has no user, which can leak stale account information during switching.
- `tsconfig.main.json` includes both `src/main` and `src/server`, so legacy custom account/server code is compiled into the Electron main build even if it is not called. The active implementation should stop importing it, and compile scope/dead code needs review before delivery.
- The account settings page duplicates account UI instead of using the separate `AccountSettings` component. The active `SettingsScreen` account page contains the owner OAuth form and needs the functional replacement.
- `AppStore` has a single global settings/conversation/key namespace. It must gain account/guest scoping or an explicit swap-and-clear boundary so a newly signed-in account cannot render another account's cached data.
- Provider credentials currently use an insecure base64 fallback when Electron secure storage is unavailable. Cloud code will not read, transport, or synchronize those values.

## Technical Decisions
| Decision | Rationale |
|----------|-----------|
| Audit existing implementation before editing | Several likely task-related files are already untracked or modified, so rewriting first risks overwriting valuable work. |
| Keep owner secrets/configuration out of code and document deployment separately | Electron renderer code is not a safe place for service-role or OAuth provider credentials. |
| Treat live social-provider confirmation as contingent on owner Supabase configuration | The application can implement flows without falsely claiming unconfigured external OAuth providers work. |
| Audit and replace legacy custom-auth code only at active call sites | A large amount of pre-existing code is unrelated or in progress; targeted integration avoids breaking Latex features. |
| Keep session persistence in the Electron main process with `safeStorage` | This better meets the Electron persistence requirement than renderer `localStorage`, while allowing Supabase's session APIs to refresh tokens. |
| Replace the legacy auth/sync adapter with a typed Supabase account service | Casting one auth service into another conceals missing methods and leaves cloud sync on the wrong backend. |
| Keep local provider credentials local-only in this change | The specification prefers a secure vault; no backend vault exists in the repository, so uploading encrypted-at-rest-but-device-bound values would not produce a useful or safely recoverable cloud feature. |
| Model guest state explicitly rather than marking a guest authenticated | This prevents guest mode from being confused with a cloud account and permits an accessible “sign in to sync” route. |
| Repair known baseline renderer type errors as part of this change | Duplicate imports and incomplete provider maps block all requested builds and are safe compatibility fixes. |
| Scope local account data by authenticated user ID | Selecting a separate cache before emitting an auth change prevents User A's chats, preferences, and local credentials appearing for User B. |
| Use Supabase's async storage interface with Electron safeStorage | This retains Supabase PKCE/session behavior while avoiding renderer localStorage and raw token exposure. |

## Issues Encountered
| Issue | Resolution |
|-------|------------|
| Repository starts with numerous uncommitted edits | Will isolate only task-related changes and avoid cleanup/reset operations. |
| Search output was too large for one inspection | Will inspect focused files and call paths in smaller batches. |
| PowerShell did not expand `tsconfig*.json` for `rg` | 1 | Use explicit config paths in subsequent searches. |
| Baseline `npm run typecheck` fails | Duplicate imports in `SettingsScreen.tsx` and required OmniRoute map entries are missing in three renderer files; repair them before final verification. |
| Initial local package-type lookup used a non-existent `@supabase/gotrue-js` path | The installed package is `@supabase/auth-js`; use its local declarations if an explicit storage type is needed. |
| Bulk source patch was rejected before application | No source changed; split the planned foundation refactor into per-file patches. |

## Resources
- User requirements: `C:\Users\user\.codex\attachments\6f26bb18-c681-4824-a2ae-8a6c45f111fa\pasted-text.txt`
- Current source candidates: `src/main/supabaseAuth.ts`, `src/main/authService.ts`, `src/main/syncService.ts`, `src/config/supabaseConfig.ts`, `src/renderer/src/components/AccountSettings.tsx`, `src/renderer/src/components/WelcomeScreen.tsx`

## Visual/Browser Findings
- No UI/browser inspection performed yet.
