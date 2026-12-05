import { hasStoredState, loadState, loadStatus, migrate, saveState, saveStatus, starterState } from '../shared/storage';
import { shouldReload } from './reload';
import { STATE_KEY, type Profile, type State } from '../shared/types';
import { updateBadge, updateTabBadge } from './badge';
import { apply } from './rules';

/**
 * Rebuilds DNR rules and the badge from stored state. Calls are serialized so
 * rapid state changes can never interleave their getDynamicRules/update steps.
 */
let queue: Promise<void> = Promise.resolve();

function refresh(): Promise<void> {
  queue = queue.then(doRefresh, doRefresh);
  return queue;
}

async function doRefresh(): Promise<void> {
  const state = await loadState();
  let error: string | null = null;
  try {
    await apply(state);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    console.error('HeaderPup: failed to apply rules', e);
  }
  await saveStatus({ error, at: Date.now() });
  const tabs = await browser.tabs.query({});
  await updateBadge(activeProfile(state), state.settings, error, tabs);
}

function activeProfile(state: State): Profile | null {
  return state.profiles.find((p) => p.id === state.activeProfileId) ?? null;
}

/**
 * Re-evaluates one tab's badge (for "always show active profile badge"
 * being off). Chromium drops per-tab badge text on navigation, so this runs on
 * every tab update. Serialized with `refresh` so the two never interleave.
 */
function refreshTab(tabId: number, url?: string): void {
  queue = queue.then(async () => {
    try {
      const [state, status] = await Promise.all([loadState(), loadStatus()]);
      const tab = url === undefined ? await browser.tabs.get(tabId) : { url };
      await updateTabBadge(activeProfile(state), state.settings, tabId, tab.url, status?.error ?? null);
    } catch {
      // Tab closed before we could update it.
    }
  });
}

async function cycleProfile(): Promise<void> {
  const state = await loadState();
  const ids = [null, ...state.profiles.map((p) => p.id)];
  const i = ids.indexOf(state.activeProfileId);
  const next = ids[(i + 1) % ids.length] ?? null;
  await saveState({ ...state, activeProfileId: next });
  // storage.onChanged triggers the refresh.
}

browser.runtime.onInstalled.addListener((details) => {
  void (async () => {
    // Seed example profiles only on a genuine first install with no stored
    // data, so updates and users who deleted their profiles are untouched.
    if (details.reason === 'install' && !(await hasStoredState())) {
      await saveState(starterState());
    }
    await refresh();
  })();
});
browser.runtime.onStartup.addListener(() => void refresh());

/**
 * Reloads the active tab of each window when the profile change affects its
 * page. Waits for `refresh` first so the reloaded request already carries the
 * new rules.
 */
async function reloadAffectedTabs(prevRaw: unknown, nextRaw: unknown): Promise<void> {
  const prev = prevRaw === undefined ? null : migrate(prevRaw);
  const next = migrate(nextRaw);
  if (!next.settings.reloadOnProfileChange || (prev?.activeProfileId ?? null) === next.activeProfileId) return;
  await refresh();
  const tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  for (const tab of tabs) {
    if (tab.id !== undefined && shouldReload(prev, next, tab.url)) {
      await browser.tabs.reload(tab.id, { bypassCache: true });
    }
  }
}

browser.storage.onChanged.addListener((changes, area) => {
  const change = area === 'local' ? changes[STATE_KEY] : undefined;
  if (!change) return;
  void refresh();
  void reloadAffectedTabs(change.oldValue, change.newValue).catch((e) =>
    console.error('HeaderPup: failed to reload tab', e),
  );
});

browser.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url !== undefined || info.status === 'loading' || info.status === 'complete') refreshTab(tabId, tab.url);
});
browser.tabs.onActivated.addListener(({ tabId }) => refreshTab(tabId));

browser.commands.onCommand.addListener((command) => {
  if (command === 'cycle-profile') void cycleProfile();
});

// Event pages can be woken for any reason; make sure rules match state.
void refresh();
