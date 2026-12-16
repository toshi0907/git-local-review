'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Render: stat summary (git diff --stat style)
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Build and display a `git diff --stat`-like summary above the diff cards.
 * Each file row shows the filename (clickable to scroll to the section),
 * +additions / -deletions counts, and a visual bar of coloured squares.
 * @param {Array<{filePath:string, hunks:Array<{lines:string[]}>}>} files
 */
function renderStatSummary(files) {
  const panel = document.getElementById('stat-summary');
  panel.innerHTML = '';

  if (!files || files.length === 0) {
    panel.style.display = 'none';
    return;
  }

  // Compute per-file add/del counts
  const stats = files.map(file => {
    let add = 0, del = 0;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith('+')) add++;
        else if (line.startsWith('-')) del++;
      }
    }
    return { filePath: file.filePath, add, del };
  });

  const totalAdd = stats.reduce((s, r) => s + r.add, 0);
  const totalDel = stats.reduce((s, r) => s + r.del, 0);
  const maxChange = Math.max(...stats.map(r => r.add + r.del), 1);
  const BAR_MAX = 10; // maximum squares per file

  // Header
  const header = document.createElement('div');
  header.className = 'stat-summary-header';
  header.textContent = `${files.length} ファイル変更`;
  panel.appendChild(header);

  // Per-file rows
  for (const stat of stats) {
    const row = document.createElement('div');
    row.className = 'stat-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'stat-filename';
    nameEl.textContent = stat.filePath;
    nameEl.title = stat.filePath;
    nameEl.addEventListener('click', () => {
      // Find the corresponding file-section by matching its file-path text
      const sections = document.querySelectorAll('#diff-container .file-section');
      for (const sec of sections) {
        const pathEl = sec.querySelector('.file-path');
        if (pathEl && pathEl.textContent === stat.filePath) {
          scrollIntoViewSettled(sec, { behavior: 'smooth', block: 'start' });
          break;
        }
      }
    });

    const countEl = document.createElement('span');
    countEl.className = 'stat-counts';
    countEl.innerHTML =
      `<span class="stat-add">+${stat.add}</span>` +
      `<span class="stat-del">-${stat.del}</span>`;

    const addBars = Math.round((stat.add / maxChange) * BAR_MAX);
    const delBars = Math.round((stat.del / maxChange) * BAR_MAX);
    const barEl = document.createElement('span');
    barEl.className = 'stat-bar';
    barEl.innerHTML =
      '<span class="stat-bar-add"></span>'.repeat(addBars) +
      '<span class="stat-bar-del"></span>'.repeat(delBars);

    row.appendChild(nameEl);
    row.appendChild(countEl);
    row.appendChild(barEl);
    panel.appendChild(row);
  }

  // Total row
  const totalRow = document.createElement('div');
  totalRow.className = 'stat-row stat-total';
  totalRow.innerHTML =
    `<span style="flex:1">合計</span>` +
    `<span class="stat-counts">` +
    `<span class="stat-add">+${totalAdd}</span>` +
    `<span class="stat-del">-${totalDel}</span>` +
    `</span>`;
  panel.appendChild(totalRow);

  panel.style.display = '';
}

