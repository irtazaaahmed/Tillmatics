# Tillmatics desktop

Build the Windows installer from the project root with `npm run desktop:package`.
It builds and typechecks the current source, bundles the Next service and existing
Electron runtime, verifies release files, and creates an offline IExpress `.exe`
under `dist`. No separately installed Node.js is needed on the restaurant terminal.
The build stops if source files change while it is building. The installer is
unsigned; a public release still needs a publisher signing certificate.

Run the installer after closing Tillmatics. Open the desktop shortcut to start the
bundled service and login screen. The service uses `http://localhost:3000` and
checks a private startup token before attaching. An occupied port produces recovery,
never a different origin or a connection to another application's data.

The existing `%APPDATA%\Electron` profile is retained, including localStorage,
IndexedDB backups, settings, encrypted secrets and the durable JSON mirror. Do not
delete this folder during repair or uninstall. `TILLMATICS_PROFILE_DIR` supports an
explicit absolute isolated profile for testing; leave it unset for normal use.

The installer uses per-user versioned releases in `%LOCALAPPDATA%\Tillmatics`.
An upgrade verifies every payload file and copies and verifies the existing profile
before changing the active release. Failed verification keeps the old version active.
The Start menu's **Tillmatics - Previous Version** shortcut validates and reactivates
the previous release without deleting business data. This reverts application files,
not transactions; future database migrations must retain compatible rollback rules.

Recovery offers retry and diagnostic logs. Save errors retain pending changes and
offer retry; leaving with unsaved changes requires an explicit choice. Invalid disk
storage blocks startup and preserves the file instead of opening an empty till.
The previous valid JSON file is retained as `pos-erp-storage.json.bak`.

Diagnostics:

- `%APPDATA%\Electron\desktop-logs`: bounded state/error-code logs, without payloads,
  URLs, credentials or renderer contents.
- `%APPDATA%\Electron\crash-reports`: local native crash reports; no remote uploads.
- `%LOCALAPPDATA%\Tillmatics\launcher.log`: release and native exit code, including
  failures before the application initializes.
- `%LOCALAPPDATA%\Tillmatics\upgrade-backups`: verified pre-upgrade profile copies.

Checks: `node __tests__/app-run.check.mjs`, `node __tests__/desktop-runtime.check.mjs`,
`node __tests__/desktop-recovery.check.mjs`, `node __tests__/desktop-storage-sync.check.mjs`,
`node __tests__/desktop-package.check.mjs`. Native recovery smoke:
`node __tests__/desktop-recovery-ui.check.mjs` (uses an isolated temporary profile).

The automated isolated Electron launcher exits `0x80000003` in the restricted
execution environment. The existing Electron desktop login and native recovery
retry were verified through the Windows desktop. Launching the new packaged
executable still requires the desktop tool's per-application approval; that prompt
timed out. Installed startup, renderer crash recovery and upgrade smoke remain
target-terminal release checks. The installer is not yet signed for public release.
