import { backupFilename, parseBackup, serializeBackup } from '../shared/backup';
import { describePermissions, hasHostPermission, requestHostPermission } from '../shared/permissions';
import {
  createProfile,
  deleteProfile,
  duplicateHeaderNames,
  duplicateProfile,
  moveProfile,
  newHeaderRule,
  patchProfile,
} from '../shared/profiles';
import { defaultState, loadState, loadStatus, updateState } from '../shared/storage';
import { STATE_KEY, STATUS_KEY, type HeaderRule, type Profile, type State } from '../shared/types';
import {
  parsePatterns,
  validateBadgeText,
  validateColor,
  validateHeaderName,
  validatePatterns,
  validateProfileName,
  type ValidationResult,
} from '../shared/validate';

const SAVE_DELAY_MS = 300;

let state: State = defaultState();
let selectedId: string | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const profilesEl = $('profiles');
const editorEl = $('editor');

// ---------- helpers ----------

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: cls, ...rest } = props;
  Object.assign(node, rest);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

function selected(): Profile | undefined {
  return state.profiles.find((p) => p.id === selectedId);
}

/** Applies `fn` to the freshest stored state and keeps the local copy in sync. */
async function mutate(fn: (s: State) => State): Promise<void> {
  state = await updateState(fn);
}

/**
 * Wires an input so it validates immediately (inline error) and saves,
 * debounced, only when valid. Invalid input blocks only this field.
 */
function bindField(
  input: HTMLInputElement | HTMLTextAreaElement,
  errorEl: HTMLElement,
  validate: (v: string) => ValidationResult,
  save: (v: string) => void | Promise<void>,
): void {
  const debounced = debounce((v: string) => void save(v), SAVE_DELAY_MS);
  input.addEventListener('input', () => {
    const v = input.value;
    const error = validate(v);
    errorEl.textContent = error ?? '';
    input.classList.toggle('invalid', error !== null);
    if (!error) debounced(v);
  });
}

// ---------- banners ----------

async function refreshPermission(): Promise<void> {
  $('permission').hidden = await hasHostPermission();
}

async function refreshStatus(): Promise<void> {
  const status = await loadStatus();
  const box = $('dnr-error');
  box.hidden = !status?.error;
  box.textContent = status?.error ? `Failed to apply header rules: ${status.error}` : '';
}

$('grant').addEventListener('click', async () => {
  const result = await requestHostPermission();
  await refreshPermission();
  // Show what happened so a silent failure is diagnosable.
  const detail = $('permission-detail');
  if (result.granted) {
    detail.textContent = '';
    return;
  }
  const outcome = result.error ? `Request failed: ${result.error}` : 'Request was declined.';
  detail.textContent = `${outcome} [${await describePermissions()}]`;
});

// ---------- profile list ----------

function renderList(): void {
  profilesEl.replaceChildren(
    ...state.profiles.map((p) => {
      const li = el('li', { class: p.id === selectedId ? 'selected' : '' });
      const swatch = el('span', { class: 'swatch' });
      swatch.style.background = p.color;
      li.append(swatch, el('span', { class: 'name', textContent: p.name }));
      if (p.id === state.activeProfileId) li.append(el('span', { class: 'active-tag', textContent: 'active' }));
      li.addEventListener('click', () => select(p.id));
      return li;
    }),
  );
  if (state.profiles.length === 0) {
    profilesEl.append(el('li', { class: 'empty', textContent: 'No profiles yet.' }));
  }
}

function select(id: string | null): void {
  selectedId = id;
  renderList();
  renderEditor();
}

$('add-profile').addEventListener('click', async () => {
  let id = '';
  await mutate((s) => {
    const r = createProfile(s);
    id = r.profile.id;
    return r.state;
  });
  select(id);
});

// ---------- settings ----------

const reloadSetting = $<HTMLInputElement>('setting-reload');
reloadSetting.addEventListener('change', () => {
  const reloadOnProfileChange = reloadSetting.checked;
  void mutate((s) => ({ ...s, settings: { ...s.settings, reloadOnProfileChange } }));
});

const badgeActiveSetting = $<HTMLInputElement>('setting-badge-active');
badgeActiveSetting.addEventListener('change', () => {
  const badgeAlways = badgeActiveSetting.checked;
  void mutate((s) => ({ ...s, settings: { ...s.settings, badgeAlways } }));
});

