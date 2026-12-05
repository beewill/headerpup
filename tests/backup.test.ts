import { describe, expect, it } from 'vitest';
import { backupFilename, parseBackup, serializeBackup } from '../src/shared/backup';
import { starterState } from '../src/shared/storage';

describe('backup', () => {
  it('round-trips profiles, settings and the active profile', () => {
    const s = starterState();
    s.activeProfileId = s.profiles[1]!.id;
    s.settings.reloadOnProfileChange = true;
    s.profiles[0]!.hostPatterns = ['*.example.com/testpage'];
    const r = parseBackup(serializeBackup(s));
    expect(r.error).toBeNull();
    expect(r.state).toEqual(s);
  });

  it('rejects invalid JSON and foreign files', () => {
    expect(parseBackup('{nope').error).toMatch(/JSON/);
    expect(parseBackup('[]').error).toMatch(/backup/);
    expect(parseBackup('{"profiles":[]}').error).toMatch(/backup/);
    expect(parseBackup('{"format":"headerpup-backup"}').error).toMatch(/profiles/);
  });

  it('sanitizes bad content and drops a dangling active id', () => {
    const r = parseBackup(
      JSON.stringify({
        format: 'headerpup-backup',
        profiles: [{ id: 'p', name: 'N', color: 'bad', headers: [{ name: 'A', op: 'zzz' }], hostPatterns: ['a', 3] }],
        activeProfileId: 'gone',
        settings: { reloadOnProfileChange: 'yes' },
      }),
    );
    expect(r.state?.profiles[0]).toMatchObject({ color: '#007BFF', hostPatterns: ['a'] });
    expect(r.state?.activeProfileId).toBeNull();
    expect(r.state?.settings.reloadOnProfileChange).toBe(false);
  });

  it('names the file by date', () => {
    expect(backupFilename(new Date('2026-12-03T10:00:00Z'))).toBe('headerpup-backup-2026-12-03.json');
  });
});