// ─────────────────────────────────────────────────────────────────────────────
// Render: full diff view
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Build the heading element shown once before the first file of a
 * `git log -p` commit group (see parseDiff()'s `commit` field). Never called
 * for plain `git diff` input, where every file's commit is null.
 * @param {{shortHash:string, subject:string, author:string, date:string}} commit
 */
function buildCommitSectionHeader(commit) {
  const header = document.createElement('div');
  header.className = 'commit-section-header';

  const hashEl = document.createElement('span');
  hashEl.className = 'commit-hash';
  hashEl.textContent = commit.shortHash;
  header.appendChild(hashEl);

  const subjectEl = document.createElement('span');
  subjectEl.className = 'commit-subject';
  subjectEl.textContent = commit.subject;
  header.appendChild(subjectEl);

  if (commit.author || commit.date) {
    const metaEl = document.createElement('span');
    metaEl.className = 'commit-meta';
    metaEl.textContent = [commit.author, commit.date].filter(Boolean).join(' · ');
    header.appendChild(metaEl);
  }

  return header;
}

function renderDiff() {
  const container  = document.getElementById('diff-container');
  const emptyState = document.getElementById('empty-state');
  // Open line-comment forms are part of the DOM being rebuilt; carry their
  // unsaved text over to the new cards (see restoreLineCommentDrafts()).
  const lineCommentDrafts = captureLineCommentDrafts();
  container.innerHTML = '';
  app.fileProgressEls.clear();
  app.hunkCards = [];

  const allFiles = app.parsedDiff;
  if (!allFiles || allFiles.length === 0) {
    emptyState.style.display = 'block';
    clearOverallProgress();
    app.focusedHunkIndex = -1;
    renderStatSummary(null);
    refreshKeywordCounts();
    renderExtractResults();
    if (isMemoPanelOpen()) renderLineCommentList();
    return;
  }

  emptyState.style.display = 'none';

  // Files matched by the exclude-file rules are left out of the review: not
  // rendered (unless app.showExcludedFiles) and never counted in progress.
  const { included: files, excluded: excludedFiles } = partitionExcludedFiles(allFiles, app.currentProjectId);
  const excludedSet = new Set(excludedFiles);
  if (excludedFiles.length > 0) container.appendChild(buildExcludedFilesNotice(excludedFiles));

  const allReviews     = loadAllReviews();
  const ownerId        = currentStateOwnerId();
  const projectReviews = ownerId ? (allReviews[ownerId] || Object.create(null)) : Object.create(null);
  const projectLineComments = getProjectLineComments();
  // Keyword categories are read once per render (not per hunk); changing them
  // re-renders the whole diff (see the keyword-categories listeners), so this
  // always reflects the latest configured list.
  const keywordGroups = getActiveKeywordGroups();

  const filter = app.reviewFilter;
  const reviewFilterActive = isReviewFilterActive(filter);
  const textMatcher = buildTextFilterMatcher(app.textFilter);
  const filterActive = reviewFilterActive || app.commentFilter || !!textMatcher;
  let totalHunks = 0, totalReviewed = 0, totalNeedsChanges = 0, totalOnHold = 0;
  let renderedSections = 0;

  // hunkVisible() runs up to three times per hunk below; cache the text match
  // (the costliest check) per hunk object for this render.
  const textMatchCache = new Map();
  const hunkPassesText = (hunk) => {
    let passes = textMatchCache.get(hunk);
    if (passes === undefined) {
      passes = hunkPassesTextFilter(hunk, textMatcher);
      textMatchCache.set(hunk, passes);
    }
    return passes;
  };

  // Whether a hunk passes the review-status filter, the "コメントありのみ"
  // filter and the text filter (all AND-ed together).
  const hunkVisible = (filePath, hunk, status) =>
    (!reviewFilterActive || hunkPassesReviewFilter(status, filter)) &&
    (!app.commentFilter || countLineComments(lineCommentsForHunk(projectLineComments, filePath, hunk.hash)) > 0) &&
    (!textMatcher || hunkPassesText(hunk));

  // Collect files that will actually be rendered (respects the filters)
  const visibleFiles = filterActive
    ? files.filter(f => {
        const rev = projectReviews[f.filePath] || Object.create(null);
        return f.hunks.some(h => hunkVisible(f.filePath, h, rev[h.hash] || null));
      })
    : files;

  renderStatSummary(visibleFiles.length > 0 ? visibleFiles : null);

  let lastCommitHash; // undefined = no commit group started yet; distinct from a real hash and from null (plain-diff files)

  // Walk every file in diff order so temporarily shown excluded files stay
  // in their commit groups; excluded ones are skipped unless shown.
  for (const file of allFiles) {
    const isExcluded = excludedSet.has(file);
    if (isExcluded && !app.showExcludedFiles) continue;
    const fileReviews = projectReviews[file.filePath] || Object.create(null);
    let reviewedCnt = 0, needsChangesCnt = 0, onHoldCnt = 0;
    for (const h of file.hunks) {
      const status = fileReviews[h.hash] || null;
      if (status) reviewedCnt++;
      if (status === 'needs_changes') needsChangesCnt++;
      if (status === 'on_hold') onHoldCnt++;
    }
    if (!isExcluded) {
      totalHunks        += file.hunks.length;
      totalReviewed      += reviewedCnt;
      totalNeedsChanges  += needsChangesCnt;
      totalOnHold        += onHoldCnt;
    }

    // Skip files with no hunk matching the active filter.
    const hasVisibleHunk = !filterActive || file.hunks.some(h => hunkVisible(file.filePath, h, fileReviews[h.hash] || null));
    if (!hasVisibleHunk) continue;

    // git-log input: show a commit heading before the first file of each
    // commit group (never for plain `git diff` input, where commit is null).
    if (file.commit && file.commit.hash !== lastCommitHash) {
      container.appendChild(buildCommitSectionHeader(file.commit));
    }
    lastCommitHash = file.commit ? file.commit.hash : null;

    const section = document.createElement('div');
    section.className = 'file-section' + (isExcluded ? ' file-section-excluded' : '');

    // File header
    const fileHeader = document.createElement('div');
    fileHeader.className = 'file-header';

    const pathEl = document.createElement('span');
    pathEl.className = 'file-path';
    pathEl.textContent = file.filePath;

    const progressEl = document.createElement('span');
    if (isExcluded) {
      progressEl.className = 'file-progress file-excluded-label';
      progressEl.textContent = '🚫 除外中（進捗に含まれません）';
    } else {
      progressEl.className = 'file-progress' + (reviewedCnt === file.hunks.length ? ' complete' : '');
      progressEl.textContent = `${reviewedCnt} / ${file.hunks.length} hunk レビュー済み`;
      app.fileProgressEls.set(file.filePath, progressEl);
    }

    fileHeader.appendChild(pathEl);
    fileHeader.appendChild(progressEl);
    section.appendChild(fileHeader);

    // Hunks (skip ones that don't match the active filter)
    const fileLanguage = detectLanguage(file.filePath);
    for (const hunk of file.hunks) {
      const status = fileReviews[hunk.hash] || null;
      if (filterActive && !hunkVisible(file.filePath, hunk, status)) continue;
      const card = buildHunkCard(file.filePath, hunk, status, fileLanguage,
        lineCommentsForHunk(projectLineComments, file.filePath, hunk.hash), keywordGroups);
      section.appendChild(card);
      app.hunkCards.push(card);
    }

    container.appendChild(section);
    renderedSections++;
  }

  if (files.length === 0 && renderedSections === 0) {
    const msg = document.createElement('div');
    msg.className = 'empty-state';
    msg.innerHTML = '<span class="icon" aria-hidden="true">🚫</span>すべてのファイルがレビュー対象から除外されています';
    container.appendChild(msg);
  } else if (filterActive && renderedSections === 0) {
    const msg = document.createElement('div');
    msg.className = 'empty-state';
    const onlyNeedsChanges = !app.commentFilter && !textMatcher && filter.needs_changes && !filter.unreviewed && !filter.approved && !filter.on_hold;
    if (onlyNeedsChanges) {
      msg.innerHTML = '<span class="icon" aria-hidden="true">🎉</span>「要修正」のハンクはありません';
    } else {
      msg.innerHTML = totalHunks > 0
        ? '<span class="icon" aria-hidden="true">🎉</span>フィルタ条件に一致するハンクはありません'
        : '<span class="icon" aria-hidden="true">📄</span>表示できるハンクがありません';
    }
    container.appendChild(msg);
  }

  setOverallProgress(totalReviewed, totalHunks, totalNeedsChanges, totalOnHold);
  refreshKeywordCounts();
  renderExtractResults();
  if (isMemoPanelOpen()) renderLineCommentList();

  // Reset keyboard hunk focus to the first hunk of the freshly rendered diff
  // (the previous focus index may point at an element that no longer exists).
  setFocusedHunk(0, { scroll: false });
  restoreLineCommentDrafts(lineCommentDrafts);
}

/**
 * Whether a hunk with the given review status should be shown under the
 * current review filter. `status` is one of REVIEW_STATUSES' values, or
 * null/undefined for "unreviewed". `filter` is an app.reviewFilter-shaped
 * { [key]: boolean } map.
 */
function hunkPassesReviewFilter(status, filter) {
  return !!filter[status || 'unreviewed'];
}

/**
 * Builds a `(text) => boolean` line matcher from an app.textFilter-shaped
 * { query, caseSensitive, regex }, or returns null when the filter is
 * inactive (empty query) or the query is an invalid regular expression —
 * in both cases every hunk is shown.
 */
function buildTextFilterMatcher(textFilter) {
  const query = textFilter.query;
  if (!query) return null;
  if (textFilter.regex) {
    const re = compileTextFilterRegex(textFilter);
    return re ? (text) => re.test(text) : null;
  }
  if (textFilter.caseSensitive) return (text) => text.includes(query);
  const lowered = query.toLowerCase();
  return (text) => text.toLowerCase().includes(lowered);
}

/** The text filter's query as a RegExp (no 'g' flag, so test() is stateless), or null if it doesn't compile. */
function compileTextFilterRegex(textFilter) {
  try {
    return new RegExp(textFilter.query, textFilter.caseSensitive ? '' : 'i');
  } catch {
    return null;
  }
}

/**
 * Builds a `(text) => Array<{start, end}>` function returning the sorted,
 * non-overlapping ranges (UTF-16 offsets) of `text` matched by the text
 * filter, used to highlight the matched text within diff lines; or null when
 * the filter is inactive (empty query) or the query is an invalid regular
 * expression. Uses the same comparison rules as buildTextFilterMatcher():
 * - plain, case-sensitive: exact substring search;
 * - plain, case-insensitive: substring search on the toLowerCase()d text,
 *   with a per-code-point offset map back to `text` (lowercasing can change
 *   length);
 * - regex: the query compiled with 'g' (+ 'i' unless case-sensitive), no 'u'
 *   flag, exactly like compileTextFilterRegex(). Zero-length matches are
 *   skipped, and a range that would split a surrogate pair is widened to
 *   cover the whole pair (so e.g. `.` never highlights half an emoji).
 */
function buildTextFilterRangeFinder(textFilter) {
  const query = textFilter.query;
  if (!query) return null;

  if (textFilter.regex) {
    const base = compileTextFilterRegex(textFilter);
    if (!base) return null;
    const re = new RegExp(base.source, base.flags + 'g');
    return (text) => {
      const ranges = [];
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        ranges.push(widenToSurrogatePairs(text, m.index, m.index + m[0].length));
      }
      return mergeRanges(ranges);
    };
  }

  if (textFilter.caseSensitive) {
    return (text) => findAllSubstringRanges(text, query, null);
  }

  const lowered = query.toLowerCase();
  return (text) => {
    // map[i] = offset in `text` of the code point that produced lowerText[i];
    // map[lowerText.length] = text.length.
    let lowerText = '';
    const map = [];
    for (let i = 0; i < text.length;) {
      const cp = text.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const low = ch.toLowerCase();
      for (let k = 0; k < low.length; k++) map.push(i);
      lowerText += low;
      i += ch.length;
    }
    map.push(text.length);
    // Search the whole-string lowercasing (what buildTextFilterMatcher()
    // compares against): it differs from per-code-point lowercasing only in
    // context-sensitive, length-preserving mappings such as a word-final 'Σ'
    // → 'ς', so the per-code-point offset map still applies. Fall back to the
    // per-code-point string should the lengths ever differ.
    const wholeLower = text.toLowerCase();
    const haystack = wholeLower.length === lowerText.length ? wholeLower : lowerText;
    return findAllSubstringRanges(haystack, lowered, map, text);
  };
}