function renderSettings(): void {
  reloadSetting.checked = state.settings.reloadOnProfileChange;
  badgeActiveSetting.checked = state.settings.badgeAlways;
}

// ---------- export / import ----------

const backupMsg = $('backup-msg');
const importFile = $<HTMLInputElement>('import-file');

function showBackupMessage(text: string, isError = false): void {
  backupMsg.textContent = text;
  backupMsg.classList.toggle('error', isError);
}

$('export').addEventListener('click', () => {
  // Read the freshest stored copy so pending debounced edits aren't missed.
  void loadState().then((s) => {
    const blob = new Blob([serializeBackup(s)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: backupFilename() });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showBackupMessage(`Exported ${s.profiles.length} profile${s.profiles.length === 1 ? '' : 's'}.`);
  });
});

$('import').addEventListener('click', () => importFile.click());

importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = ''; // allow re-importing the same file
  if (!file) return;
  const result = parseBackup(await file.text());
  if (result.error !== null) {
    showBackupMessage(`Import failed: ${result.error}`, true);
    return;
  }
  const incoming = result.state;
  const n = incoming.profiles.length;
  if (!confirm(`Replace all current profiles and settings with ${n} profile${n === 1 ? '' : 's'} from "${file.name}"?`)) {
    return;
  }
  await mutate(() => incoming);
  selectedId = incoming.activeProfileId ?? incoming.profiles[0]?.id ?? null;
  renderList();
  renderSettings();
  renderEditor();
  showBackupMessage(`Imported ${n} profile${n === 1 ? '' : 's'}.`);
});

// ---------- editor ----------

