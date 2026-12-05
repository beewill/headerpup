import { profileAppliesTo } from './reload';
import type { Profile, Settings } from '../shared/types';

/**
 * Shown when a profile has no badge text. The browser sizes the badge to its
 * text, so a plain space collapses to a thin sliver. Figure spaces (U+2007)
 * are non-collapsing and as wide as a digit, which gives a full-height chip
 * while drawing nothing visible.
 */
export const EMPTY_BADGE_TEXT = '\u2007\u2007';

/** Returns '#000000' or '#ffffff', whichever contrasts better with `hex`. */
export function contrastColor(hex: string): '#000000' | '#ffffff' {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return '#ffffff';
  const lin = (h: string) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin(m[1]!) + 0.7152 * lin(m[2]!) + 0.0722 * lin(m[3]!);
  // Contrast ratio against white vs black.
  return 1.05 / (L + 0.05) > (L + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

/** `setBadgeTextColor` is Firefox-only; Chromium picks a contrasting color itself. */
async function setBadgeTextColor(action: typeof browser.action, color: string, tabId?: number): Promise<void> {
  if (typeof action.setBadgeTextColor === 'function') {
    await action.setBadgeTextColor(tabId === undefined ? { color } : { color, tabId });
  }
}

/** The badge text for `profile`, or '' when it should be hidden. */
export function badgeTextFor(
  profile: Profile | null,
  settings: Pick<Settings, 'badgeAlways'>,
  url: string | undefined,
): string {
  if (!profile) return '';
  if (!settings.badgeAlways && !(url && profileAppliesTo(profile, url))) return '';
  return profile.badgeText || EMPTY_BADGE_TEXT;
}

/**
 * Applies the badge to one tab (`tabId`) or globally (no `tabId`). Per-tab
 * values override the global one and are discarded by the browser on
 * navigation in Chromium, so they are re-applied from tab events.
 */
async function paint(profile: Profile, text: string, tabId?: number): Promise<void> {
  const action = browser.action;
  const scope = tabId === undefined ? {} : { tabId };
  await action.setBadgeText({ text, ...scope });
  if (!text) return;
  await action.setBadgeBackgroundColor({ color: profile.color, ...scope });
  await setBadgeTextColor(action, contrastColor(profile.color), tabId);
}

/**
 * Sets the badge for a single tab. Only meaningful when `badgeAlways`
 * is off; otherwise the global badge applies and this is a no-op.
 */
export async function updateTabBadge(
  profile: Profile | null,
  settings: Settings,
  tabId: number,
  url: string | undefined,
  error: string | null,
): Promise<void> {
  if (error || !profile || settings.badgeAlways) return;
  await paint(profile, badgeTextFor(profile, settings, url), tabId);
}

export async function updateBadge(
  profile: Profile | null,
  settings: Settings,
  error: string | null,
  tabs: { id?: number; url?: string }[] = [],
): Promise<void> {
  const action = browser.action;
  if (error) {
    await action.setBadgeText({ text: '!' });
    await action.setBadgeBackgroundColor({ color: '#c53030' });
    await setBadgeTextColor(action, '#ffffff');
    await action.setTitle({ title: `HeaderPup: error – ${error}` });
    await clearTabBadges(tabs);
    return;
  }
  if (!profile) {
    await action.setBadgeText({ text: '' });
    await action.setTitle({ title: 'HeaderPup: Off' });
    await clearTabBadges(tabs);
    return;
  }
  await action.setTitle({ title: `HeaderPup: ${profile.name}` });
  if (settings.badgeAlways) {
    await paint(profile, badgeTextFor(profile, settings, undefined));
    await clearTabBadges(tabs, profile);
    return;
  }
  // Hidden by default; shown per tab where the profile applies.
  await action.setBadgeText({ text: '' });
  for (const tab of tabs) {
    if (tab.id !== undefined) await updateTabBadge(profile, settings, tab.id, tab.url, null);
  }
}

/**
 * Per-tab overrides persist over the global value, so when leaving per-tab
 * mode they are reset to the profile's badge (or empty) on every known tab.
 */
async function clearTabBadges(tabs: { id?: number }[], profile: Profile | null = null): Promise<void> {
  const text = profile ? profile.badgeText || EMPTY_BADGE_TEXT : '';
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    if (profile) await paint(profile, text, tab.id);
    else await browser.action.setBadgeText({ text, tabId: tab.id });
  }
}