/**
 * Non-overlapping occurrences of `needle` in `haystack`. With `map` (see
 * buildTextFilterRangeFinder), offsets are translated back to `original`:
 * the start to the code point it begins in, the end to just past the code
 * point containing the match's last unit.
 */
function findAllSubstringRanges(haystack, needle, map, original) {
  const ranges = [];
  let from = 0;
  let i;
  while ((i = haystack.indexOf(needle, from)) !== -1) {
    const endIdx = i + needle.length;
    if (map) {
      const start = map[i];
      const lastStart = map[endIdx - 1];
      const end = lastStart + String.fromCodePoint(original.codePointAt(lastStart)).length;
      ranges.push({ start, end });
    } else {
      ranges.push({ start: i, end: endIdx });
    }
    from = endIdx;
  }
  return map ? mergeRanges(ranges) : ranges;
}

/** Widens [start, end) so neither edge falls between a surrogate pair's halves. */
function widenToSurrogatePairs(text, start, end) {
  const isHigh = (c) => c >= 0xD800 && c <= 0xDBFF;
  const isLow  = (c) => c >= 0xDC00 && c <= 0xDFFF;
  if (start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) start--;
  if (end < text.length && isLow(text.charCodeAt(end)) && isHigh(text.charCodeAt(end - 1))) end++;
  return { start, end };
}

/**
 * Wraps every text-filter match within `td`'s line content (everything but
 * the `.line-prefix` marker) in <mark class="text-filter-hit">. Matches are
 * found by `findRanges` (buildTextFilterRangeFinder()) on the cell's whole
 * text, so a match spanning several syntax-highlighting / word-diff /
 * keyword-highlight nodes is still highlighted (one <mark> per text node it
 * covers). Applied after keyword highlight so the filter's fixed yellow wins.
 */
function applyTextFilterHighlight(td, findRanges) {
  const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (!node.parentElement.closest('.line-prefix')) textNodes.push(node);
  }
  if (textNodes.length === 0) return;
  const text = textNodes.map(n => n.nodeValue).join('');

  const ranges = findRanges(text);
  if (ranges.length === 0) return;

  let offset = 0;
  let ri = 0;
  for (const textNode of textNodes) {
    const value = textNode.nodeValue;
    const nodeStart = offset;
    const nodeEnd = offset + value.length;
    offset = nodeEnd;
    while (ri < ranges.length && ranges[ri].end <= nodeStart) ri++;
    if (ri >= ranges.length || ranges[ri].start >= nodeEnd) continue;

    const frag = document.createDocumentFragment();
    let pos = 0;
    for (let k = ri; k < ranges.length && ranges[k].start < nodeEnd; k++) {
      const s = Math.max(ranges[k].start, nodeStart) - nodeStart;
      const e = Math.min(ranges[k].end, nodeEnd) - nodeStart;
      if (s > pos) frag.appendChild(document.createTextNode(value.slice(pos, s)));
      const mark = document.createElement('mark');
      mark.className = 'text-filter-hit';
      mark.textContent = value.slice(s, e);
      frag.appendChild(mark);
      pos = e;
    }
    if (pos < value.length) frag.appendChild(document.createTextNode(value.slice(pos)));
    textNode.parentNode.replaceChild(frag, textNode);
  }
}

/**
 * Whether any of the hunk's diff lines (added, removed or context; without
 * the leading +/-/space marker) satisfies `matcher`. "\ No newline at end of
 * file" marker lines are not diff content and never match.
 */
