'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Excluded files
//
// Each rule is a .gitignore-style glob matched against a diff file's path
// (case-insensitive). A file matched by an enabled rule is left out of the
// review: it isn't rendered in the diff (unless the user temporarily shows
// excluded files), and doesn't count towards any progress (file/overall/
// sidebar badges), the stat summary, keyword counts/extraction or auto line
// comments. Its stored review state and comments are left untouched, so
// removing the rule brings everything back.
//
// Pattern syntax (a subset of .gitignore):
// - `*` matches any run of characters except `/`, `?` one such character,
//   `[abc]` / `[a-z]` / `[!abc]` a character class, and `\x` the literal
//   character x (e.g. `pages/\[id\].tsx`, `\!important.txt`).
// - `**` matches across directories (`**/x`, `a/**`, `a/**/b`).
// - A pattern with no `/` (other than a trailing one) matches the file name at
//   any depth (`*.lock` ≡ `**/*.lock`); otherwise it is anchored to the start
//   of the path (a leading `/` is ignored).
// - A trailing `/` matches everything under that directory (`dist/`).
// - A leading `!` re-includes files an earlier rule excluded. Rules are
//   evaluated in order (global, then collection, then project) and the last
//   matching rule wins.
//
// Rules have the same global/collection/project scope split as the auto
// line comment rules: SK_EXCLUDE_FILE_RULES holds a JSON-encoded array of
// { id, pattern, enabled } rules, SK_PROJECT_EXCLUDE_FILE_RULES a
// { [ownerId]: rule[] } map keyed by project or collection ID.
// ─────────────────────────────────────────────────────────────────────────────

