import { migrate } from './storage';
import type { State } from './types';

/** File format marker so unrelated JSON files are rejected on import. */
export const BACKUP_FORMAT = 'headerpup-backup';

export type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  profiles: State['profiles'];
  settings: State['settings'];
  activeProfileId: string | null;
};

/** Pure: state -> JSON text for a backup file. */
export function serializeBackup(state: State, now: Date = new Date()): string {
  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    profiles: state.profiles,
    settings: state.settings,
    activeProfileId: state.activeProfileId,
  };
  return JSON.stringify(backup, null, 2) + '\n';
}

export type ParsedBackup = { state: State; error: null } | { state: null; error: string };

/**
 * Pure: backup JSON text -> normalized State. Content is sanitized through
 * `migrate`, so malformed fields are repaired rather than trusted.
 */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: null, error: 'File is not valid JSON.' };
  }
  if (typeof raw !== 'object' || raw === null || (raw as { format?: unknown }).format !== BACKUP_FORMAT) {
    return { state: null, error: 'File is not a HeaderPup backup.' };
  }
  if (!Array.isArray((raw as { profiles?: unknown }).profiles)) {
    return { state: null, error: 'Backup contains no profiles list.' };
  }
  return { state: migrate(raw), error: null };
}

/** `headerpup-backup-2026-12-03.json` */
export function backupFilename(now: Date = new Date()): string {
  return `headerpup-backup-${now.toISOString().slice(0, 10)}.json`;
}
