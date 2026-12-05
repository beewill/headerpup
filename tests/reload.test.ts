import { describe, expect, it } from 'vitest';
import { profileAppliesTo, shouldReload } from '../src/background/reload';
import { defaultState } from '../src/shared/storage';
import type { Profile, State } from '../src/shared/types';

const profile = (id: string, hostPatterns: string[], over: Partial<Profile> = {}): Profile => ({
  id,
  name: id,
  color: '#007BFF',
  badgeText: '',
  headers: [{ id: 'h', name: 'X-A', value: '1', op: 'set', enabled: true }],
  hostPatterns,
  ...over,
});

const state = (profiles: Profile[], active: string | null, reload = true): State => ({
  ...defaultState(),
  profiles,
  activeProfileId: active,
  settings: { reloadOnProfileChange: reload, badgeAlways: false },
});

const A = profile('a', ['*.example.com']);
const B = profile('b', ['*.example.com/testpage']);
const C = profile('c', ['other.org']);
const profiles = [A, B, C];
const url = 'https://x.example.com/testpage/1';

describe('profileAppliesTo', () => {
  it('no profile, non-http, or no headers -> false', () => {
    expect(profileAppliesTo(null, url)).toBe(false);
    expect(profileAppliesTo(A, 'about:blank')).toBe(false);
    expect(profileAppliesTo(profile('z', [], { headers: [] }), url)).toBe(false);
  });
  it('empty patterns match everything; patterns incl. paths are honored', () => {
    expect(profileAppliesTo(profile('z', []), url)).toBe(true);
    expect(profileAppliesTo(B, url)).toBe(true);
    expect(profileAppliesTo(B, 'https://x.example.com/home')).toBe(false);
    expect(profileAppliesTo(C, url)).toBe(false);
  });
});

describe('shouldReload', () => {
  it('does nothing when the setting is off', () => {
    expect(shouldReload(state(profiles, null, false), state(profiles, 'a', false), url)).toBe(false);
  });
  it('reloads on activation and deactivation when the page matches', () => {
    expect(shouldReload(state(profiles, null), state(profiles, 'a'), url)).toBe(true);
    expect(shouldReload(state(profiles, 'a'), state(profiles, null), url)).toBe(true);
  });
  it('skips when the page does not match', () => {
    expect(shouldReload(state(profiles, null), state(profiles, 'c'), url)).toBe(false);
    expect(shouldReload(state(profiles, 'c'), state(profiles, null), url)).toBe(false);
    expect(shouldReload(state(profiles, null), state(profiles, 'b'), 'https://x.example.com/home')).toBe(false);
  });
  it('a switch returns a single boolean when both or either side match', () => {
    expect(shouldReload(state(profiles, 'a'), state(profiles, 'b'), url)).toBe(true);
    expect(shouldReload(state(profiles, 'a'), state(profiles, 'c'), url)).toBe(true); // old matched
    expect(shouldReload(state(profiles, 'c'), state(profiles, 'a'), url)).toBe(true); // new matched
    expect(shouldReload(state(profiles, 'c'), state(profiles, 'b'), 'https://nope.net/')).toBe(false);
  });
  it('ignores edits that do not change the active profile, and missing urls', () => {
    expect(shouldReload(state(profiles, 'a'), state(profiles, 'a'), url)).toBe(false);
    expect(shouldReload(state(profiles, null), state(profiles, 'a'), undefined)).toBe(false);
  });
  it('toggling the setting itself never reloads', () => {
    expect(shouldReload(state(profiles, 'a', false), state(profiles, 'a', true), url)).toBe(false);
  });
});