function renderEditor(): void {
  const p = selected();
  if (!p) {
    editorEl.replaceChildren(
      el('p', { class: 'empty', textContent: state.profiles.length ? 'Select a profile to edit.' : 'Create a profile to get started.' }),
    );
    return;
  }
  const id = p.id;

  // Toolbar: activate / duplicate / reorder / delete
  const toolbar = el('div', { class: 'toolbar' });
  const isActive = state.activeProfileId === id;
  const activate = el('button', { type: 'button', class: isActive ? 'btn' : 'btn primary', textContent: isActive ? 'Deactivate' : 'Activate' });
  activate.addEventListener('click', () =>
    void mutate((s) => ({ ...s, activeProfileId: s.activeProfileId === id ? null : id })),
  );
  const dup = el('button', { type: 'button', class: 'btn', textContent: 'Duplicate' });
  dup.addEventListener('click', async () => {
    let newId: string | null = null;
    await mutate((s) => {
      const r = duplicateProfile(s, id);
      newId = r.profile?.id ?? null;
      return r.state;
    });
    if (newId) select(newId);
  });
  const up = el('button', { type: 'button', class: 'btn', textContent: '↑ Up' });
  up.addEventListener('click', () => void mutate((s) => moveProfile(s, id, -1)));
  const down = el('button', { type: 'button', class: 'btn', textContent: '↓ Down' });
  down.addEventListener('click', () => void mutate((s) => moveProfile(s, id, 1)));
  const del = el('button', { type: 'button', class: 'btn danger', textContent: 'Delete' });
  del.addEventListener('click', async () => {
    if (!confirm(`Delete profile "${p.name}"?`)) return;
    await mutate((s) => deleteProfile(s, id));
    select(state.profiles[0]?.id ?? null);
  });
  toolbar.append(activate, dup, up, down, el('span', { class: 'spacer' }), del);

  const titleEl = el('div', { class: 'editor-title' });
  const titleSwatch = el('span', { class: 'swatch lg' });
  titleSwatch.style.background = p.color;
  const titleH1 = el('h1', { textContent: p.name });
  titleEl.append(titleSwatch, titleH1);
  if (isActive) titleEl.append(el('span', { class: 'pill', textContent: 'Active' }));

  // Name
  const nameErr = el('div', { class: 'err' });
  const nameIn = el('input', { type: 'text', value: p.name, size: 15 });
  bindField(nameIn, nameErr, validateProfileName, (v) => {
    titleH1.textContent = v.trim();
    return mutate((s) => patchProfile(s, id, { name: v.trim() }));
  });

  // Color + badge
  const colorErr = el('div', { class: 'err' });
  const colorIn = el('input', { type: 'color', value: p.color });
  bindField(colorIn, colorErr, validateColor, (v) => {
    titleSwatch.style.background = v;
    return mutate((s) => patchProfile(s, id, { color: v }));
  });

  const badgeErr = el('div', { class: 'err' });
  const badgeIn = el('input', { type: 'text', value: p.badgeText, size: 4 });
  bindField(badgeIn, badgeErr, validateBadgeText, (v) => mutate((s) => patchProfile(s, id, { badgeText: v })));

  // Host patterns
  const patErr = el('div', { class: 'err' });
  const patIn = el('textarea', { value: p.hostPatterns.join('\n'), placeholder: '*.example.com\n{www,api}.example.com/app', spellcheck: false });
  bindField(patIn, patErr, validatePatterns, (v) =>
    mutate((s) => patchProfile(s, id, { hostPatterns: parsePatterns(v).valid })),
  );

  // Header rules
  const tableWrap = el('div');
  const renderTable = () => {
    const current = selected();
    if (!current || current.id !== id) return;
    tableWrap.replaceChildren(buildHeaderTable(current, renderTable));
  };
  renderTable();
  const addRule = el('button', { type: 'button', class: 'btn add-header', textContent: '+ Add header' });
  addRule.addEventListener('click', async () => {
    await mutate((s) => {
      const cur = s.profiles.find((x) => x.id === id);
      return cur ? patchProfile(s, id, { headers: [...cur.headers, newHeaderRule()] }) : s;
    });
    renderTable();
    // Focus the new row's name input. Once focused, storage echoes of our own
    // saves no longer re-render the editor (see the onChanged listener).
    const names = tableWrap.querySelectorAll<HTMLInputElement>('input.name-input');
    names[names.length - 1]?.focus();
  });

  editorEl.replaceChildren(
    el('header', { class: 'editor-head' }, titleEl, toolbar),
    el(
      'section',
      { class: 'card' },
      el('h2', { textContent: 'Profile settings' }),
      el(
        'div',
        { class: 'row-inline' },
        field('Name', nameIn, nameErr),
        field('Badge color', colorIn, colorErr),
        field(['Badge text', '(0-2 chars)'], badgeIn, badgeErr),
      ),
      field(['Host patterns', '(one per line, optional /path; empty = all hosts)'], patIn, patErr),
    ),
    el('section', { class: 'card' }, el('h2', { textContent: 'Request headers' }), tableWrap, addRule),
    el(
      'section',
      { class: 'notes' },
      el('h2', { textContent: 'Notes' }),
      el(
        'ul',
        { class: 'hint' },
        el('li', {
          textContent: 'Some protected headers (e.g. Host) cannot be modified by extensions. Request headers only.',
        }),
        el('li', { textContent: '* in a host pattern matches zero or more host characters.' }),
        el('li', { textContent: '{a,b} in a host pattern matches either alternative.' }),
        el('li', {
          textContent:
            'Add a path after the host (e.g. *.example.com/testpage) to match request paths starting with it; * in a path matches any characters.',
        }),
      ),
    ),
  );
}

function field(label: string, ...children: HTMLElement[]): HTMLElement;
function field(label: [string, string], ...children: HTMLElement[]): HTMLElement;
function field(label: string | [string, string], ...children: HTMLElement[]): HTMLElement {
  const [text, hint] = typeof label === 'string' ? [label, ''] : label;
  const lab = el('label', { textContent: text });
  if (hint) lab.append(' ', el('span', { class: 'label-hint', textContent: hint }));
  return el('div', { class: 'field' }, lab, ...children);
}

