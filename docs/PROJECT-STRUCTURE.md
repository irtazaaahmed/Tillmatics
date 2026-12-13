# Tillmatics POS ERP — project structure

Cleaned up 2026-12-14 (lead-directed). One app, one entry point: `pnpm app` (dev) or `pnpm app:prod` (fast till mode).

## Folders (keep — these are the product)

| Folder | What it is |
|---|---|
| `app/` | Next.js routes/screens (cashier, inventory, KDS, operations, admin) + `app/api/` |
| `components/` | UI screens and shared components (cashier, admin, staff, accounting, reports…) |
| `lib/` | Business logic stores (`*-store.ts`), money/tax/backup math, session + PIN security |
| `services/` | Cross-screen actions (orderActions, refunds, sync, WhatsApp) |
| `hooks/` | React hooks |
| `types/` | Shared TypeScript types |
| `electron/` | Desktop shell (`main.cjs`, recovery screen) — the till window |
| `scripts/` | Launchers (`app-run.mjs` = `pnpm app`), dev server runner, manual-tests/, legacy-launchers/ |
| `public/` | Static assets (icons, awning/logo images) |
| `docs/` | Project documents (this file, reliability/credit/attendance guides) |
| `__tests__/` | Runnable `.check.mjs` checks (run with bundled node, e.g. `node __tests__/tax-rollup.check.mjs`) |
| `backups/` | Backup JSON exports — data, do not delete |
| `.till-profile/` | Electron profile for isolated dev launches (`TILLMATICS_PROFILE_DIR`) — till localStorage lives here in that mode |
| `.next/` | Build/dev cache — keep (deleting makes the next launch slower) |
| `node_modules/` | Dependencies (pnpm) — keep |

Sibling app: `waiter-app/` (Expo mobile waiter app) at the workspace root — separate codebase, keep.

## Launching fast

- Daily till use: `pnpm app:prod` — rebuilds only when source is newer, then serves the production build (measured login ≈0.4s vs ≈20s cold dev compile).
- Development: `pnpm app` — hot reload, slower first load per page.
- Shell env (in this harness shell): clear `ELECTRON_RUN_AS_NODE` (it makes Electron act like plain Node) and set `TILLMATICS_PROFILE_DIR` to the project's `.till-profile` so the shell never collides with other Electron apps' profiles.

## Removed in cleanup (2026-12-14)

Deleted (regenerable / in git history): 264 `*.bak` editor copies, `.qoder-backups/`, `dist/` build output (~3.1 GB), project `dev-logs/`, root `ovd-*.tmp.png` screenshots, `debug-test6.mjs`, `tour.tmp.mjs`, `ovd-shot.tmp.mjs`, `__snap.mjs`, duplicate `package-lock.json` (pnpm-lock is the standard), `tsconfig.tsbuildinfo`.

Moved (not deleted): root guides → `docs/`; manual credit tests → `scripts/manual-tests/`; legacy `.cmd` launchers → `scripts/legacy-launchers/`.

Archived at workspace root `_archive/` (reversible — move back any time): all personal CV/proposal files (`_archive/personal-files/`, 42 files) and unrelated session folders (`_archive/session-folders/`: `app`, `beta-contacts-work`, `dev-logs`, `icon-inspect`, `reference-tools`).