function generateExcludeFileRuleId() {
  return `exf_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Keep only well-formed rules; drop anything with an unexpected shape. */
function sanitizeExcludeFileRules(rawList) {
  if (!Array.isArray(rawList)) return [];
  const result = [];
  for (const r of rawList) {
    if (!r || typeof r !== 'object' || typeof r.pattern !== 'string') continue;
    result.push({
      id: typeof r.id === 'string' && r.id ? r.id : generateExcludeFileRuleId(),
      pattern: r.pattern,
      enabled: r.enabled !== false,
    });
  }
  return result;
}

function loadGlobalExcludeFileRules() {
  try {
    return sanitizeExcludeFileRules(JSON.parse(localStorage.getItem(SK_EXCLUDE_FILE_RULES) || '[]'));
  } catch (e) {
    console.error('Failed to load exclude file rules from localStorage:', e);
    return [];
  }
}

/** @returns {boolean} whether the save succeeded */
function saveGlobalExcludeFileRules(rules) {
  try {
    localStorage.setItem(SK_EXCLUDE_FILE_RULES, JSON.stringify(rules));
    return true;
  } catch (e) {
    console.error('Failed to save exclude file rules to localStorage:', e);
    alert('除外ファイルのルールの保存に失敗しました。ストレージの容量が不足している可能性があります。');
    return false;
  }
}

// Same prototype-pollution defense as sanitizeProjectAutoCommentRulesMap().
function sanitizeProjectExcludeFileRulesMap(parsed) {
  const safe = Object.create(null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return safe;
  for (const pid of Object.keys(parsed)) {
    const rules = sanitizeExcludeFileRules(parsed[pid]);
    if (rules.length > 0) safe[pid] = rules;
  }
  return safe;
}

function loadAllProjectExcludeFileRules() {
  try {
    return sanitizeProjectExcludeFileRulesMap(JSON.parse(localStorage.getItem(SK_PROJECT_EXCLUDE_FILE_RULES) || '{}'));
  } catch (e) {
    console.error('Failed to load project exclude file rules from localStorage:', e);
    return Object.create(null);
  }
}

/** @returns {boolean} whether the save succeeded */
function saveAllProjectExcludeFileRules(byOwnerId) {
  try {
    localStorage.setItem(SK_PROJECT_EXCLUDE_FILE_RULES, JSON.stringify(byOwnerId));
    return true;
  } catch (e) {
    console.error('Failed to save project exclude file rules to localStorage:', e);
    alert('除外ファイルのルールの保存に失敗しました。ストレージの容量が不足している可能性があります。');
    return false;
  }
}

function loadProjectExcludeFileRules(ownerId) {
  if (!ownerId) return [];
  return loadAllProjectExcludeFileRules()[ownerId] || [];
}

/** @returns {boolean} whether the save succeeded */
function saveProjectExcludeFileRules(ownerId, rules) {
  if (!ownerId) return false;
  const all = loadAllProjectExcludeFileRules();
  if (rules.length > 0) all[ownerId] = rules;
  else delete all[ownerId];
  return saveAllProjectExcludeFileRules(all);
}

/** Drops a deleted project's (or collection's) own exclude rules; global rules are untouched. */
function deleteExcludeFileRulesForOwner(ownerId) {
  const all = loadAllProjectExcludeFileRules();
  if (!(ownerId in all)) return;
  delete all[ownerId];
  saveAllProjectExcludeFileRules(all);
}

/** Merged, scope-tagged view (global + the active project's collection's + its own rules), like loadAutoCommentRules(). */
function loadExcludeFileRules() {
  const result = loadGlobalExcludeFileRules().map(r => ({ ...r, scope: 'global' }));
  for (const scope of OWNED_SETTING_SCOPES) {
    const ownerId = scopeOwnerId(scope);
    if (ownerId) result.push(...loadProjectExcludeFileRules(ownerId).map(r => ({ ...r, scope })));
  }
  return result;
}

/**
 * Converts one glob pattern to a RegExp matched against a whole file path,
 * or null for a blank pattern. See this section's header for the syntax.
 * @returns {{re: RegExp, negate: boolean}|null}
 */
function compileExcludeGlob(pattern) {
  let p = pattern.trim();
  let negate = false;
  if (p.startsWith('!')) {
    negate = true;
    p = p.slice(1).trim();
  }
  const dirOnly = p.endsWith('/');
  p = p.replace(/\/+$/, '');
  const anchored = p.includes('/');
  p = p.replace(/^\/+/, '');
  if (!p) return null;

  let src = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '\\') {
      // Escaped literal ("\[" etc.); a trailing lone backslash is dropped.
      if (i + 1 < p.length) {
        i++;
        src += p[i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
      }
    } else if (ch === '*') {
      if (p[i + 1] === '*') {
        const atSegmentStart = i === 0 || p[i - 1] === '/';
        let j = i + 2;
        while (p[j] === '*') j++;
        if (atSegmentStart && p[j] === '/') {
          src += '(?:.*/)?'; // "**/": zero or more directories
          i = j;           // also consume the "/"
        } else if (atSegmentStart && j === p.length) {
          src += '.*';       // trailing "/**": everything inside
          i = j - 1;
        } else {
          src += '[^/]*';    // "**" inside a segment acts like "*"
          i = j - 1;
        }
      } else {
        src += '[^/]*';
      }
    } else if (ch === '?') {
      src += '[^/]';
    } else if (ch === '[') {
      const close = p.indexOf(']', i + 2);
      if (close === -1) {
        src += '\\[';
      } else {
        let body = p.slice(i + 1, close);
        let neg = false;
        if (body[0] === '!' || body[0] === '^') {
          neg = true;
          body = body.slice(1);
        }
        body = body.replace(/[\\\]^]/g, '\\$&');
        // A negated class must not match the path separator either; reject it
        // with a lookahead so the class's own set (e.g. a leading "-") is untouched.
        src += neg ? `(?!/)[^${body}]` : `[${body}]`;
        i = close;
      }
    } else {
      src += ch.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }

  const prefix = anchored ? '^' : '^(?:.*/)?';
  const suffix = dirOnly ? '/.*$' : '(?:/.*)?$';
  try {
    return { re: new RegExp(prefix + src + suffix, 'i'), negate };
  } catch {
    return null;
  }
}

/** Every enabled rule that applies to `projectId` (global, its collection's, its own), in evaluation order. */
function loadEffectiveExcludeFileRules(projectId) {
  const rules = loadGlobalExcludeFileRules();
  if (projectId) {
    const collectionId = getProjectCollectionId(projectId);
    if (collectionId) rules.push(...loadProjectExcludeFileRules(collectionId));
    rules.push(...loadProjectExcludeFileRules(projectId));
  }
  return rules.filter(r => r.enabled);
}

/**
 * Builds a `(filePath) => boolean` "is excluded" test for a project, or null
 * when no rule applies (so callers can skip filtering altogether).
 */
function buildExcludeFileMatcher(projectId) {
  const compiled = loadEffectiveExcludeFileRules(projectId)
    .map(r => compileExcludeGlob(r.pattern))
    .filter(Boolean);
  if (!compiled.some(c => !c.negate)) return null;
  return (filePath) => {
    let excluded = false;
    for (const c of compiled) {
      if (c.negate === excluded && c.re.test(filePath)) excluded = !c.negate;
    }
    return excluded;
  };
}

/**
 * Splits a parsed diff into the files under review and the excluded ones for
 * a project. Returns the original array as `included` when nothing is excluded.
 */
function partitionExcludedFiles(files, projectId) {
  if (!files) return { included: files, excluded: [] };
  const isExcluded = buildExcludeFileMatcher(projectId);
  if (!isExcluded) return { included: files, excluded: [] };
  const included = [], excluded = [];
  for (const f of files) (isExcluded(f.filePath) ? excluded : included).push(f);
  return { included, excluded };
}

/** A project's parsed files minus the excluded ones. */
function filterExcludedFiles(files, projectId) {
  return partitionExcludedFiles(files, projectId).included;
}

/** The active project's diff files under review (app.parsedDiff minus excluded files), or null when none is loaded. */
function getReviewFiles() {
  return filterExcludedFiles(app.parsedDiff, app.currentProjectId);
}

/** Whether a file of the active project's diff is excluded from the review. */
function isCurrentFileExcluded(filePath) {
  const isExcluded = buildExcludeFileMatcher(app.currentProjectId);
  return !!isExcluded && isExcluded(filePath);
}

// ─────────────────────────────────────────────────────────────────────────────
// Excluded files UI: a modal listing every rule (global + the active
// project's collection's + its own), editable in place like the auto line
// comment rules, with a preview of the current diff's excluded files.
// ─────────────────────────────────────────────────────────────────────────────

let excludeRulesRefreshTimer = null;

/**
 * Re-applies the rules everywhere they matter after a change: the diff, the
 * sidebar badges, and the modal's preview. Debounced so typing a pattern
 * doesn't re-render the whole diff on every keystroke.
 */
function scheduleExcludeRulesRefresh() {
  clearTimeout(excludeRulesRefreshTimer);
  excludeRulesRefreshTimer = setTimeout(() => {
    excludeRulesRefreshTimer = null;
    refreshAfterExcludeRulesChange();
  }, 250);
}

function refreshAfterExcludeRulesChange() {
  if (app.parsedDiff) {
    // A file that just stopped being excluded gets the auto comments it
    // missed while excluded (lines already handled are skipped as usual).
    if (applyAutoLineComments() > 0) refreshMemoBadge();
    renderDiff();
    refreshActiveProjectProgressBadges();
  }
  // Other projects' badges may also depend on a global rule.
  renderProjectList();
  renderExcludePreview();
}

/**
 * The rules of one scope's store (global, the active project's collection's,
 * or its own). Rows pass the scope they were rendered from, rather than
 * looking the id up, because an import/settings-folder merge can leave the
 * same id in two stores.
 */
function loadExcludeFileRulesOfScope(scope) {
  return scope === 'global' ? loadGlobalExcludeFileRules() : loadProjectExcludeFileRules(scopeOwnerId(scope));
}

/** @returns {boolean} whether the save succeeded */
function saveExcludeFileRulesOfScope(scope, rules) {
  if (scope === 'global') return saveGlobalExcludeFileRules(rules);
  return saveProjectExcludeFileRules(scopeOwnerId(scope), rules);
}

/** Updates a single rule's fields in place without rebuilding the row list, so the input being edited keeps focus. */
function updateExcludeFileRule(id, scope, patch) {
  if (scope !== 'global' && !scopeOwnerId(scope)) return;
  const rules = loadExcludeFileRulesOfScope(scope);
  const rule = rules.find(r => r.id === id);
  if (!rule) return;
  Object.assign(rule, patch);
  saveExcludeFileRulesOfScope(scope, rules);
  scheduleSettingsAutoSave();
  scheduleExcludeRulesRefresh();
}

/**
 * Moves a rule between the global, collection and project stores. It gets a
 * fresh id in its new store, so the same id never ends up in two stores.
 */
function moveExcludeFileRuleScope(id, fromScope, newScope) {
  if (fromScope === newScope) return;
  for (const scope of [fromScope, newScope]) {
    if (scope !== 'global' && !scopeOwnerId(scope)) return;
  }
  const fromRules = loadExcludeFileRulesOfScope(fromScope);
  const idx = fromRules.findIndex(r => r.id === id);
  if (idx === -1) return;
  const [rule] = fromRules.splice(idx, 1);
  // Destination first: if it fails to save, the rule stays where it was.
  if (saveExcludeFileRulesOfScope(newScope, [...loadExcludeFileRulesOfScope(newScope), { ...rule, id: generateExcludeFileRuleId() }])) {
    saveExcludeFileRulesOfScope(fromScope, fromRules);
  }
  scheduleSettingsAutoSave();
  renderExcludeFileRuleList();
  refreshAfterExcludeRulesChange();
}

function deleteExcludeFileRule(id, scope) {
  if (scope !== 'global' && !scopeOwnerId(scope)) return;
  saveExcludeFileRulesOfScope(scope, loadExcludeFileRulesOfScope(scope).filter(r => r.id !== id));
  scheduleSettingsAutoSave();
  renderExcludeFileRuleList();
  refreshAfterExcludeRulesChange();
}

/** New rules start in the project scope when a project is active (the common case), else global. */
function addExcludeFileRule() {
  const rule = { id: generateExcludeFileRuleId(), pattern: '', enabled: true };
  if (app.currentProjectId) {
    saveProjectExcludeFileRules(app.currentProjectId, [...loadProjectExcludeFileRules(app.currentProjectId), rule]);
  } else {
    saveGlobalExcludeFileRules([...loadGlobalExcludeFileRules(), rule]);
  }
  scheduleSettingsAutoSave();
  renderExcludeFileRuleList();
  const inputs = document.querySelectorAll('#exclude-file-rules .exclude-file-pattern-input');
  if (inputs.length > 0) inputs[inputs.length - 1].focus();
}

function buildExcludeFileRuleRow(rule) {
  const row = document.createElement('div');
  row.className = 'extract-keyword-row exclude-file-rule';
  if (!rule.enabled) row.classList.add('extract-keyword-row-disabled');

  const enableToggle = document.createElement('input');
  enableToggle.type = 'checkbox';
  enableToggle.className = 'extract-keyword-enable-toggle';
  enableToggle.checked = rule.enabled;
  enableToggle.title = 'このルールを有効にする';
  enableToggle.setAttribute('aria-label', 'このルールを有効にする');
  enableToggle.addEventListener('change', () => {
    updateExcludeFileRule(rule.id, rule.scope, { enabled: enableToggle.checked });
    row.classList.toggle('extract-keyword-row-disabled', !enableToggle.checked);
  });

  const patternInput = document.createElement('input');
  patternInput.type = 'text';
  patternInput.className = 'extract-keyword-input exclude-file-pattern-input';
  patternInput.value = rule.pattern;
  patternInput.placeholder = '例: *.lock, dist/, **/*.min.js';
  patternInput.title = '.gitignore 形式のパターン（大文字小文字は区別しません）。先頭に ! を付けると、それより前のルールで除外したファイルを対象に戻します';
  patternInput.setAttribute('aria-label', '除外するファイルのパターン');
  patternInput.spellcheck = false;
  patternInput.autocomplete = 'off';
  patternInput.addEventListener('input', () => updateExcludeFileRule(rule.id, rule.scope, { pattern: patternInput.value }));

  const scopeSelect = document.createElement('select');
  scopeSelect.className = 'extract-keyword-scope-select';
  scopeSelect.setAttribute('aria-label', '適用範囲（全体設定・このコレクション・このプロジェクトのみ）');
  scopeSelect.title = '全体設定にするか、現在のコレクション・プロジェクトだけの設定にするかを選べます';
  appendSettingScopeOptions(scopeSelect);
  scopeSelect.value = rule.scope;
  scopeSelect.addEventListener('change', () => moveExcludeFileRuleScope(rule.id, rule.scope, scopeSelect.value));

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'extract-keyword-remove-btn';
  removeBtn.title = 'このルールを削除';
  removeBtn.setAttribute('aria-label', 'ルールを削除');
  removeBtn.textContent = '×';
  removeBtn.addEventListener('click', () => deleteExcludeFileRule(rule.id, rule.scope));

  row.appendChild(enableToggle);
  row.appendChild(patternInput);
  row.appendChild(scopeSelect);
  row.appendChild(removeBtn);
  return row;
}

function renderExcludeFileRuleList() {
  const container = document.getElementById('exclude-file-rules');
  container.innerHTML = '';
  const rules = loadExcludeFileRules();
  if (rules.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'extract-keywords-empty';
    empty.textContent = 'ルールがありません。「+ ルール」から追加してください。';
    container.appendChild(empty);
  } else {
    for (const rule of rules) container.appendChild(buildExcludeFileRuleRow(rule));
  }
  renderExcludePreview();
}

/** The modal's "現在の diff で除外されるファイル" list. */
function renderExcludePreview() {
  const summary = document.getElementById('exclude-file-preview-summary');
  const list = document.getElementById('exclude-file-preview-list');
  if (!summary || !list) return;
  list.innerHTML = '';
  if (!app.parsedDiff) {
    summary.textContent = 'diff を読み込むと、除外されるファイルをここで確認できます。';
    return;
  }
  const { excluded } = partitionExcludedFiles(app.parsedDiff, app.currentProjectId);
  summary.textContent = `表示中の diff（${app.parsedDiff.length} ファイル）のうち ${excluded.length} ファイルを除外中`;
  for (const f of excluded) {
    const li = document.createElement('li');
    li.textContent = f.filePath;
    list.appendChild(li);
  }
}

/**
 * The "🚫 N ファイルを除外中" bar shown above the diff, with a button that
 * temporarily shows/hides the excluded files (app.showExcludedFiles).
 */
function buildExcludedFilesNotice(excluded) {
  const bar = document.createElement('div');
  bar.className = 'excluded-files-notice';

  const text = document.createElement('span');
  text.className = 'excluded-files-notice-text';
  text.textContent = `🚫 ${excluded.length} ファイルをレビュー対象から除外中`;
  text.title = excluded.map(f => f.filePath).join('\n');
  bar.appendChild(text);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'excluded-files-toggle-btn';
  toggle.setAttribute('aria-pressed', app.showExcludedFiles ? 'true' : 'false');
  toggle.textContent = app.showExcludedFiles ? '除外ファイルを隠す' : '除外ファイルを表示';
  toggle.title = '除外中のファイルを一時的に表示します（進捗には含まれません。再読み込みで非表示に戻ります）';
  toggle.addEventListener('click', () => {
    app.showExcludedFiles = !app.showExcludedFiles;
    renderDiff();
  });
  bar.appendChild(toggle);

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'excluded-files-toggle-btn';
  settingsBtn.textContent = 'ルールを編集';
  settingsBtn.addEventListener('click', openExcludeFileModal);
  bar.appendChild(settingsBtn);

  return bar;
}

renderExcludeFileRuleList();
document.getElementById('exclude-file-add-btn').addEventListener('click', addExcludeFileRule);

// Exclude file modal open/close: its own overlay/backdrop-click/Escape handling.
const excludeFileModalOverlay = document.getElementById('exclude-file-modal-overlay');

function isExcludeFileModalOpen() {
  return excludeFileModalOverlay.classList.contains('active');
}

function openExcludeFileModal() {
  excludeFileModalOverlay.classList.add('active');
  renderExcludeFileRuleList();
  document.getElementById('exclude-file-modal-open-btn').setAttribute('aria-expanded', 'true');
  document.getElementById('exclude-file-modal-close').focus();
}

function closeExcludeFileModal() {
  excludeFileModalOverlay.classList.remove('active');
  const openBtn = document.getElementById('exclude-file-modal-open-btn');
  openBtn.setAttribute('aria-expanded', 'false');
  if (excludeFileModalOverlay.contains(document.activeElement)) openBtn.focus();
}

document.getElementById('exclude-file-modal-open-btn').addEventListener('click', openExcludeFileModal);
document.getElementById('exclude-file-modal-close').addEventListener('click', closeExcludeFileModal);
excludeFileModalOverlay.addEventListener('click', (e) => {
  if (e.target === excludeFileModalOverlay) closeExcludeFileModal();
});
