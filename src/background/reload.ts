import { matchesUrl } from '../shared/glob';
import { effectiveHeaders } from './rules';
import type { Profile, State } from '../shared/types';

/**
 * True when `profile` would modify requests for `url`. Profiles with no
 * enabled headers never modify anything, and empty host patterns mean "all".
 */
export function profileAppliesTo(profile: Profile | null, url: string): boolean {
  if (!profile) return false;
  if (!/^https?:/i.test(url)) return false;
  if (effectiveHeaders(profile.headers).length === 0) return false;
  const patterns = profile.hostPatterns.map((p) => p.trim()).filter(Boolean);
  return patterns.length === 0 || patterns.some((p) => matchesUrl(p, url));
}

function activeOf(state: State | null): Profile | null {
  return state?.profiles.find((p) => p.id === state.activeProfileId) ?? null;
}

/**
 * Whether a tab at `url` should reload after the state change `prev` -> `next`.
 * Only activation changes count (profile edits do not). A single decision
 * covers both the profile being left and the one being entered, so a
 * switch between two matching profiles yields one reload, not two.
 */
export function shouldReload(prev: State | null, next: State, url: string | undefined): boolean {
  if (!url || !next.settings.reloadOnProfileChange) return false;
  if ((prev?.activeProfileId ?? null) === next.activeProfileId) return false;
  return profileAppliesTo(activeOf(prev), url) || profileAppliesTo(activeOf(next), url);
}
