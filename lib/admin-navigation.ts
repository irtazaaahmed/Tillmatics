/**
 * Cross-screen navigation for the admin shell.
 *
 * `pos:navigate` already switches tabs (admin-panel.tsx owns the tab state), but a tab
 * like Settings is one long page of bands, so "Manage in Settings" dropped you at the
 * top and made you hunt for the hardware you clicked. These helpers carry a band id
 * alongside the tab, and the Settings page consumes it — either from the live event, or
 * from the pending slot if it still had to mount first.
 */

/** Fired by the shell's tab switcher; same event, extra `section` key. */
export const SETTINGS_SECTION_EVENT = 'pos:settings-section';

/** Band ids on the Settings page, so a caller cannot deep-link to nothing. */
export const SETTINGS_SECTIONS = ['printers', 'kds-stations'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

let pendingSection: SettingsSection | null = null;

/**
 * Jump to a band on the Settings page. The tab may need mounting before it can scroll,
 * so the target is parked in `pendingSection` as well as announced — SettingsScreen
 * takes whichever arrives first and clears it.
 */
export function openSettingsSection(section: SettingsSection) {
  pendingSection = section;
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'settings' } }));
  window.dispatchEvent(new CustomEvent(SETTINGS_SECTION_EVENT, { detail: { section } }));
}

/** Read and clear the parked target — a second call returns null. */
export function takePendingSettingsSection(): SettingsSection | null {
  const found = pendingSection;
  pendingSection = null;
  return found;
}

/** The element id a band must carry to be linkable. */
export const settingsSectionId = (section: SettingsSection) => `settings-${section}`;
