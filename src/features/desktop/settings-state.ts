import { signal } from '@preact/signals-react';
export type SettingsSection = 'account' | 'general' | 'backup';
export const settingsOpen = signal(false);
export const settingsSection = signal<SettingsSection>('general');
export const settingsPage = signal('home');
export function openSettings(
  section: SettingsSection = 'general',
  pageId?: string,
) {
  settingsSection.value = section;
  if (pageId) settingsPage.value = pageId;
  settingsOpen.value = true;
}
