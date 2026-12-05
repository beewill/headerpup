import { describe, expect, it } from 'vitest';
import { EMPTY_BADGE_TEXT, badgeTextFor } from '../src/background/badge';
import type { Profile } from '../src/shared/types';

const profile = (hostPatterns: string[], badgeText = 'P'): Profile => ({
  id: 'p',
  name: 'P',
  color: '#007BFF',
  badgeText,
  headers: [{ id: 'h', name: 'X-A', value: '1', op: 'set', enabled: true }],
  hostPatterns,
});

const always = { badgeAlways: true };
const onlyActive = { badgeAlways: false };

describe('badgeTextFor', () => {
  it('no profile -> hidden', () => {
    expect(badgeTextFor(null, always, 'https://a.com/')).toBe('');
  });

  it('option on -> always shows, even without a matching page', () => {
    const p = profile(['example.com']);
    expect(badgeTextFor(p, always, 'https://other.org/')).toBe('P');
    expect(badgeTextFor(p, always, undefined)).toBe('P');
  });

  it('option off -> shows only when the page matches the host patterns', () => {
    const p = profile(['*.example.com']);
    expect(badgeTextFor(p, onlyActive, 'https://x.example.com/')).toBe('P');
    expect(badgeTextFor(p, onlyActive, 'https://other.org/')).toBe('');
    expect(badgeTextFor(p, onlyActive, undefined)).toBe('');
    expect(badgeTextFor(p, onlyActive, 'about:blank')).toBe('');
  });

  it('option off -> empty host patterns match every http(s) page', () => {
    const p = profile([]);
    expect(badgeTextFor(p, onlyActive, 'https://anything.org/')).toBe('P');
    expect(badgeTextFor(p, onlyActive, 'chrome://extensions')).toBe('');
  });

  it('option off -> profile with no enabled headers never shows', () => {
    const p = { ...profile([]), headers: [] };
    expect(badgeTextFor(p, onlyActive, 'https://a.com/')).toBe('');
  });

  it('empty badge text falls back to the blank chip', () => {
    expect(badgeTextFor(profile([], ''), onlyActive, 'https://a.com/')).toBe(EMPTY_BADGE_TEXT);
  });
});