function hunkPassesTextFilter(hunk, matcher) {
  return hunk.lines.some(line => !line.startsWith('\\') && matcher(line.slice(1)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Word-level diff highlighting (git --word-diff-style), toggled by app.wordDiff
//
// Applies only to a removed/added line pair that a "replace" block within a
// hunk pairs up — the very same pairing the side-by-side view already uses
// (buildSplitTbody's pendingDel/pendingAdd grouping): consecutive '-' lines
// paired index-for-index with consecutive '+' lines, extras left unpaired.
// A paired line is tokenized and diffed at the word level; the changed
// tokens are wrapped in .worddiff-del / .worddiff-add, unchanged tokens
// render as plain text. Lines with no counterpart (pure add/delete) and
// context lines are unaffected — there is nothing to word-diff them against.
// Word-diffed cells render as plain text rather than through
// highlightHunkLines()'s syntax-highlighted HTML, since merging two
// independent inline-markup sources (syntax highlighting + word-diff spans)
// char-by-char is not attempted here.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Split a line into word / whitespace-run / single-punctuation tokens for
 * word-level diffing. Uses Unicode property escapes (\p{L}/\p{N}) rather
 * than \w so runs of non-Latin letters (e.g. Japanese comments) group into
 * one token instead of one token per character.
 */
function tokenizeForWordDiff(text) {
  return text.match(/[\p{L}\p{N}_]+|[^\S\r\n]+|[^\p{L}\p{N}_\s]/gu) || [];
}

/**
 * LCS-based token diff. Returns an ordered list of {type: 'equal'|'del'|'add', token}.
 * Guards against pathological (e.g. minified) lines, where an O(n*m) DP
 * table would be too large, by falling back to a whole-line replace.
 */
function diffWordTokens(oldTokens, newTokens) {
  const n = oldTokens.length, m = newTokens.length;
  if (n * m > 200000) {
    const ops = oldTokens.map(token => ({ type: 'del', token }));
    for (const token of newTokens) ops.push({ type: 'add', token });
    return ops;
  }

  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) dp[i] = new Uint32Array(m + 1);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldTokens[i] === newTokens[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (oldTokens[i] === newTokens[j]) { ops.push({ type: 'equal', token: oldTokens[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: 'del', token: oldTokens[i] }); i++; }
    else { ops.push({ type: 'add', token: newTokens[j] }); j++; }
  }
  while (i < n) { ops.push({ type: 'del', token: oldTokens[i] }); i++; }
  while (j < m) { ops.push({ type: 'add', token: newTokens[j] }); j++; }
  return ops;
}

/**
 * Filter a diffWordTokens() op list down to one side ('del' or 'add'),
 * merging adjacent same-state runs into {text, changed} segments ready for rendering.
 */
function buildWordDiffSegments(ops, side) {
  const segments = [];
  for (const op of ops) {
    let changed;
    if (op.type === 'equal') changed = false;
    else if (op.type === side) changed = true;
    else continue; // belongs to the other side
    const last = segments[segments.length - 1];
    if (last && last.changed === changed) last.text += op.token;
    else segments.push({ text: op.token, changed });
  }
  return segments;
}

/**
 * Pair up '-'/'+' line records within a hunk the same way buildSplitTbody()
 * visually pairs them (consecutive del-run × consecutive add-run, matched
 * index-for-index; a second replace block within the hunk starts a new
 * pairing group). Returns a Map<idx, partnerIdx> covering only paired lines.
 */
function computeWordDiffPairs(records) {
  const pairs = new Map();
  let delGroup = [], addGroup = [];
  const flush = () => {
    const n = Math.min(delGroup.length, addGroup.length);
    for (let k = 0; k < n; k++) {
      pairs.set(delGroup[k].idx, addGroup[k].idx);
      pairs.set(addGroup[k].idx, delGroup[k].idx);
    }
    delGroup = []; addGroup = [];
  };
  for (const r of records) {
    if (r.type === '-') { if (addGroup.length > 0) flush(); delGroup.push(r); }
    else if (r.type === '+') { addGroup.push(r); }
    else flush();
  }
  flush();
  return pairs;
}

// ─────────────────────────────────────────────────────────────────────────────
// Build a single hunk card element
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Walk a hunk's raw diff lines once and compute, for every line, its type
 * ('+' / '-' / ' ' / '\\' for "no newline at end of file"), stripped content,
 * and old/new file line numbers. Both the unified and side-by-side renderers
 * are built on top of this shared list so line numbering is identical (and
 * reviewed/hash identity, which is derived from hunk.lines directly, is
 * completely unaffected by which renderer is used).
 * @param {{header:string, lines:string[]}} hunk
 * @returns {Array<{idx:number, type:string, content:string, oldLabel:(number|''), newLabel:(number|'')}>}
 */
function computeLineRecords(hunk) {
  const { oldStart, newStart } = parseHunkHeader(hunk.header);
  let oldN = oldStart, newN = newStart;
  const records = [];

  hunk.lines.forEach((line, idx) => {
    if (line.startsWith('\\')) {
      records.push({ idx, type: '\\', content: line, oldLabel: '', newLabel: '' });
      return;
    }

    const type    = line[0];
    const content = line.length > 1 ? line.slice(1) : '';
    let oldLabel = '', newLabel = '';
    if (type === '+') {
      newLabel = newN++;
    } else if (type === '-') {
      oldLabel = oldN++;
    } else {
      oldLabel = oldN++;
      newLabel = newN++;
    }

    records.push({ idx, type, content, oldLabel, newLabel });
  });

  return records;
}

/**
 * Build a <td class="line-content"> cell for a single diff line record,
 * reusing the pre-computed highlight.js output when available.
 * @param {{idx:number,type:string,content:string}|null} record
 * @param {string[]|null} hlLines
 * @param {string|null} extraCls - additional CSS class(es) for this cell, or null for none
 * @param {Array<{color:string, keywords:string[]}>} [keywordGroups] - active keyword categories to highlight within this cell's text (see applyKeywordHighlight)
 * @param {Array<{text:string, changed:boolean}>|null} [wordDiffSegments] - when set (word-diff mode, paired del/add line), renders these segments instead of hlLines/plain content
 * @param {Function|null} [textFilterRanges] - range finder of the active text filter (buildTextFilterRangeFinder()) whose matches are highlighted (see applyTextFilterHighlight)
 * @returns {HTMLTableCellElement}
 */
function buildContentCell(record, hlLines, extraCls, keywordGroups, wordDiffSegments, textFilterRanges) {
  const td = document.createElement('td');
  td.className = 'line-content' + (extraCls ? ' ' + extraCls : '');
  if (!record) return td;

  const pfx = document.createElement('span');
  pfx.className = 'line-prefix';
  pfx.textContent = record.type === '\\' ? '' : record.type;
  td.appendChild(pfx);

  if (wordDiffSegments) {
    const side = record.type === '-' ? 'worddiff-del' : 'worddiff-add';
    for (const seg of wordDiffSegments) {
      if (seg.changed) {
        const span = document.createElement('span');
        span.className = side;
        span.textContent = seg.text;
        td.appendChild(span);
      } else {
        td.appendChild(document.createTextNode(seg.text));
      }
    }
  } else if (hlLines && record.idx < hlLines.length && htmlFragmentRange) {
    // Use a Range-based fragment parse to safely convert highlighted HTML
    // into DOM nodes (avoiding direct innerHTML assignment) without losing
    // leading indentation whitespace — see htmlFragmentRange's doc comment.
    const codeSpan = document.createElement('span');
    codeSpan.appendChild(htmlFragmentRange.createContextualFragment(hlLines[record.idx]));
    td.appendChild(codeSpan);
  } else {
    td.appendChild(document.createTextNode(record.content));
  }

  if (keywordGroups && keywordGroups.length) applyKeywordHighlight(td, keywordGroups);
  if (textFilterRanges && record.type !== '\\') applyTextFilterHighlight(td, textFilterRanges);

  return td;
}

/**
 * Build the <tbody> for the current (single-column) unified diff view.
 * `lineComments` is this hunk's { [lineIdx]: LineComment[] } map (or null),
 * whose comments are rendered as rows right below the line they belong to.
 */
function buildUnifiedTbody(hunk, hlLines, keywordGroups, lineComments, textFilterRanges) {
  const tbody = document.createElement('tbody');
  const records = computeLineRecords(hunk);
  const wordDiffPairs = app.wordDiff ? computeWordDiffPairs(records) : null;
  const wordDiffOpsCache = new Map(); // pair key (min of the two idx) -> diffWordTokens() ops

  for (const record of records) {
    const tr = document.createElement('tr');

    if (record.type === '\\') {
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'line-content line-no-newline';
      td.textContent = record.content;
      if (keywordGroups && keywordGroups.length) applyKeywordHighlight(td, keywordGroups);
      tr.appendChild(td);
      tbody.appendChild(tr);
      continue;
    }

    const cls = record.type === '+' ? 'line-add' : record.type === '-' ? 'line-del' : 'line-context';
    tr.className = cls;

    let wordDiffSegments = null;
    if (wordDiffPairs && wordDiffPairs.has(record.idx)) {
      const partnerIdx = wordDiffPairs.get(record.idx);
      const cacheKey = Math.min(record.idx, partnerIdx);
      let ops = wordDiffOpsCache.get(cacheKey);
      if (!ops) {
        const delRec = record.type === '-' ? record : records[partnerIdx];
        const addRec = record.type === '+' ? record : records[partnerIdx];
        ops = diffWordTokens(tokenizeForWordDiff(delRec.content), tokenizeForWordDiff(addRec.content));
        wordDiffOpsCache.set(cacheKey, ops);
      }
      wordDiffSegments = buildWordDiffSegments(ops, record.type === '-' ? 'del' : 'add');
    }

    const tdOld = document.createElement('td'); tdOld.className = 'line-num'; tdOld.textContent = String(record.oldLabel);
    const tdNew = document.createElement('td'); tdNew.className = 'line-num'; tdNew.textContent = String(record.newLabel);
    const tdCon = buildContentCell(record, hlLines, null, keywordGroups, wordDiffSegments, textFilterRanges);
    tdOld.appendChild(buildLineCommentAddButton(record));
    for (const td of [tdOld, tdNew, tdCon]) td.dataset.lineIdx = String(record.idx);
    tr.dataset.anchorIdx = String(record.idx);

    tr.appendChild(tdOld); tr.appendChild(tdNew); tr.appendChild(tdCon);
    tbody.appendChild(tr);
    appendLineCommentRows(tbody, [record], lineComments, 3);
  }

  return tbody;
}

/**
 * Build the <tbody> for the side-by-side (split) diff view: removed lines on
 * the left, added lines on the right, context lines spanning both sides.
 *
 * Pairing strategy: consecutive runs of '-' lines and consecutive runs of
 * '+' lines within a hunk are grouped and paired row-by-row (the shorter
 * side is padded with an empty cell). This is a simple, standard approach
 * for side-by-side diff views and does not require a full realignment
 * (Myers-style) of old vs. new content.
 */
function buildSplitTbody(hunk, hlLines, keywordGroups, lineComments, textFilterRanges) {
  const tbody = document.createElement('tbody');
  const records = computeLineRecords(hunk);

  let pendingDel = [];
  let pendingAdd = [];

  function emitPairedRow(delRec, addRec) {
    const tr = document.createElement('tr');
    tr.className = 'line-split-row';

    const oldCls = delRec ? 'line-del' : 'line-empty';
    const newCls = addRec ? 'line-add' : 'line-empty';

    let delSegments = null, addSegments = null;
    if (app.wordDiff && delRec && addRec) {
      const ops = diffWordTokens(tokenizeForWordDiff(delRec.content), tokenizeForWordDiff(addRec.content));
      delSegments = buildWordDiffSegments(ops, 'del');
      addSegments = buildWordDiffSegments(ops, 'add');
    }

    const tdOldNum = document.createElement('td');
    tdOldNum.className = 'line-num ' + oldCls;
    tdOldNum.textContent = delRec ? String(delRec.oldLabel) : '';

    const tdOldContent = buildContentCell(delRec, hlLines, oldCls, keywordGroups, delSegments, textFilterRanges);

    const tdNewNum = document.createElement('td');
    tdNewNum.className = 'line-num col-divider ' + newCls;
    tdNewNum.textContent = addRec ? String(addRec.newLabel) : '';

    const tdNewContent = buildContentCell(addRec, hlLines, newCls, keywordGroups, addSegments, textFilterRanges);

    if (delRec) {
      tdOldNum.appendChild(buildLineCommentAddButton(delRec));
      tdOldNum.dataset.lineIdx = tdOldContent.dataset.lineIdx = String(delRec.idx);
    }
    if (addRec) {
      tdNewNum.appendChild(buildLineCommentAddButton(addRec));
      tdNewNum.dataset.lineIdx = tdNewContent.dataset.lineIdx = String(addRec.idx);
    }
    tr.dataset.anchorIdx = [delRec, addRec].filter(Boolean).map(r => r.idx).join(' ');

    tr.appendChild(tdOldNum);
    tr.appendChild(tdOldContent);
    tr.appendChild(tdNewNum);
    tr.appendChild(tdNewContent);
    tbody.appendChild(tr);
    appendLineCommentRows(tbody, [delRec, addRec].filter(Boolean), lineComments, 4);
  }

  function flushPending() {
    const rows = Math.max(pendingDel.length, pendingAdd.length);
    for (let i = 0; i < rows; i++) {
      emitPairedRow(pendingDel[i] || null, pendingAdd[i] || null);
    }
    pendingDel = [];
    pendingAdd = [];
  }

  function emitContextRow(record) {
    const tr = document.createElement('tr');
    tr.className = 'line-context';

    const tdOldNum = document.createElement('td');
    tdOldNum.className = 'line-num';
    tdOldNum.textContent = String(record.oldLabel);

    // Context rows show identical content on both sides; build it once and
    // clone the node for the second column instead of re-parsing the same
    // highlighted HTML twice.
    const tdOldContent = buildContentCell(record, hlLines, null, keywordGroups, null, textFilterRanges);

    const tdNewNum = document.createElement('td');
    tdNewNum.className = 'line-num col-divider';
    tdNewNum.textContent = String(record.newLabel);

    const tdNewContent = tdOldContent.cloneNode(true);

    tdOldNum.appendChild(buildLineCommentAddButton(record));
    for (const td of [tdOldNum, tdOldContent, tdNewNum, tdNewContent]) td.dataset.lineIdx = String(record.idx);
    tr.dataset.anchorIdx = String(record.idx);

    tr.appendChild(tdOldNum);
    tr.appendChild(tdOldContent);
    tr.appendChild(tdNewNum);
    tr.appendChild(tdNewContent);
    tbody.appendChild(tr);
    appendLineCommentRows(tbody, [record], lineComments, 4);
  }

  function emitMarkerRow(record) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'line-content line-no-newline';
    td.textContent = record.content;
    if (keywordGroups && keywordGroups.length) applyKeywordHighlight(td, keywordGroups);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  for (const record of records) {
    if (record.type === '-') {
      // A new deletion block starting after an already-collected addition
      // block (i.e. a second replace within the same hunk) — flush first so
      // the two blocks don't get paired against each other.
      if (pendingAdd.length > 0) flushPending();
      pendingDel.push(record);
    } else if (record.type === '+') {
      pendingAdd.push(record);
    } else {
      flushPending();
      if (record.type === '\\') {
        emitMarkerRow(record);
      } else {
        emitContextRow(record);
      }
    }
  }
  flushPending();

  return tbody;
}

/** Rough per-part heights (px) for the --hunk-estimated-height placeholder set in buildHunkCard(). */
const HUNK_HEADER_ESTIMATED_PX = 40;
const HUNK_ROW_ESTIMATED_PX    = 20;

/**
 * highlight.js output per parsed hunk object, so re-renders of the same diff
 * (view mode / word-diff / filter / keyword changes) don't re-highlight every
 * hunk. Keyed by the hunk object itself: a newly loaded diff produces new
 * hunk objects, and the old entries are garbage-collected with them.
 * @type {WeakMap<object, {language:(string|null), hlLines:(string[]|null)}>}
 */
const hunkHighlightCache = new WeakMap();

function getHighlightedHunkLines(hunk, language, filePath) {
  const cached = hunkHighlightCache.get(hunk);
  if (cached && cached.language === language) return cached.hlLines;
  const hlLines = highlightHunkLines(hunk.lines, language, filePath);
  // A null result for a known language is a highlight.js failure; leave it
  // uncached so the next render retries, as it did before caching.
  if (hlLines || !language) hunkHighlightCache.set(hunk, { language, hlLines });
  return hlLines;
}

/**
 * `lineComments` is this hunk's { [lineIdx]: LineComment[] } map, or
 * undefined to look it up from localStorage (renderDiff() passes it in so
 * line comments are only read once per render). `keywordGroups` likewise
 * defaults to getActiveKeywordGroups() when not passed in.
 */
function buildHunkCard(filePath, hunk, status, language = null, lineComments = undefined, keywordGroups = undefined) {
  if (lineComments === undefined) lineComments = getHunkLineComments(filePath, hunk.hash);
  if (keywordGroups === undefined) keywordGroups = getActiveKeywordGroups();
  const card = document.createElement('div');
  card.className = 'hunk-card' + (status ? ' status-' + status : '');
  card.dataset.filePath = filePath;
  card.dataset.hunkHash = hunk.hash;
  // Placeholder height used by `content-visibility: auto` (see .hunk-card in
  // app.css) until the card is first rendered: header bar + optional split
  // view heading + one row per diff line. Only an estimate — keeping it close
  // to the real height keeps the scrollbar and scroll targets steady.
  card.style.setProperty('--hunk-estimated-height',
    `${HUNK_HEADER_ESTIMATED_PX + (app.viewMode === 'split' ? HUNK_ROW_ESTIMATED_PX : 0) + hunk.lines.length * HUNK_ROW_ESTIMATED_PX}px`);

  // ── Header bar ──────────────────────────────────────
  const bar = document.createElement('div');
  bar.className = 'hunk-header-bar';

  const toggleBtn = document.createElement('button');
  toggleBtn.className = 'hunk-toggle-btn';
  toggleBtn.title = '折りたたむ';
  toggleBtn.textContent = '▼';
  toggleBtn.addEventListener('click', () => {
    setHunkCollapsedState(card, !card.classList.contains('collapsed'));
  });

  const headerText = document.createElement('span');
  headerText.className = 'hunk-header-text';
  headerText.textContent = hunk.header;

  const statusGroup = document.createElement('div');
  statusGroup.className = 'review-status-group';
  statusGroup.setAttribute('role', 'group');
  statusGroup.setAttribute('aria-label', 'レビュー状態');
  for (const s of REVIEW_STATUSES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'review-status-btn status-' + s.value + (status === s.value ? ' active' : '');
    btn.dataset.status = s.value;
    btn.title = `${s.label}（キーボード: ${s.key}）`;
    btn.setAttribute('aria-pressed', String(status === s.value));
    btn.textContent = `${s.icon} ${s.label}`;
    btn.addEventListener('click', () => {
      const nextStatus = btn.classList.contains('active') ? null : s.value;
      setHunkReviewStatus(card, filePath, hunk.hash, nextStatus);
    });
    statusGroup.appendChild(btn);
  }

  const commentBadge = document.createElement('span');
  commentBadge.className = 'hunk-comment-badge';
  updateHunkCommentBadge(commentBadge, countLineComments(lineComments));

  bar.appendChild(toggleBtn);
  bar.appendChild(headerText);
  bar.appendChild(commentBadge);
  bar.appendChild(statusGroup);
  card.appendChild(bar);

  // ── Diff table ──────────────────────────────────────
  const body = document.createElement('div');
  body.className = 'hunk-body';

  const table = document.createElement('table');
  const isSplit = app.viewMode === 'split';
  table.className = 'diff-table' + (isSplit ? ' diff-table-split' : '');

  // Pre-compute highlighted lines for this hunk (may be null if unavailable).
  // When language is null, highlightHunkLines returns immediately (O(1)).
  const hlLines = getHighlightedHunkLines(hunk, language, filePath);
  const textFilterRanges = buildTextFilterRangeFinder(app.textFilter);

  if (isSplit) {
    // With table-layout: fixed, column widths come from the first row; the
    // colspan=2 header cells would split the width evenly across all four
    // columns, so declare them explicitly to keep the line-number gutters
    // narrow.
    const colgroup = document.createElement('colgroup');
    for (const cls of ['col-line-num', 'col-line-content', 'col-line-num', 'col-line-content']) {
      const col = document.createElement('col');
      col.className = cls;
      colgroup.appendChild(col);
    }
    table.appendChild(colgroup);

    const thead = document.createElement('thead');
    const trHead = document.createElement('tr');
    const thOld = document.createElement('th'); thOld.colSpan = 2; thOld.textContent = '変更前';
    const thNew = document.createElement('th'); thNew.colSpan = 2; thNew.className = 'col-divider'; thNew.textContent = '変更後';
    trHead.appendChild(thOld); trHead.appendChild(thNew);
    thead.appendChild(trHead);
    table.appendChild(thead);
    table.appendChild(buildSplitTbody(hunk, hlLines, keywordGroups, lineComments, textFilterRanges));
  } else {
    table.appendChild(buildUnifiedTbody(hunk, hlLines, keywordGroups, lineComments, textFilterRanges));
  }

  body.appendChild(table);
  card.appendChild(body);

  // Clicking anywhere in the hunk (header bar or diff body) focuses it, so
  // it can be reviewed with the mouse-click + Space keyboard shortcut flow
  // alongside j/k navigation. Skip when the click is the end of a text
  // selection drag within this card (e.g. copying diff text) rather than a
  // plain click — a leftover selection elsewhere on the page shouldn't block
  // focusing this hunk.
  card.addEventListener('click', handleLineCommentCardClick);
  card.addEventListener('change', handleLineCommentCardChange);
  card.addEventListener('click', () => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed &&
        card.contains(selection.anchorNode) && card.contains(selection.focusNode)) {
      return;
    }
    const index = getHunkCards().indexOf(card);
    if (index !== -1) setFocusedHunk(index, { scroll: false });
  });

  return card;
}

// ─────────────────────────────────────────────────────────────────────────────
// Set collapsed state on a hunk card
// ─────────────────────────────────────────────────────────────────────────────
function setHunkCollapsedState(card, collapsed) {
  const btn = card.querySelector('.hunk-toggle-btn');
  if (collapsed) {
    card.classList.add('collapsed');
    if (btn) { btn.textContent = '▶'; btn.title = '展開'; }
  } else {
    card.classList.remove('collapsed');
    if (btn) { btn.textContent = '▼'; btn.title = '折りたたむ'; }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Review status change (issue #51)
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Sets (or clears, if `newStatus` is null) a hunk's review status, persists
 * it, updates the card's DOM in place (status classes, status buttons),
 * and refreshes progress/filtering. The collapse state is left as is.
 * @param {HTMLElement} card
 * @param {string} filePath
 * @param {string} hash
 * @param {string|null} newStatus - one of REVIEW_STATUSES' values, or null for "unreviewed"
 */
function setHunkReviewStatus(card, filePath, hash, newStatus) {
  const ownerId = currentStateOwnerId();
  if (!ownerId) return;
  const allReviews = loadAllReviews();
  if (!allReviews[ownerId])           allReviews[ownerId] = Object.create(null);
  if (!allReviews[ownerId][filePath]) allReviews[ownerId][filePath] = Object.create(null);

  if (newStatus) {
    allReviews[ownerId][filePath][hash] = newStatus;
  } else {
    delete allReviews[ownerId][filePath][hash];
  }
  saveAllReviews(allReviews);
  scheduleSettingsAutoSave();

  // Cards sharing this file path + hash (identical hunk content, e.g. the
  // same change in two `git log -p` commits) share the stored status, so
  // repaint every one of them, not just the card that was clicked.
  const sameHunkCards = app.hunkCards.filter(c => c.dataset.filePath === filePath && c.dataset.hunkHash === hash);
  if (!sameHunkCards.includes(card)) sameHunkCards.push(card);
  for (const target of sameHunkCards) {
    for (const s of REVIEW_STATUSES) target.classList.remove('status-' + s.value);
    if (newStatus) target.classList.add('status-' + newStatus);

    for (const btn of target.querySelectorAll('.review-status-btn')) {
      const isActive = btn.dataset.status === newStatus;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  if (isReviewFilterActive(app.reviewFilter) && !hunkPassesReviewFilter(newStatus, app.reviewFilter)) {
    // The hunk no longer matches the review filter: drop just this card
    // instead of re-rendering the whole diff (falls back to a full render
    // when that isn't possible, see removeHunkCardInPlace()).
    if (!removeHunkCardInPlace(card)) {
      renderDiff();
      return;
    }
  }
  refreshProgress();
}

/**
 * Removes a hunk card that a filter now hides from the DOM and from
 * app.hunkCards, keeping keyboard focus on the same position (i.e. the next
 * hunk). Used for both the review-status filter and the "コメントありのみ"
 * filter. Returns false, without removing anything, when the caller must
 * re-render the whole diff instead:
 *  - the card is the last one in its file section (the section, its commit
 *    heading and the stat summary would have to change too), or
 *  - another rendered card shares its file path + hash (identical hunk
 *    content, e.g. the same change in two `git log -p` commits) — those
 *    share review status and line comments, so they must change together.
 */
function removeHunkCardInPlace(card) {
  const section = card.closest('.file-section');
  if (!section || section.querySelectorAll('.hunk-card').length <= 1) return false;
  const { filePath, hunkHash } = card.dataset;
  if (app.hunkCards.some(c => c !== card && c.dataset.filePath === filePath && c.dataset.hunkHash === hunkHash)) return false;
  const index = app.hunkCards.indexOf(card);
  card.remove();
  if (index !== -1) app.hunkCards.splice(index, 1);
  // A removed card before the focused one shifts it down by one; removing the
  // focused card itself leaves the index on its successor.
  const focusIndex = index !== -1 && index < app.focusedHunkIndex ? app.focusedHunkIndex - 1 : app.focusedHunkIndex;
  setFocusedHunk(focusIndex, { scroll: false });
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Refresh progress badges without re-rendering the whole diff
// ─────────────────────────────────────────────────────────────────────────────
function refreshProgress() {
  if (!app.parsedDiff || !app.currentProjectId) return;

  const projectReviews = (loadAllReviews()[currentStateOwnerId()]) || Object.create(null);
  let totalHunks = 0, totalReviewed = 0, totalNeedsChanges = 0, totalOnHold = 0;

  for (const file of getReviewFiles()) {
    const fileReviews = projectReviews[file.filePath] || Object.create(null);
    let rev = 0, needsChanges = 0, onHold = 0;
    for (const h of file.hunks) {
      const status = fileReviews[h.hash] || null;
      if (status) rev++;
      if (status === 'needs_changes') needsChanges++;
      if (status === 'on_hold') onHold++;
    }
    const total = file.hunks.length;
    totalHunks        += total;
    totalReviewed      += rev;
    totalNeedsChanges  += needsChanges;
    totalOnHold        += onHold;

    const el = app.fileProgressEls.get(file.filePath);
    if (el) {
      el.textContent = `${rev} / ${total} hunk レビュー済み`;
      el.className   = 'file-progress' + (rev === total ? ' complete' : '');
    }
  }

  setOverallProgress(totalReviewed, totalHunks, totalNeedsChanges, totalOnHold);
  refreshActiveProjectProgressBadges();
}

function setOverallProgress(reviewed, total, needsChanges = 0, onHold = 0) {
  const el = document.getElementById('overall-progress');
  let text = `全体: ${reviewed} / ${total} hunk レビュー済み`;
  const breakdown = [];
  if (needsChanges > 0) breakdown.push(`要修正 ${needsChanges}`);
  if (onHold > 0) breakdown.push(`保留 ${onHold}`);
  if (breakdown.length > 0) text += `（${breakdown.join('・')}）`;
  el.textContent = text;
  el.classList.toggle('has-progress', reviewed > 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Keyboard navigation between hunks (j/k to move focus, Space to toggle
// レビュー済み on the focused hunk). See keydown listener near the bottom of
// this script for the key handling itself.
// ─────────────────────────────────────────────────────────────────────────────
/** The currently rendered hunk cards in document order (app.hunkCards, maintained by renderDiff()). */
function getHunkCards() {
  return app.hunkCards;
}

/** The card that currently carries the .focused class (may be detached after a re-render). */
let focusedHunkCardEl = null;

/** Moves the .focused class to the card at app.focusedHunkIndex, touching only the previous and new card. */
function updateFocusedHunkVisual() {
  const next = app.hunkCards[app.focusedHunkIndex] || null;
  if (focusedHunkCardEl && focusedHunkCardEl !== next) focusedHunkCardEl.classList.remove('focused');
  if (next) next.classList.add('focused');
  focusedHunkCardEl = next;
}

/** Cancels the realign still pending from the last scrollIntoViewSettled() call, or null. */
let cancelPendingRealign = null;
/** How long a smooth scrollIntoViewSettled() waits for scrolling to start before assuming none is needed. */
const SMOOTH_SCROLL_START_TIMEOUT_MS = 150;

/**
 * scrollIntoView() that re-aligns once the cards around the target have been
 * laid out at their real height. Off-screen hunk cards use an estimated
 * height under `content-visibility: auto`, so the first scroll can land a
 * little off once they render: re-run it (instantly) two frames later, or
 * after a smooth scroll has finished (`scrollend`; where unsupported, the
 * smooth scroll is simply not corrected).
 */
function scrollIntoViewSettled(el, options) {
  // A newer scroll request supersedes a still-pending realign of an older one.
  if (cancelPendingRealign) cancelPendingRealign();
  el.scrollIntoView(options);
  const realign = () => { if (el.isConnected) el.scrollIntoView({ ...options, behavior: 'instant' }); };

  if (options.behavior === 'smooth') {
    // No `scrollend` fires when the target is already in place, so only wait
    // for one if a scroll actually started shortly after the request —
    // otherwise drop the listeners rather than leave a stale realign behind
    // to snap back on the user's next manual scroll.
    let scrolled = false;
    const onScroll = () => { scrolled = true; };
    const onScrollEnd = () => { cleanup(); realign(); };
    const noScrollTimer = setTimeout(() => { if (!scrolled) cleanup(); }, SMOOTH_SCROLL_START_TIMEOUT_MS);
    const cleanup = () => {
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('scrollend', onScrollEnd, true);
      clearTimeout(noScrollTimer);
      cancelPendingRealign = null;
    };
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('scrollend', onScrollEnd, true);
    cancelPendingRealign = cleanup;
  } else {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { cancelPendingRealign = null; realign(); });
    });
    cancelPendingRealign = () => { cancelAnimationFrame(frame); cancelPendingRealign = null; };
  }
}

// Moves keyboard focus to the hunk at `index` (clamped to the valid range of
// currently rendered hunks) and scrolls it into view unless `scroll: false`.
function setFocusedHunk(index, { scroll = true } = {}) {
  const cards = getHunkCards();
  if (cards.length === 0) {
    app.focusedHunkIndex = -1;
    updateFocusedHunkVisual();
    return;
  }

  const clamped = Math.max(0, Math.min(index, cards.length - 1));
  app.focusedHunkIndex = clamped;
  updateFocusedHunkVisual();

  if (scroll) {
    scrollIntoViewSettled(cards[clamped], { block: 'nearest' });
  }
}

function moveHunkFocus(delta) {
  const cards = getHunkCards();
  if (cards.length === 0) return;
  const current = app.focusedHunkIndex >= 0 ? app.focusedHunkIndex : 0;
  setFocusedHunk(current + delta);
}

/** Reads the currently focused hunk card's review status from its DOM classes, or null. */
function getHunkStatus(card) {
  for (const s of REVIEW_STATUSES) {
    if (card.classList.contains('status-' + s.value)) return s.value;
  }
  return null;
}

/** Space: cycles the focused hunk's status unreviewed → approved → needs_changes → on_hold → unreviewed. */
function cycleFocusedHunkStatus() {
  const cards = getHunkCards();
  if (app.focusedHunkIndex < 0 || app.focusedHunkIndex >= cards.length) return;
  const card = cards[app.focusedHunkIndex];
  const cycle = [null, ...REVIEW_STATUSES.map(s => s.value)];
  const next = cycle[(cycle.indexOf(getHunkStatus(card)) + 1) % cycle.length];
  setHunkReviewStatus(card, card.dataset.filePath, card.dataset.hunkHash, next);
}

/** Number keys (1/2/3): directly sets the focused hunk's status, toggling off if already set. */
function setFocusedHunkStatus(value) {
  const cards = getHunkCards();
  if (app.focusedHunkIndex < 0 || app.focusedHunkIndex >= cards.length) return;
  const card = cards[app.focusedHunkIndex];
  const next = getHunkStatus(card) === value ? null : value;
  setHunkReviewStatus(card, card.dataset.filePath, card.dataset.hunkHash, next);
}

function clearOverallProgress() {
  const el = document.getElementById('overall-progress');
  el.textContent = '';
  el.classList.remove('has-progress');
}

// ─────────────────────────────────────────────────────────────────────────────
// View mode toggle (unified <-> side-by-side)
// ─────────────────────────────────────────────────────────────────────────────
function updateViewModeButtons() {
  const unifiedBtn = document.getElementById('view-mode-unified');
  const splitBtn   = document.getElementById('view-mode-split');
  if (unifiedBtn) {
    unifiedBtn.classList.toggle('active', app.viewMode === 'unified');
    unifiedBtn.setAttribute('aria-pressed', String(app.viewMode === 'unified'));
  }
  if (splitBtn) {
    splitBtn.classList.toggle('active', app.viewMode === 'split');
    splitBtn.setAttribute('aria-pressed', String(app.viewMode === 'split'));
  }
}

function setViewMode(mode) {
  if (mode !== 'unified' && mode !== 'split') return;
  if (app.viewMode === mode) return;
  app.viewMode = mode;
  saveViewMode(mode);
  updateViewModeButtons();
  // Re-render immediately so the change is visible without reloading the file.
  // The reviewed/collapsed state lives in localStorage keyed by hunk hash, not
  // by DOM state, so it is unaffected by which renderer builds the markup.
  renderDiff();
}

/** Independent of view mode (works in both unified and split): see the
 *  "Word-level diff highlighting" comment above computeWordDiffPairs(). */
function updateWordDiffCheckbox() {
  const checkbox = document.getElementById('word-diff-checkbox');
  if (checkbox) checkbox.checked = app.wordDiff;
}

function setWordDiff(enabled) {
  enabled = !!enabled;
  if (app.wordDiff === enabled) return;
  app.wordDiff = enabled;
  saveWordDiff(enabled);
  updateWordDiffCheckbox();
  renderDiff();
}

// ─────────────────────────────────────────────────────────────────────────────
// Diff font (issue #139): family / size of the diff table, applied through
// css/app.css' --diff-font-family / --diff-font-size on <html> so the change
// takes effect without re-rendering the diff
// ─────────────────────────────────────────────────────────────────────────────
/** CSS-wide keywords, which a custom property substitutes as "guaranteed invalid". */
const CSS_WIDE_KEYWORD_RE = /^(?:initial|inherit|unset|revert|revert-layer)$/i;

/**
 * Whether a sanitized family can be used as a font-family value. An unparsable
 * value, a CSS-wide keyword or a function such as var() would make the custom
 * property invalid at computed-value time (the diff would fall back to the
 * inherited UI font), so they are ignored instead.
 */
function isUsableDiffFontFamily(family) {
  return !!family
    && !CSS_WIDE_KEYWORD_RE.test(family)
    && !/[a-z-]\(/i.test(family)
    && CSS.supports('font-family', family);
}

/**
 * Applies { family, size } (already sanitized) to the document. The error
 * message is only refreshed when `showError` is set (on commit rather than on
 * every keystroke, so half-typed values don't flash it).
 */
function applyDiffFont(font, showError) {
  const root = document.documentElement.style;
  const usable = isUsableDiffFontFamily(font.family);
  if (usable) {
    root.setProperty('--diff-font-family', font.family);
  } else {
    root.removeProperty('--diff-font-family');
  }
  if (font.size === DEFAULT_DIFF_FONT_SIZE) {
    root.removeProperty('--diff-font-size');
  } else {
    root.setProperty('--diff-font-size', `${font.size}px`);
  }
  if (!showError) return;
  const invalid = !!font.family && !usable;
  document.getElementById('diff-font-family-error').hidden = !invalid;
  document.getElementById('diff-font-family-input').setAttribute('aria-invalid', invalid ? 'true' : 'false');
}

/** Wires the settings modal's diff font controls and applies the saved font. */
function initDiffFontSettings() {
  const familyInput = document.getElementById('diff-font-family-input');
  const sizeInput = document.getElementById('diff-font-size-input');
  const font = loadDiffFont();
  familyInput.value = font.family;
  sizeInput.value = String(font.size);
  applyDiffFont(font, true);

  const update = (showError) => {
    saveDiffFont(font);
    applyDiffFont(font, showError);
  };
  // Preview while typing; on commit, show what was actually saved.
  familyInput.addEventListener('input', () => {
    font.family = sanitizeDiffFontFamily(familyInput.value);
    update(false);
  });
  familyInput.addEventListener('change', () => {
    font.family = sanitizeDiffFontFamily(familyInput.value);
    familyInput.value = font.family;
    update(true);
  });
  // Preview while typing / using the spinner, but only for in-range values;
  // the committed value is clamped and written back on change.
  sizeInput.addEventListener('input', () => {
    const n = Number(sizeInput.value);
    if (sizeInput.value === '' || !Number.isInteger(n) || n < DIFF_FONT_SIZE_MIN || n > DIFF_FONT_SIZE_MAX) return;
    font.size = n;
    update(false);
  });
  sizeInput.addEventListener('change', () => {
    font.size = sizeInput.value === '' ? font.size : sanitizeDiffFontSize(sizeInput.value);
    sizeInput.value = String(font.size);
    update(false);
  });
  document.getElementById('diff-font-reset-btn').addEventListener('click', () => {
    font.family = '';
    font.size = DEFAULT_DIFF_FONT_SIZE;
    familyInput.value = '';
    sizeInput.value = String(font.size);
    update(true);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Empty state helpers
// ─────────────────────────────────────────────────────────────────────────────
function showEmptyState(html) {
  document.getElementById('diff-container').innerHTML = '';
  app.fileProgressEls.clear();
  app.hunkCards = [];
  const el = document.getElementById('empty-state');
  el.innerHTML = html;
  el.style.display = 'block';
  clearOverallProgress();
}