function buildHeaderTable(p: Profile, rerender: () => void): HTMLElement {
  const dups = duplicateHeaderNames(p.headers);
  const table = el('table');
  table.append(
    el(
      'thead',
      {},
      el('tr', {}, ...['On', 'Op', 'Name', 'Value', ''].map((t) => el('th', { textContent: t }))),
    ),
  );
  const body = el('tbody');
  const rows: { tr: HTMLTableRowElement; rule: HeaderRule }[] = [];

  const refreshDupMarks = (headers: HeaderRule[]) => {
    const d = duplicateHeaderNames(headers);
    for (const { tr, rule } of rows) {
      const h = headers.find((x) => x.id === rule.id) ?? rule;
      tr.classList.toggle('dup', h.enabled && d.has(h.name.trim().toLowerCase()));
    }
    warn.textContent = d.size
      ? `Duplicate header names (${[...d].join(', ')}): the last enabled rule wins.`
      : '';
  };
  const warn = el('div', { class: 'warning-text' });

  /** Patches one rule in storage; re-syncs the local copy for dup detection. */
  const patchRule = async (ruleId: string, patch: Partial<HeaderRule>) => {
    await mutate((s) => {
      const cur = s.profiles.find((x) => x.id === p.id);
      if (!cur) return s;
      return patchProfile(s, p.id, {
        headers: cur.headers.map((h) => (h.id === ruleId ? { ...h, ...patch } : h)),
      });
    });
    refreshDupMarks(selected()?.headers ?? []);
  };

  for (const rule of p.headers) {
    const tr = el('tr');
    if (rule.enabled && dups.has(rule.name.trim().toLowerCase())) tr.classList.add('dup');

    const enabled = el('input', { type: 'checkbox', checked: rule.enabled, title: 'Enabled' });
    enabled.addEventListener('change', () => void patchRule(rule.id, { enabled: enabled.checked }));

    const op = el('select');
    for (const o of ['set', 'remove'] as const) op.append(el('option', { value: o, textContent: o, selected: rule.op === o }));
    const valueIn = el('input', { type: 'text', value: rule.value, placeholder: 'value', spellcheck: false });
    valueIn.disabled = rule.op === 'remove';
    op.addEventListener('change', () => {
      valueIn.disabled = op.value === 'remove';
      void patchRule(rule.id, { op: op.value as HeaderRule['op'] });
    });

    const nameErr = el('div', { class: 'err' });
    const nameIn = el('input', { type: 'text', value: rule.name, placeholder: 'X-Header', class: 'name-input', spellcheck: false });
    // An empty name is only "in progress": don't flag it, just don't apply it.
    bindField(
      nameIn,
      nameErr,
      (v) => (v === '' ? null : validateHeaderName(v)),
      (v) => patchRule(rule.id, { name: v }),
    );

    bindField(valueIn, el('div'), () => null, (v) => patchRule(rule.id, { value: v }));

    const remove = el('button', { type: 'button', class: 'icon-btn', textContent: '✕', title: 'Delete header' });
    remove.addEventListener('click', async () => {
      await mutate((s) => {
        const cur = s.profiles.find((x) => x.id === p.id);
        return cur ? patchProfile(s, p.id, { headers: cur.headers.filter((h) => h.id !== rule.id) }) : s;
      });
      rerender();
    });

    tr.append(
      el('td', { class: 'narrow' }, enabled),
      el('td', { class: 'narrow' }, op),
      el('td', {}, nameIn, nameErr),
      el('td', {}, valueIn),
      el('td', { class: 'narrow' }, remove),
    );
    body.append(tr);
    rows.push({ tr, rule });
  }

  if (p.headers.length === 0) {
    body.append(el('tr', {}, el('td', { colSpan: 5, class: 'empty', textContent: 'No headers yet.' })));
  }
  table.append(body);
  warn.textContent = dups.size
    ? `Duplicate header names (${[...dups].join(', ')}): the last enabled rule wins.`
    : '';
  return el('div', {}, table, warn);
}

// ---------- sync with storage ----------

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (STATE_KEY in changes) {
    void loadState().then((next) => {
      state = next;
      if (!selected()) selectedId = state.profiles[0]?.id ?? null;
      renderList();
      renderSettings();
      // While the user is typing in an editor field, our own debounced save
      // echoes back here; re-rendering would steal focus and caret position.
      const focused = document.activeElement;
      const typing =
        focused !== null &&
        editorEl.contains(focused) &&
        (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement);
      if (!typing) renderEditor();
    });
  }
  if (STATUS_KEY in changes) void refreshStatus();
});

browser.permissions.onAdded?.addListener(() => void refreshPermission());
browser.permissions.onRemoved?.addListener(() => void refreshPermission());

async function init(): Promise<void> {
  $('version').textContent = `Version ${browser.runtime.getManifest().version}`;
  state = await loadState();
  selectedId = state.activeProfileId ?? state.profiles[0]?.id ?? null;
  renderList();
  renderSettings();
  renderEditor();
  await Promise.all([refreshPermission(), refreshStatus()]);
}

void init();
