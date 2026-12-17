# 開発者ガイド（index.html / css / js）

> **対象読者**: コードを修正・拡張する開発者向け。ユーザー向けの説明は [README.md](../README.md) を参照。

---

## 目次

1. [ファイル構成の概要](#ファイル構成の概要)
2. [HTML 構造](#html-構造)
3. [JavaScript モジュール構成](#javascript-モジュール構成)
4. [データフロー](#データフロー)
5. [主要モジュール詳解](#主要モジュール詳解)
   - [Storage keys](#storage-keys)
   - [Application state](#application-state)
   - [Character encoding detection](#character-encoding-detection)
   - [localStorage helpers](#localstorage-helpers)
   - [Diff parser](#diff-parser)
   - [Large-hunk splitting](#large-hunk-splitting)
   - [Syntax highlighting helpers](#syntax-highlighting-helpers)
   - [Hashing](#hashing)
   - [Render: sidebar project list](#render-sidebar-project-list)
   - [Collections（プロジェクトコレクション）](#collectionsプロジェクトコレクション)
   - [Render: full diff view](#render-full-diff-view)
   - [Build a single hunk card](#build-a-single-hunk-card)
   - [Keyboard navigation](#keyboard-navigation)
   - [Line comments](#line-comments)
   - [Auto line comments](#auto-line-comments)
   - [Review memos](#review-memos)
   - [Export / Import](#export--import)
   - [File System Access API — file handles](#file-system-access-api--file-handles)
   - [File System Access API — directory handles & settings folder](#file-system-access-api--directory-handles--settings-folder)
   - [File loading](#file-loading)
   - [Initialise](#initialise)
6. [状態管理の全体像](#状態管理の全体像)
7. [ハンクの同一性判定 (hunk hash)](#ハンクの同一性判定-hunk-hash)
8. [サイドバイサイド表示の仕組み](#サイドバイサイド表示の仕組み)
9. [ファイル読み込みの全フロー](#ファイル読み込みの全フロー)
10. [よくある修正パターン](#よくある修正パターン)

---

## ファイル構成の概要

```
index.html           ← エントリポイント（HTML マークアップ。CSS / JS を読み込む）
css/
  app.css            ← アプリ全体の CSS
js/                  ← アプリロジック（機能単位に分割。詳細は「JavaScript モジュール構成」）
vendor/
  highlight.min.js   ← highlight.js v11.9.0（minified、オフライン用に同梱）
  highlight-github.css ← highlight.js の GitHub テーマ
docs/
  index.html.md      ← 本ドキュメント（開発者向け解説）
README.md            ← ユーザー向けドキュメント
test/                ← テスト用 .diff サンプルファイル
```

ビルドプロセスは存在せず、`index.html` をブラウザで直接開く（`file://` でも可）だけで動作します。CSS / JS / highlight.js はすべてリポジトリ内のファイルを相対パスで読み込み、外部リソースへの通信は一切ありません（CSP の `script-src 'self'` / `style-src 'self'` で同一オリジンのファイルのみ許可）。

---

## HTML 構造

```
<html>
  <head>
    <link rel="stylesheet" href="vendor/highlight-github.css">  ← highlight.js テーマ CSS
    <script src="vendor/highlight.min.js">                ← highlight.js (minified)
    <link rel="stylesheet" href="css/app.css">              ← アプリ全体の CSS
  <body>
    <div id="app">
      <aside id="sidebar">      ← 左サイドバー（ファイル読み込み・「設定保存」/「設定読込」ボタン（保存状態表示・
                                   外部変更通知「読み込む」導線を含む）・プロジェクト一覧（#83 でコンパクト表示化）。
                                   フォルダ選択等の設定項目は #61 で、エクスポート/インポートは #83 で設定モーダルへ移動済み。
                                   右端の `#sidebar-resizer` ハンドルをドラッグして幅を変更可能（issue #94、
                                   `initSidebarResizer()`。メモパネルの `#memo-panel-resizer` と同じ Pointer Events
                                   パターン。幅は `localStorage` には保存されず、セッション内のみ有効）
      <main id="main">
        <div id="top-bar">      ← ヘッダーバー（ビュー切替・フィルター・設定/メモボタン・進捗。実装では class="topbar"）。
                                   各項目は絵文字アイコンのみで表示し、説明は data-tooltip のカスタムツールチップ
                                   （#topbar-tooltip）で表示する
        <div class="autosave-warning-banner" id="autosave-warning-banner"> ← 自動保存失敗時の警告バナー（トップバー直下、通常は非表示。#60）
        <div id="diff-container"> ← diff 表示エリア（JS で動的生成）
        <div id="empty-state">  ← 未読み込み時の案内テキスト
      <aside class="memo-panel" id="memo-panel">   ← レビューメモパネル（狭い画面はスライドオーバーレイ、
                                   1200px以上は .layout 内の3カラム目として常時ドッキング表示。#57）
    <div id="conflict-modal">   ← ファイル名衝突ダイアログ
    <div class="modal-overlay" id="settings-modal-overlay"> ← 設定モーダル（エクスポート/インポート（#83）・
                                   既定のフォルダ・保存先フォルダ・文字コードを表示。#61。キーワードカテゴリは
                                   #93 で別モーダルへ移動済み。「設定保存」「設定読込」ボタン自体はサイドバー
                                   （メイン画面）に配置）
    <div class="modal-overlay" id="keyword-modal-overlay"> ← キーワードハイライトモーダル（issue #93。
                                   設定モーダルから分離。トップバーの「🎨 ハイライト」ボタンで開閉。
                                   中身（#keyword-categories 等のID）は移動前と同一）
    <script src="js/*.js">       ← アプリロジック本体（「JavaScript モジュール構成」の表の順に複数読み込む）
```

---

## JavaScript モジュール構成

アプリロジックは `js/` 配下に機能単位で分割され、`index.html` 末尾の `<script src>` で下表の順（ファイル順）に読み込まれます。各ファイル内はさらに `// ──…──` のセクション区切りで論理的に分割されています。

- ES Modules は使っていません（`file://` 直接オープンでは CORS 制約によりモジュールを読み込めないため）。通常の classic script なので、各ファイルのトップレベル宣言（関数・`const`・`let`）はすべてのファイルから参照できるグローバルとして共有されます。
- そのため読み込み順に意味があります。**トップレベル（読み込み時に即実行されるコード）から、後続ファイルで宣言される関数・定数を呼び出してはいけません**（`ReferenceError` になります）。イベントハンドラや関数本体の中から参照する分には、実行時点で全ファイルが読み込み済みなので問題ありません。
- 起動処理 `init()` は最後に読み込まれる `js/init.js` にあります。

| ファイル | セクション名 | 役割 |
|---|---|---|
| `js/state.js` | **Storage keys** | `localStorage` キー定数 |
| `js/state.js` | **Application state** | `app` オブジェクト（ランタイム状態） |
| `js/state.js` | **localStorage helpers** | プロジェクト・レビュー・メモ等の読み書き |
| `js/state.js` | **Diff view mode** | Unified / Side-by-side モード保存（`loadViewMode()`/`saveViewMode()`）。単語単位差分表示（word-diff）のON/OFF永続化（`loadWordDiff()`/`saveWordDiff()`）も同じセクションにある |
| `js/encoding.js` | **Character encoding detection / decoding** | UTF-8 / Shift_JIS / EUC-JP 自動判定。`git log -p`/`git show` 出力はコミットメッセージとソースを別々に判定する（`decodeGitLog()`） |
| `js/keywords.js` | **Keyword highlight** | キーワードのカテゴリ別ハイライト機能（カテゴリごとに色を設定、カテゴリ単位で一致回数カウントのON/OFFも可能、カテゴリ単位でハイライト自体のON/OFFも可能、カテゴリ単位で大文字小文字を区別するかどうかも選択可能（issue #95）、カテゴリ単位で全体設定／プロジェクト毎の設定を選択可能）。新規カテゴリの色は `pickUnusedKeywordColor()` が既存カテゴリと重複しない色（固定パレット→ゴールデンアングルで生成する追加色）を自動選定する |
| `js/keywords.js` | **Keyword line extraction** | キーワード行抽出機能（issue #79。キーワードハイライトとは別機能）のデータ層。登録したエントリごとに、差分中の追加/削除行（`+`/`-` で始まる行。コンテキスト行は対象外）から一致する行を抽出する（`extractKeywordMatches()`）。1エントリの `keyword` はキーワードハイライトと同様 `,` 区切りで複数指定でき（issue #91）、`parseKeywords()` でパースした上でいずれか1つでも一致すれば（OR）その行を抽出する。各エントリは `fileFilter`（issue #92）も持ち、ファイルパスに対する部分一致（常に大文字小文字を区別しない）で対象ファイルを絞り込める。空文字列（未指定・旧データの既定値）なら全ファイルが対象。`caseSensitive`（issue #95）はキーワード一致の大文字小文字区別をエントリ単位で切り替える（デフォルトは区別しない）。キーワードは全体設定／プロジェクト毎の設定を選択可能。UI部分は後述の「Keyword line extraction UI」セクションを参照 |
| `js/file-handles.js` | **File System Access API — file handles** | IndexedDB へのファイルハンドル保存。プロジェクトごとの外部更新チェック（`checkProjectFileUpdates()`、issue #83）もこのセクションにある |
| `js/file-handles.js` | **File System Access API — directory handles** | IndexedDB へのフォルダハンドル保存 |
| `js/collections.js` | **Project ID generation** | `filename__proj_YYYYMMDD_NNN` 形式の ID 生成 |
| `js/collections.js` | **Collections — data layer** | プロジェクトコレクションの保存（`loadCollections()` 等）と、状態の保存先ID解決（`getStateOwnerId()` / `currentStateOwnerId()`）、設定の適用範囲 → 保存先ID の解決（`scopeOwnerId()`）、適用範囲セレクトの選択肢生成（`appendSettingScopeOptions()`）。詳細は [Collections](#collectionsプロジェクトコレクション) を参照 |
| `js/diff-parser.js` | **Unified diff parser** | `parseDiff()` — diff テキスト → 構造化データ。`git log -p` 出力も認識し、各ファイルに由来コミット情報（`commit`）を付与する |
| `js/diff-parser.js` | **Large-hunk splitting** | 大きなハンクを分割して表示 |
| `js/utils.js` | **Syntax highlighting helpers** | highlight.js ラッパー・言語検出 |
| `js/utils.js` | **Hashing** | Web Crypto API / djb2 フォールバック |
| `js/utils.js` | **HTML escaping** | `esc()` ユーティリティ |
| `js/utils.js` | **Parse @@ header** | `parseHunkHeader()` — ハンクヘッダのパース |
| `js/utils.js` | **Top bar tooltip refresh hook** | `refreshTopbarTooltip()` — トップバーの共有ツールチップを再描画するフック。描画処理本体は「Top bar tooltips」（`js/init.js`）の `initTopbarTooltips()` が `refreshTopbarTooltip.render` として後から登録する。`refreshMemoBadge()`（`js/comments.js`）から呼ばれるため、`js/init.js` より先に読み込まれるこのファイルに置いている（登録前は何もしない） |
| `js/sidebar.js` | **Sidebar review-progress badge** | `updateProjectProgressBadge()` — サイドバーの各プロジェクト名の左に表示する、残レビューhunk数（または全レビュー済みなら✓）バッジ。詳細は [Render: sidebar project list](#render-sidebar-project-list) を参照 |
| `js/sidebar.js` | **Sidebar open-comment badge** | `updateCommentBadge()` / `refreshCommentBadges()` — レビュー進捗バッジの右に表示する未完了コメント数（`💬 N`）バッジ。詳細は [Render: sidebar project list](#render-sidebar-project-list) を参照 |
| `js/sidebar.js` | **Render: sidebar project list** | `renderProjectList()`。#83 でコンパクト表示化（詳細は折りたたみ、外部更新バッジ表示）。プロジェクト1件の描画は `buildProjectItem()`、コレクションのグループ表示は `buildCollectionGroup()` |
| `js/sidebar.js` | **Sidebar project selection mode** | サイドバーの「☑ 選択」による複数選択モード（`setProjectSelectMode()` / `toggleProjectSelected()`）と、操作バー `#project-select-bar`（コレクション操作・一括削除）の描画（`renderProjectSelectBar()`） |
| `js/diff-view.js` | **Render: stat summary** | `renderStatSummary()` — `git diff --stat` 風サマリパネル |
| `js/diff-view.js` | **Render: full diff view** | `renderDiff()`。`buildCommitSectionHeader()` によるコミット見出しの挿入もこの近辺にある |
| `js/diff-view.js` | **Word-level diff highlighting** | `computeWordDiffPairs()` / `diffWordTokens()` — `git --word-diff` 相当の単語単位ハイライト（トップバーの「単語単位で差分表示」チェックボックスで切替）。詳細は [Build a single hunk card](#build-a-single-hunk-card) を参照 |
| `js/diff-view.js` | **Build a single hunk card** | `buildHunkCard()` |
| `js/diff-view.js` | **Set collapsed state** | ハンクの折りたたみ |
| `js/diff-view.js` | **Review status change** | `setHunkReviewStatus()` — 承認/要修正/保留の切り替え処理 |
| `js/diff-view.js` | **Refresh progress badges** | `refreshProgress()` — 再レンダリングなしで進捗更新 |
| `js/diff-view.js` | **Keyboard navigation** | `j` / `k` / `Space` / `1` / `2` / `3` / `c` ショートカット（キー処理自体は Event listeners セクションの `keydown` リスナー） |
| `js/diff-view.js` | **View mode toggle** | Unified ↔ Split ボタン処理 |
| `js/diff-view.js` | **Diff font** | 差分表示のフォント設定（issue #139）。`applyDiffFont()` が CSS カスタムプロパティ `--diff-font-family` / `--diff-font-size` を `<html>` に設定し、`initDiffFontSettings()` が設定モーダルの入力欄を初期化・イベント登録する。詳細は [Storage keys](#storage-keys) の `SK_DIFF_FONT` を参照 |
| `js/diff-view.js` | **Empty state helpers** | 空状態メッセージ表示 |
| `js/comments.js` | **Line comments** | 行コメントの追加・編集・削除（`addLineComment()` 等）、diff 内のコメント行・入力欄の描画、ハンクヘッダーの件数バッジ、`c` キー処理（`openLineCommentComposerForFocusedHunk()`）、メモパネル内の一覧描画（`renderLineCommentList()`）とジャンプ（`jumpToLineComment()`）。詳細は [Line comments](#line-comments) を参照 |
| `js/comments.js` | **Review memos** | レビューメモ（スライドパネル、リサイズハンドル）。パネル下部には行コメント一覧（`#line-comment-section`）も同居するが、その描画は「Line comments」セクション側にある |
| `js/projects.js` | **Project actions** | プロジェクトの選択・削除（単体 `deleteProject()` / 一括 `deleteProjects()`）・並び替え |
| `js/projects.js` | **Collection actions** | コレクションの作成・追加・除外・名前変更・解散（`createCollectionFromProjects()` / `addProjectsToCollection()` / `removeProjectsFromCollections()` / `renameCollection()` / `dissolveCollection()`）と、参加時の状態マージ（`mergeStateIntoOwner()`）・除外時の状態／設定コピー（`copyStateToOwner()` / `copyCollectionSettingsToProject()`） |
| `js/projects.js` | **Conflict modal** | ファイル名衝突ダイアログ |
| `js/projects.js` | **File loading** | ファイル選択・ドロップ時の読み込み処理、保存済みファイル参照からの再読み込み（単体 `reloadProjectFile()` / 全プロジェクト一括 `reloadAllProjectFiles()`、共通処理 `reloadProjectFileCore()`） |
| `js/persistence.js` | **Export / Import** | JSON エクスポート / インポート。UI（ボタン・ファイル入力）は #83 で設定モーダルへ移動したが、データ層のこのセクション自体は移動していない |
| `js/persistence.js` | **Settings folder** | 設定フォルダへの自動保存・読み込み、自動保存失敗時のトップ警告表示 |
| `js/events.js` | **Event listeners** | UI イベントの登録（設定モーダルの開閉処理を含む。#61） |
| `js/events.js` | **Drag & drop** | ドラッグ&ドロップ対応 |
| `js/keywords-ui.js` | **Keyword categories** | キーワードカテゴリの追加・編集・削除UI（各カテゴリは有効/無効チェック・色・キーワード・全体/プロジェクトの適用範囲・一致回数カウントのON/OFFとバッジ・大文字小文字区別のON/OFF（issue #95、「Aa」チェックボックス）・削除ボタンを1行に横並び表示する省スペースなレイアウト）。「一括登録」ボタンから複数行のテキストボックスでキーワードをまとめて登録でき（1行＝1カテゴリとして分割登録、登録先を全体設定／このプロジェクトのみから選択可能）、その処理は `bulkAddKeywordCategories()` が担う。UI自体はトップバーの「🎨 ハイライト」ボタンで開く専用モーダル `#keyword-modal-overlay`（issue #93。以前は設定モーダル内にあった）にある |
| `js/keywords-ui.js` | **Keyword line extraction UI** | キーワード行抽出モーダル（issue #79）の行編集UI（キーワードテキスト・対象ファイル名（issue #92）・大文字小文字区別のON/OFF（issue #95、「Aa」チェックボックス）・全体/プロジェクトの適用範囲・削除ボタン）、抽出結果の描画（`renderExtractResults()`）、モーダルの開閉処理。データ層の関数群（`loadExtractKeywords()` 等）は「Keyword highlight」直後の「Keyword line extraction」セクションにあるが、UI部分はこのセクションにまとまっている。モーダル本体（`.extract-modal`）は幅 `90vw`（issue #90。他のモーダルの基準サイズである `.modal` の `width: 92%; max-width: 500px;` を上書き）で、抽出結果が横に長くなりがちな用途に合わせて広めに表示する |
| `js/auto-comments.js` | **Auto line comments** | 自動行コメントのデータ層。ルール（キーワード＋コメント本文）の保存（全体/プロジェクト）、適用済みログ、ルールを現在の diff に適用する `applyAutoLineComments()`。詳細は [Auto line comments](#auto-line-comments) を参照 |
| `js/auto-comments.js` | **Auto line comments UI** | トップバーの「🤖 自動コメント」ボタンで開くモーダル `#auto-comment-modal-overlay` のルール編集UI（有効/無効・キーワード・Aa・+のみ・対象ファイル名・適用範囲・削除・コメント本文）、「▶ 今すぐ適用」ボタン（`runAutoLineCommentsManually()`）、モーダルの開閉処理。行編集UIの見た目はキーワード行抽出のクラス（`.extract-keyword-*`）を流用する |
| `js/exclude-files.js` | **Excluded files** | 除外ファイルのデータ層。ルール（`.gitignore` 形式のグロブ）の保存（全体/コレクション/プロジェクト）、グロブのコンパイル（`compileExcludeGlob()`）、プロジェクトに適用されるルールでの判定（`buildExcludeFileMatcher()` / `partitionExcludedFiles()` / `filterExcludedFiles()`）、表示中の diff のレビュー対象ファイル（`getReviewFiles()`）。詳細は [Excluded files](#excluded-files) を参照 |
| `js/exclude-files.js` | **Excluded files UI** | トップバーの「🚫 除外ファイル」ボタンで開くモーダル `#exclude-file-modal-overlay` のルール編集UI（有効/無効・パターン・適用範囲・削除）と、表示中の diff で除外されるファイルのプレビュー、diff 上部の除外通知バー（`buildExcludedFilesNotice()`）、モーダルの開閉処理 |
| `js/collection-auto-rules.js` | **Collection auto-add rules — data layer** | コレクション自動追加ルール（issue #132）の保存（`loadCollectionAutoRules()` 等）、ファイル名との照合（`matchCollectionAutoRules()`）、新規プロジェクトへの適用（`applyCollectionAutoRulesToProject()`）、既存プロジェクトへの一括適用（`applyCollectionAutoRulesToExistingProjects()`）。詳細は [Collections](#collectionsプロジェクトコレクション) を参照 |
| `js/collection-auto-rules.js` | **Collection auto-add rules — settings modal UI** | 設定モーダルの「コレクション自動追加ルール」欄（ルール一覧の ↑↓✕、追加時の正規表現エラー表示、テスト入力欄のプレビュー、「既存のプロジェクトに適用…」ボタン） |
| `js/init.js` | **Top bar tooltips** | トップバーのアイコン化されたボタン・チェックボックス（各要素の `data-tooltip`）の説明を、ホバー／キーボードフォーカス時に共有要素 `#topbar-tooltip` へ即時表示する `initTopbarTooltips()`。ツールチップは要素の下に表示し、画面端ではみ出さないよう左右位置をクランプする。メモボタンの未完了件数の内訳も `refreshMemoBadge()` がこのツールチップ文言に反映する |
| `js/init.js` | **Top bar text filter** | `initTextFilter()` — トップバーのテキストフィルタ（`#text-filter-input`、大小区別 `#text-filter-case-checkbox`、正規表現 `#text-filter-regex-checkbox`）の入力を `app.textFilter` に反映して `renderDiff()` する（入力は `TEXT_FILTER_DEBOUNCE_MS` でデバウンス、`Esc` でクリア）。不正な正規表現は入力欄に `.invalid` / `aria-invalid` を付けて入力欄の隣に「正規表現エラー」（`#text-filter-error`）を表示し、ツールチップをエラー文言に差し替えたうえで `app.textFilter` を更新しない（直前の条件を維持）。クエリが空のままのオプション切り替えなど、結果が変わらない変更では再描画しない |
| `js/init.js` | **Initialise** | `init()` — 起動時初期化 |

> セクションは各ファイル内で上記の順に出現します（正確な行番号はメンテナンスコストが高いため記載していません）。該当箇所を探す際は、セクション区切りコメント（`// ──…──`）の直後にあるセクション名で `js/` 配下を検索してください。

---

## データフロー

### diff ファイル読み込み時の全体フロー

```
ユーザーがファイルを選択 / D&D
          │
          ▼
    loadFile(file)
          │
          ├─ decodeGitLog(buffer, encodingPref)  文字コード自動判定 → テキスト変換
          │     （`git log -p`/`git show` はコミットメッセージとソースを別々に判定）
          │
          ├─ parseDiff(text)           diff テキスト → 構造化配列
          │     │
          │     └─ splitLargeHunk()   巨大ハンクを分割
          │
          ├─ プロジェクト名衝突チェック
          │     └─ showConflictModal() (衝突時) → ユーザー選択待ち
          │
          ├─ generateProjectId()       新規 ID を生成
          │
          ├─ computeAllHashes(files)   各ハンクに SHA-256 ハッシュを付与
          │
          ├─ saveProjects() / saveFileContent()  localStorage に保存
          │
          ├─ app.currentProjectId = id  ランタイム状態を更新
          │
          ├─ applyAutoLineComments()  自動行コメントのルールを適用
          │
          └─ renderDiff()             画面を再描画
```

### レビュー状態変更時のフロー

```
レビュー状態ボタン クリック / Space / 数字キー (setHunkReviewStatus)
          │
          ├─ loadAllReviews()          既存レビュー状態を読み込み
          ├─ reviews[ownerId][filePath][hunkHash] = 'approved' | 'needs_changes' | 'on_hold'
          │  （ownerId = currentStateOwnerId()：コレクション所属中はコレクションID、それ以外はプロジェクトID）
          │  （クリック済みの状態をもう一度選ぶとキーを削除 = 未レビューに戻す）
          ├─ saveAllReviews()          localStorage に保存
          ├─ カードの status-* クラス / ボタンの active・aria-pressed を更新
          │  （同じ filePath + hash のカードが複数表示されていれば、すべてを同じ状態に更新）
          ├─ 折りたたみ状態は変更しない（手動で折りたたんだカードはそのまま）
          └─ 新しい状態がフィルタ条件に一致する（isReviewFilterActive(app.reviewFilter) が false の場合を含む）なら refreshProgress() のみ。
             一致しなくなった場合は removeHunkCardInPlace() でそのカードだけを DOM と app.hunkCards から取り除き
             （フォーカスは同じ位置＝次のハンクに留まる）、refreshProgress()。
             そのカードがファイル内で最後の1枚だった場合（ファイル見出し・コミット見出し・stat サマリーも変わるため）、
             または同じ filePath + hash のカードが他にも表示されている場合（git log -p で同一内容のハンクが複数コミットにあるなど。
             レビュー状態・行コメントを共有するため一緒に変わる必要がある）のみ renderDiff() 全体を再実行
```

---

## 主要モジュール詳解

### Storage keys

`localStorage` に使うキーをすべて定数として集中管理しています。

```javascript
const SK_PROJECTS        = 'gitLocalReview_projects';
const SK_REVIEWS         = 'gitLocalReview_reviews';
const SK_MEMOS           = 'gitLocalReview_memos';
const SK_CURRENT         = 'gitLocalReview_currentProject';
const SK_FILES           = 'gitLocalReview_files';
const SK_VIEW_MODE       = 'gitLocalReview_viewMode';
const SK_WORD_DIFF       = 'gitLocalReview_wordDiff';
const SK_REVIEW_FILTER   = 'gitLocalReview_reviewFilter';
const SK_PROJECT_SORT    = 'gitLocalReview_projectSort';
const SK_KEYWORDS        = 'gitLocalReview_keywords';
const SK_PROJECT_KEYWORDS = 'gitLocalReview_projectKeywords';
const SK_EXTRACT_KEYWORDS = 'gitLocalReview_extractKeywords';
const SK_PROJECT_EXTRACT_KEYWORDS = 'gitLocalReview_projectExtractKeywords';
const SK_MEMO_BULK_DELIMITER = 'gitLocalReview_memoBulkDelimiter';
const SK_LINE_COMMENTS   = 'gitLocalReview_lineComments';
const SK_COMMENT_FILTER  = 'gitLocalReview_commentFilter';
const SK_HIDE_DONE_LINE_COMMENTS = 'gitLocalReview_hideDoneLineComments';
const SK_AUTO_COMMENT_RULES = 'gitLocalReview_autoCommentRules';
const SK_PROJECT_AUTO_COMMENT_RULES = 'gitLocalReview_projectAutoCommentRules';
const SK_AUTO_COMMENT_APPLIED = 'gitLocalReview_autoCommentApplied';
const SK_EXCLUDE_FILE_RULES = 'gitLocalReview_excludeFileRules';
const SK_PROJECT_EXCLUDE_FILE_RULES = 'gitLocalReview_projectExcludeFileRules';
const SK_COLLECTIONS     = 'gitLocalReview_collections';
const SK_COLLECTION_INITIAL_STATE = 'gitLocalReview_collectionInitialState';
const SK_COLLECTION_AUTO_RULES = 'gitLocalReview_collectionAutoRules';
const SK_DIFF_FONT       = 'gitLocalReview_diffFont';
```

> **プロジェクトID / コレクションID:** `SK_REVIEWS` / `SK_MEMOS` / `SK_LINE_COMMENTS` / `SK_AUTO_COMMENT_APPLIED` と、`SK_PROJECT_KEYWORDS` / `SK_PROJECT_EXTRACT_KEYWORDS` / `SK_PROJECT_AUTO_COMMENT_RULES` の各マップのキー（以下 `projectId` と表記）には、プロジェクトIDだけでなくコレクションID（`coll_…`）も入ります。詳細は [Collections](#collectionsプロジェクトコレクション) を参照してください。

`SK_KEYWORDS` は全体設定（どのプロジェクトでも適用される）キーワードカテゴリの JSON エンコードされた配列 `{ id, keywords, color, countEnabled, enabled, caseSensitive }[]` を保持します（`loadGlobalKeywordCategories()` / `saveGlobalKeywordCategories()`）。#50 以前の値（単一のカンマ区切り文字列）は読み込み時に自動的に単一カテゴリへ移行されます。`countEnabled`（#59 で追加、真偽値）はこのカテゴリのキーワード一致回数をカウント・表示するかどうかで、`sanitizeKeywordCategories()` は未設定値を `false` として扱います（既存カテゴリ・新規カテゴリともデフォルトはカウント無効）。`enabled`（#71 で追加、真偽値）はこのカテゴリのキーワードを実際にハイライトするかどうかで、`sanitizeKeywordCategories()` は未設定値を `true` として扱います（既存カテゴリ・新規カテゴリともデフォルトはハイライト有効）。`getActiveKeywordGroups()` は `enabled: false` のカテゴリをハイライト対象から除外しますが、`countEnabled` による一致回数カウントには影響しません（無効化中のカテゴリも件数は表示され続けます）。設定UIではカテゴリ行の先頭チェックボックスでこの値を切り替えます（`buildKeywordCategoryRow()`）。モーダル上部の「全て有効」「全て無効」ボタン（`setAllKeywordCategoriesEnabled(enabled, scope)`、issue #111）では、現在表示中の全カテゴリ（全体設定 + アクティブプロジェクト自身のカテゴリ）の `enabled` を一括変更できます（キーワード行抽出の `setAllExtractKeywordsEnabled()` と同じパターン）。`scope` 引数（省略時 `'all'`、issue #113）に `'global'` / `'project'` を渡すと、対象を全体設定または現在のプロジェクト自身のカテゴリだけに絞れます。これに対応する「全体設定を全て有効」「全体設定を全て無効」「プロジェクトの設定を全て有効」「プロジェクトの設定を全て無効」の4ボタンがモーダル上部に並び、プロジェクト側の2ボタンはアクティブなプロジェクトが無いとき無効化されます（`renderKeywordCategoryList()` が毎回 `disabled` を更新）。`caseSensitive`（issue #95、真偽値）はこのカテゴリのキーワード一致で大文字小文字を区別するかどうかで、`sanitizeKeywordCategories()` は未設定値を `false` として扱います（既存カテゴリ・新規カテゴリともデフォルトは区別しない＝従来通りの挙動）。`findRawKeywordRanges(text, keywords, caseSensitive)` がこのフラグに応じて比較前の `toLowerCase()` をスキップし、`getActiveKeywordGroups()` の返す各グループにも `caseSensitive` が含まれて `findKeywordRanges()`／`applyKeywordHighlight()` に伝播します。件数バッジ（`countKeywordMatches(keywords, caseSensitive)`）にも同じフラグが渡されるため、大文字小文字の区別有無でカウント結果も変わります。設定UIではカテゴリ行の「Aa」チェックボックスで切り替えます。

`SK_PROJECT_KEYWORDS`（#68 で追加）はプロジェクト毎のキーワードカテゴリを保持する JSON エンコードされたマップ `{ [projectId]: category[] }` で、各プロジェクトの配列は `SK_KEYWORDS` と同じカテゴリ形状です（`loadProjectKeywordCategories(projectId)` / `saveProjectKeywordCategories(projectId, categories)`）。カテゴリ1件ずつに「全体設定」か「このプロジェクトのみ」かの適用範囲（scope）があり、サイドバーのセレクトで切り替えると `moveKeywordCategoryScope()` が該当カテゴリを `SK_KEYWORDS` と `SK_PROJECT_KEYWORDS` の間で移動させます。`loadKeywordCategories()` は現在アクティブなプロジェクトの文脈で実際にハイライト・表示に使う「全体設定 + アクティブプロジェクト自身のカテゴリ」をマージした一覧を返し、各要素に `scope: 'global' | 'project'` を付与します（設定UIやカテゴリの移動先判定はこの `scope` を見て行います）。プロジェクトが削除されると、そのプロジェクト用のエントリは `deleteProjectKeywordCategories()` により `SK_PROJECT_KEYWORDS` から削除されます（全体設定のカテゴリは影響を受けません）。

`SK_EXTRACT_KEYWORDS` / `SK_PROJECT_EXTRACT_KEYWORDS`（issue #79 で追加）はキーワード行抽出機能専用のストレージで、キーワードハイライトの `SK_KEYWORDS` / `SK_PROJECT_KEYWORDS` とは独立しています。`SK_EXTRACT_KEYWORDS` は全体設定のキーワードの JSON エンコードされた配列 `{ id, keyword, fileFilter, caseSensitive, addedOnly, enabled }[]`（`loadGlobalExtractKeywords()` / `saveGlobalExtractKeywords()`）、`SK_PROJECT_EXTRACT_KEYWORDS` はプロジェクト毎のキーワードを保持する JSON エンコードされたマップ `{ [projectId]: entry[] }`（`loadProjectExtractKeywords(projectId)` / `saveProjectExtractKeywords(projectId, keywords)`）です。スコープの考え方・`loadExtractKeywords()`（マージ済みビューを返す）・`moveExtractKeywordScope()`・プロジェクト削除時の `deleteProjectExtractKeywords()` は、いずれも上記のキーワードハイライトの仕組みと同じパターンに倣っています。色やカウントON/OFFといったハイライト用のフィールドは持ちません。`fileFilter`（issue #92）はファイルパスに対する部分一致（常に大文字小文字を区別しない）の絞り込み文字列で、空文字列（未指定・#92 以前に保存されたエントリの既定値、`sanitizeExtractKeywords()` が補完）なら全ファイルが対象になります。`caseSensitive`（issue #95、真偽値）はキーワード一致（`fileFilter` の一致には影響しません）で大文字小文字を区別するかどうかで、`sanitizeExtractKeywords()` は未設定値を `false` として扱います（既存エントリ・新規エントリともデフォルトは区別しない＝従来通りの挙動）。`extractKeywordMatches(raw, fileFilter, caseSensitive, addedOnly)` がこのフラグに応じて比較前の `toLowerCase()` をスキップします。UIではキーワード入力欄の隣の「Aa」チェックボックスで切り替えます。`addedOnly`（issue #106、真偽値）は抽出対象を追加行（`+` で始まる行）のみに絞り込むかどうかで、`sanitizeExtractKeywords()` は未設定値を `false` として扱います（既存エントリ・新規エントリともデフォルトは追加行・削除行の両方が対象＝従来通りの挙動）。`extractKeywordMatches()` はこのフラグが true のとき `-` で始まる行をスキップします。UIではキーワード入力欄の隣の「+のみ」チェックボックス（`buildExtractKeywordRow()`）で切り替え、有効な場合は抽出結果の見出しに `[追加行のみ]` が付加されます（`buildExtractResultSection()`）。また各抽出結果の見出しには「📋 コピー」ボタンがあり、`copyExtractMatchesToClipboard()` がその欄のマッチ行を `filePath: +/-content` 形式（1行1マッチ）でクリップボードにコピーします（`navigator.clipboard.writeText()`、外部通信は発生しません）。`enabled`（issue #109、真偽値）はそのキーワードの抽出を有効にするかどうかで、`sanitizeExtractKeywords()` は未設定値を `true` として扱います（既存エントリ・新規エントリともデフォルトは有効）。`renderExtractResults()` は `enabled: false` のエントリを抽出結果一覧から丸ごと除外します（行自体を作りません）。UIでは各行先頭のチェックボックス（`buildExtractKeywordRow()`）で個別に切り替えられるほか、モーダル上部の「全て有効」「全て無効」ボタン（`setAllExtractKeywordsEnabled(enabled, scope)`）で、現在表示中の全キーワード（全体設定 + アクティブプロジェクト自身のキーワード）の `enabled` を一括変更できます。`scope` 引数（省略時 `'all'`、issue #113）に `'global'` / `'project'` を渡すと、対象を全体設定または現在のプロジェクト自身のキーワードだけに絞れます。これに対応する「全体設定を全て有効」「全体設定を全て無効」「プロジェクトの設定を全て有効」「プロジェクトの設定を全て無効」の4ボタンがモーダル上部に並び、プロジェクト側の2ボタンはアクティブなプロジェクトが無いとき無効化されます（`renderExtractKeywordList()` が毎回 `disabled` を更新）。

`SK_REVIEWS` の各ハンクの値は #51 以降 `'approved' | 'needs_changes' | 'on_hold'` のいずれか（キー自体が無ければ未レビュー）です。#51 以前の値（真偽値 `true`）は `normalizeReviewStatus()` により読み込み時に自動的に `'approved'` へ変換されます（`sanitizeReviewsData()` 経由、ローカルの既存データ・インポートしたJSON両方に適用）。

`SK_REVIEW_FILTER` は #56 以降、JSON エンコードされた `{ unreviewed, approved, needs_changes, on_hold }` の真偽値マップ（`REVIEW_FILTER_KEYS`）です。キーに対応するチェックボックスがオンのステータスのハンクのみが表示対象になります（OR 条件）。全キーが `true`（初期値）のとき、および全キーが `false`（何もチェックしていない状態）のときは、いずれもフィルタなし＝すべて表示として扱われます（`isReviewFilterActive()`）。#51〜#55 時代の単一選択文字列値（`'all' | 'unreviewed' | 'needs_changes'`）、およびそれ以前の真偽値のみの `gitLocalReview_unreviewedOnly` キーは、初回読み込み時に新しいマップ形式へ自動移行されます（`loadReviewFilter()`）。

`SK_WORD_DIFF` は `'true' | 'false'` の文字列一つだけを保持する単純なキーで、トップバーの「単語単位で差分表示」チェックボックスの状態を `SK_VIEW_MODE`（Unified / Split）とは独立に永続化します（`loadWordDiff()` / `saveWordDiff()`）。詳細は [Word-level diff highlighting](#build-a-single-hunk-card) を参照してください。

`SK_LINE_COMMENTS` は行コメントを `{ [projectId]: { [filePath]: { [hunkHash]: { [lineIdx]: LineComment[] } } } }` の形で保持します（`loadAllLineComments()` / `saveAllLineComments()`、不正値は `sanitizeLineCommentsData()` が除去）。`SK_COMMENT_FILTER` は「💬コメントあり」表示フィルタの ON/OFF を `'true' | 'false'` の文字列で保持し、`SK_REVIEW_FILTER` とは独立しています（`loadCommentFilter()` / `saveCommentFilter()`）。`SK_HIDE_DONE_LINE_COMMENTS`（issue #124、#138 で適用範囲をメモパネルの一覧まで拡大。キー名は既存設定を引き継ぐため据え置き）は設定モーダルの「対応済みのコメントを非表示にする（差分内・メモパネル）」／メモパネルの「✓ 対応済みを隠す」の ON/OFF を `'true' | 'false'` の文字列で保持します（`loadHideDoneLineComments()` / `saveHideDoneLineComments()`）。詳細は [Line comments](#line-comments) を参照してください。

`SK_AUTO_COMMENT_RULES` / `SK_PROJECT_AUTO_COMMENT_RULES` は自動行コメントのルール（全体設定の配列 / `{ [projectId]: rule[] }`）、`SK_AUTO_COMMENT_APPLIED` は「どのルールをどの行に適用済みか」のログ（`{ [projectId]: { [filePath]: { [hunkHash]: { [lineIdx]: ruleId[] } } } }`）です。詳細は [Auto line comments](#auto-line-comments) を参照してください。

`SK_EXCLUDE_FILE_RULES` / `SK_PROJECT_EXCLUDE_FILE_RULES` は除外ファイルのルール（全体設定の配列 / `{ [projectId または collectionId]: rule[] }`）です。詳細は [Excluded files](#excluded-files) を参照してください。

`SK_COLLECTIONS` はプロジェクトコレクションの一覧 `{ id, name, createdAt }[]` です（`loadCollections()` / `saveCollections()`、不正値は `sanitizeCollections()` が除去）。所属はプロジェクト側の `collectionId` に保持します。`SK_COLLECTION_AUTO_RULES`（issue #132）はコレクション自動追加ルール `{ id, pattern }[]`（全体設定のみ、配列の順が照合順）です（`loadCollectionAutoRules()` / `saveCollectionAutoRules()`、不正な正規表現は `sanitizeCollectionAutoRules()` が除去）。詳細は [Collections](#collectionsプロジェクトコレクション) を参照してください。

`SK_COLLECTION_INITIAL_STATE`（issue #130）は設定モーダルの「コレクションの初期状態」を `'open' | 'closed'` の文字列で保持します（`loadCollectionInitialState()` / `saveCollectionInitialState()`、未設定・不正値は `'open'`）。ページ読み込み時のサイドバーのコレクションの開閉状態にのみ使い、変更しても現在の開閉状態は変わりません（次回読み込みから反映）。`'closed'` のときは `init()` が、復元するプロジェクト（`SK_CURRENT`）を含むコレクション以外のIDを `collapsedCollectionIds` に入れてから最初の `renderProjectList()` を呼びます。

`SK_DIFF_FONT`（issue #139）は設定モーダルの「差分のフォント」を `{ family, size }` の JSON で保持します（`loadDiffFont()` / `saveDiffFont()`、未設定・不正値は `{ family: '', size: 12 }`。既定値に戻したときはキーを削除）。`family` は CSS の `font-family` 形式の文字列で、`''` は既定（`'SFMono-Regular', Consolas, 'Courier New', monospace`）を意味します。読み書きの両方で `sanitizeDiffFontFamily()`（`;` `{` `}` `<` `>` `\` と制御文字を除去、200文字まで）と `sanitizeDiffFontSize()`（整数に丸めて 10〜20px に収める）を通します。
- 反映は `applyDiffFont()` が `document.documentElement.style` に `--diff-font-family` / `--diff-font-size` を設定するだけなので `renderDiff()` は不要です（入力中に即時プレビュー）。既定値（`css/app.css` の `:root`）と同じ場合はプロパティを削除します。`CSS.supports('font-family', …)` で解釈できない値と、CSS-wide キーワード（`initial` / `inherit` 等）・`var()` 等の関数は適用せず（カスタムプロパティが computed-value time で無効になり UI フォントに化けるため）、確定時（`change`）に入力欄の下へエラーを表示します。確定時にはサニタイズ後の値を入力欄に書き戻します。
- `.diff-table` の `font-family` / `font-size` に加え、行の高さ（`line-height: calc(var(--diff-font-size) + 8px)`、既定 20px）・行番号列の幅（`calc(var(--diff-font-size) * 3.5 + 8px)`、既定 50px）・`+`/`-` プレフィックスの幅がフォントサイズに追従します。差分内の行コメントはフォントファミリーは UI フォントのまま、本文（`.line-comment-text`）と編集欄のサイズのみ追従します（`calc(var(--diff-font-size) + 1px)`、既定 13px）。行コメント行の左パディング（`calc(var(--diff-font-size) * 3.5 + 18px)`、既定 60px）も行番号列の幅に比例して変わります。UI（サイドバー・トップバー・モーダル等）のフォントは対象外です。
- 使えるのは端末にインストール済みのフォントのみです（Web フォントは外部通信禁止・CSP の `default-src 'none'` により読み込みません）。候補は `<datalist id="diff-font-family-options">` の固定リストで、`queryLocalFonts()` は使いません。端末ごとにインストール済みフォントが異なるため、エクスポート JSON・設定フォルダ保存の対象外です。

`SK_MEMO_BULK_DELIMITER`（issue #104 で追加）はメモの一括登録で使う区切り文字（複数文字可、プロジェクト間で共有）を保持する単純な文字列キーです（`loadMemoBulkDelimiter()` / `saveMemoBulkDelimiter(delimiter)`）。キーが未設定または空文字列の場合は `DEFAULT_MEMO_BULK_DELIMITER`（`'---'`）にフォールバックします。詳細は [Review memos](#review-memos) を参照してください。

---

### Application state

`app` オブジェクトがランタイム状態を保持します。`localStorage` に保存されない揮発性データです。

```javascript
const app = {
  currentProjectId: null,   // 現在選択中のプロジェクト ID
  parsedDiff: null,          // parseDiff() の戻り値（構造化 diff データ）
  fileProgressEls: new Map(),// filePath → <span> 要素（進捗バッジ）
  projectBadgeEls: new Map(),// projectId → <span> 要素（サイドバーのレビュー進捗バッジ）
  viewMode: 'unified',       // 'unified' | 'split'
  wordDiff: false,           // 単語単位差分表示（word-diff）のON/OFF。viewMode とは独立
  reviewFilter: { unreviewed: true, approved: true, needs_changes: true, on_hold: true }, // 表示するハンクをステータス別に絞り込むチェックボックス群の状態
  commentFilter: false,      // true のとき行コメントが付いたハンクのみ表示（reviewFilter と AND）
  textFilter: { query: '', caseSensitive: false, regex: false }, // テキストフィルタ。query が空でなければその文字列を含む行があるハンクのみ表示（他のフィルタと AND。保存しない）
  hideDoneLineComments: false, // true のとき diff 内のチェック済み行コメントと、メモパネル一覧の対応済みメモ・行コメントを非表示（SK_HIDE_DONE_LINE_COMMENTS に保存）
  hideAllLineComments: false,  // true のとき diff 内の行コメントを一時的にすべて非表示（保存しない。再読み込みで表示に戻る）
  showExcludedFiles: false,    // true のとき除外ファイルも diff に表示する（進捗には含めない。保存しない）
  focusedHunkIndex: -1,      // キーボードフォーカス中のハンクインデックス
  hunkCards: [],             // 現在レンダリング中のハンクカード要素（文書順）。renderDiff() が構築し、removeHunkCardInPlace() が同期。getHunkCards() が返す
};
```

`app` とは別に、サイドバーの UI 状態としてモジュール変数 `expandedProjectIds`・`projectsWithExternalFileUpdate`（[Render: sidebar project list](#render-sidebar-project-list) 参照）、`collapsedCollectionIds`（折りたたみ中のコレクション）、`projectSelectMode` / `selectedProjectIds`（複数選択モードとその選択中ID）があります。いずれも保存されません（`collapsedCollectionIds` の初期値のみ `SK_COLLECTION_INITIAL_STATE` で決まります）。

---

### Character encoding detection

`decodeAuto(buffer: ArrayBuffer)` が単一バッファの自動判定を担う中心的な関数です。

```
ArrayBuffer
     │
     ├─ UTF-8 BOM あり → UTF-8 確定
     ├─ TextDecoder('utf-8', {fatal:true}) 成功 → UTF-8 確定
     └─ 失敗 → scoreShiftJis(bytes) と scoreEucJp(bytes) を比較
               → スコアの高い方を採用 (Shift_JIS or EUC-JP)
```

スコアリングは、各文字コードで有効な多バイトシーケンスの出現頻度をバイト列から計算します。

**`git log -p` / `git show` 出力の混在文字コード対応（`decodeGitLog()`）:** Git はコミットメッセージ（`Author:`/`Date:`/本文）を diff 対象のソースファイルとは独立した文字コード（通常 UTF-8）で出力するため、EUC-JP/Shift_JIS で保存されたソースファイルに対して `git log -p` を実行すると、1つのバイト列の中にコミットメッセージ部分（UTF-8）とソース部分（EUC-JP 等）が混在することがある。`decodeAuto()` でバッファ全体を単一の文字コードとして判定・デコードすると、どちらか一方が文字化けする。

`decodeGitLog(buffer, encoding)` はこの問題に対応するため、文字コード自動判定（`encoding === 'auto'`）の場合に限り、デコード前に生バイト列を行単位で走査してセクション分割する：

```
ArrayBuffer（バイト列のまま）
     │
     ├─ splitGitLogByteLines(buffer)
     │     行頭が "commit " → 以降を 'message' セクションに分類
     │     行頭が "diff --git " → 以降を 'source' セクションに分類
     │     （マーカーは ASCII なので UTF-8/Shift_JIS/EUC-JP のいずれでも
     │      バイト列として同一 → デコード前の分類が可能）
     │
     ├─ 'message' セクションのバイトだけを連結 → decodeAuto() で個別に判定・デコード
     ├─ 'source'  セクションのバイトだけを連結 → decodeAuto() で個別に判定・デコード
     │
     └─ 元の行順どおりに再結合して1つのテキストに戻す
```

`commit ` 行が1つも無い（`git diff` の素の出力など）場合は 'message' セクションが存在しないため、`decodeAuto(buffer)` を1回呼ぶだけの従来どおりの経路にフォールバックする。文字コードを明示指定（`auto` 以外）した場合は、両セクションとも同じ指定文字コードでデコードするだけなので分割自体を行わない。

戻り値は `{text, encoding, messageEncoding}`。`encoding` はソース側の解決済み文字コード（従来どおりプロジェクトの `resolvedEncoding` として保存・表示）、`messageEncoding` はコミットメッセージ側の解決済み文字コード（別判定が行われなかった場合は `undefined`）。プロジェクトの `resolvedMessageEncoding` が `resolvedEncoding` と異なる場合、サイドバーの文字コード選択（「自動判定」オプション）にソース側・コミットメッセージ側の両方が表示される。

---

### localStorage helpers

プロジェクト・レビュー状態・メモ・ファイル内容の読み書きを担います。

**主要関数:**

| 関数 | 説明 |
|---|---|
| `loadProjects()` | プロジェクト一覧を配列で返す |
| `saveProjects(projects)` | プロジェクト一覧を保存 |
| `loadAllReviews()` | `{ projectId: { filePath: { hunkHash: 'approved' \| 'needs_changes' \| 'on_hold' } } }` 形式で返す（キーが無ければ未レビュー） |
| `saveAllReviews(reviews)` | レビュー状態を保存 |
| `loadAllMemos()` | `{ projectId: MemoItem[] }` 形式で返す |
| `saveAllMemos(memos)` | メモを保存 |
| `loadFileContent(projectId)` | diff テキスト本文を返す |
| `saveFileContent(projectId, text)` | diff テキスト本文を保存 |
| `deleteFileContent(projectId)` | diff テキスト本文を削除 |
| `loadAllLineComments()` | `{ projectId: { filePath: { hunkHash: { lineIdx: LineComment[] } } } }` 形式で返す |
| `saveAllLineComments(comments)` | 行コメントを保存 |
| `deleteLineCommentsForProject(projectId)` | プロジェクト削除時にそのプロジェクトの行コメントを削除 |

`sanitizeReviewsData()` / `sanitizeMemosData()` / `sanitizeLineCommentsData()` / `sanitizeFilesData()` は localStorage の値が不正なフォーマットだった場合に安全なデフォルト値に戻すガード関数です。

---

### Diff parser

```javascript
parseDiff(text: string): Array<{filePath, hunks, commit}>
```

**パースの流れ:**

```text
入力: unified diff テキスト
  "diff --git a/foo b/foo"  → 新しいファイルエントリを開始（commit フィールドに現在の curCommit を設定）
  "+++ b/foo"               → filePath を確定（rename 対応）
  "@@ -1,5 +1,6 @@"        → 新しいハンクを開始
  " " / "+" / "-" / "\"    → ハンクに行を追加
  次の "diff --git" / EOF   → ハンクとファイルを確定 (commit)
```

各ハンクは `{ header: string, lines: string[] }` の形式です。ハンクの確定時に `splitLargeHunk()` が呼ばれ、行数が多いハンクは複数に分割されます。

**`git log -p` 入力への対応:** `commit <hash>` 行（`GIT_LOG_COMMIT_LINE_RE` で検出。7〜64桁の16進数を受理し、SHA-1（40桁）・短縮ハッシュ・SHA-256（64桁、`--object-format=sha256` リポジトリ）のいずれにも対応）が現れると、以降の `diff --git` で作られるファイルエントリすべてに、そのコミットの `{ hash, shortHash, author, date, subject }` を `commit` フィールドとして持たせます。`Author:` / `Date:` / `Merge:` 行と、インデントされたコミットメッセージ本文の最初の1行（`subject`）を拾い、それ以外の本文行は読み飛ばします。`git show <commit>` の既定出力も同じ `commit <hash>` ヘッダーを持つため同様に検出され、そのコミットの見出しが表示されます（`git show` を単体の1コミットの `git log -p` として扱っている形です）。`commit` が常に `null` のままなのは、`commit` 行が一切出現しない通常の `git diff` 出力のみです。マージコミット（`git log -p` はデフォルトでマージコミットの差分を出力しない）は対応する `diff --git` が現れず、ファイルエントリが1つも生成されないため、パース結果に一切現れません（レビュー対象がないコミットとして扱われます）。

---

### Large-hunk splitting

`splitLargeHunk(hunk)` は、1 ハンクの行数が多い場合に「変更なし行のまとまり」を境にサブハンクへ分割します。これにより UI 上で大量の unchanged 行を持つハンクが扱いやすくなります。

分割点で区切った結果、`+` / `-` 行を 1 行も含まない（コンテキスト行だけの）グループができた場合は、レビュー対象のない空ハンクにならないよう、直前の変更ありグループの末尾コンテキストとして結合します（先頭側で直前に変更ありグループがない場合は、直後の変更ありグループの先頭に結合）。結合後のグループが 1 つだけなら分割しません。動作確認用サンプルは `test/context-only-split.diff`。

分割後の各サブハンクには、元のハンクヘッダ情報から正確な `@@ -oldStart,oldCount +newStart,newCount @@` が再計算されます（`splitLargeHunk()` 内のインラインロジックで処理されます）。

---

### Syntax highlighting helpers

**言語検出:**

```javascript
detectLanguage(filePath: string): string | null
```

`filePath` の拡張子から highlight.js の言語 ID を返します。対応していない拡張子は `null`（プレーンテキスト表示）。

**ハイライト処理:**

```javascript
highlightHunkLines(lines: string[], language: string, filePath: string): string[] | null
```

ハンク内の `+` / `-` / ` ` 行のテキスト部分をまとめて highlight.js でハイライトし、行ごとの HTML を返します。`<span>` タグが行をまたいで開いていた場合は `splitHighlightedLines()` が正しく閉じ/開きを挿入します。

---

### Hashing

各ハンクの同一性判定に使うハッシュは、**ハンクの内容行（`@@` ヘッダを除く）のテキスト**を入力として計算されます。

```javascript
async sha256hex(text: string): Promise<string>   // Web Crypto または djb2hex フォールバック
async computeAllHashes(files: Array): Promise<void>  // 全ハンクに hash を付与
```

- `sha256hex()` は Web Crypto API (`crypto.subtle`) が使える環境では SHA-256 を使用
- `file://` プロトコルなど Crypto API が使えない場合は `djb2hex()` にフォールバック
- `computeAllHashes(files)` が `parsedDiff` の全ファイル・全ハンクに対して `sha256hex()` を呼び出し、`hunk.hash` にセットします

同じ内容のハンクは行番号が変わっても同じハッシュになるため、diff が更新されてもレビュー済み状態が引き継がれます。

---

### Render: sidebar project list

```javascript
renderProjectList()
```

`loadProjects()` で取得したリストを `sortProjects()` でソートし、サイドバーの `#project-list` に DOM を構築します。現在アクティブなプロジェクト (`app.currentProjectId`) には `active` クラスが付与されます。File System Access API が利用可能なプロジェクトには「🔃 再読み込み」ボタンが表示されます。

**コンパクト表示（issue #83）:** 各項目は標準でファイル名・更新時間・（あれば）再読み込みボタンのみを表示し、それ以外（プロジェクトID・文字コード選択・リセット/削除ボタン）は `.proj-details`（`.project-item.expanded` のときだけ `display: block`）に格納されて折りたたまれています。開閉は項目ごとの `▸`/`▾` トグルボタン（`.proj-expand-toggle`）で行い、開閉状態はモジュール変数 `expandedProjectIds`（`Set<projectId>`）が保持します。`localStorage` には保存されない揮発性の UI 状態で、ページを再読み込みするとすべて折りたたみ状態に戻ります。

**外部更新の可視化（issue #83）:** モジュール変数 `projectsWithExternalFileUpdate`（`Set<projectId>`、`checkProjectFileUpdates()` が更新）にプロジェクトIDが含まれる場合、ファイル名の先頭に 🆕 バッジ（`.proj-update-badge`）が付き、再読み込みボタンに `.btn-reload-update` クラスが付いて配色が変わります。いずれもクリックで「🔃 再読み込み」を実行すれば通常の見た目に戻ります（`reloadProjectFile()` → `updateExistingProject()` 経由で `recordProjectFileBaseline()` が呼ばれ、`projectsWithExternalFileUpdate` からも削除されます）。

**全プロジェクトの一括再読み込み:** サイドバーの「📂 Diffファイルを開く」の下にある「🔃 全てのプロジェクトを再読み込み」ボタン（`#reload-all-btn`）は `reloadAllProjectFiles()` を呼び、ファイル参照（`projectIdsWithHandles`）を持つ全プロジェクトを1件ずつ順に `reloadProjectFileCore()`（単体の `reloadProjectFile()` と共通の処理。アラートは出さずに結果を返す）で再読み込みします。各再読み込みは `updateExistingProject()` 経由で対象プロジェクトを表示中にするため、最後に実行前に表示していたプロジェクトを `activateProject()` で表示し直します。結果（成功件数・ファイル参照がなくスキップした件数・失敗したプロジェクトと理由）は最後に1つのアラートでまとめて表示します。実行中はボタンを無効化します。File System Access API が使えない環境ではファイル参照が存在しないため、ボタン自体を非表示にします（`init()`）。

**レビュー進捗バッジ:** 各プロジェクトのファイル名の左に `.proj-progress-badge`（`<span>`）を1つ配置し、`updateProjectProgressBadge(projectId, el)` が中身を描画します。未レビューのハンクが残っていれば残数（`.badge-remaining`、赤系）、diff の全ハンクにレビューステータスが付いていれば ✓（`.badge-complete`、緑系。ハンクが0件の diff も「残りが無い」として ✓ 扱いになります）を表示し、そのプロジェクトの diff テキストが保存されていない、または計算がまだ完了していない（進捗が不明）場合のみバッジ自体を非表示（`hidden`）にします。

現在アクティブなプロジェクト（`app.currentProjectId`）は `app.parsedDiff` と `loadAllReviews()` からその場で同期的に計算します（`countHunkProgress()`）。それ以外のプロジェクトは diff テキストを `loadFileContent()` で読み、`parseDiff()` + `computeAllHashes()`（非同期、Web Crypto）で全ハンクをハッシュ化する必要があるため、その結果のハンクキー（ファイルパス＋ハッシュ）を `projectProgressCache`（`Map<projectId, {files}>`）にキャッシュします（`getKnownProjectHunkFiles()`）。キャッシュは `saveFileContent()` / `deleteFileContent()` で diff テキストが変わったときに破棄されるため、レビューのたびに diff テキスト全体を読み直すことはありません。件数自体はキャッシュせず、描画のたびにその時点のレビュー状態（`loadAllReviews()[getStateOwnerId(projectId)]`）から数えるため、リセット・インポートや、同じコレクションの別プロジェクトでのレビュー変更でバッジが古くなることはありません。非同期計算が完了した時点で `renderProjectList()` が別の描画を行っている可能性があるため、結果は必ずその時点の `app.projectBadgeEls.get(projectId)` を経由して反映します（古い `<span>` 要素への書き込みを避けるため）。ハンクのレビューステータスが変わるたびに `refreshProgress()` → `refreshActiveProjectProgressBadges()` が、アクティブなプロジェクト（コレクション所属中はコレクションの全メンバーとコレクション見出し）のバッジを更新します。

**未完了コメントバッジ（issue #129）:** レビュー進捗バッジの右に `.proj-comment-badge`（`💬 N`、黄色系）を配置し、state owner ID（コレクション所属中はコレクションID、それ以外はプロジェクトID）の未チェックの行コメント数（`countOpenLineComments(map)`）＋未完了メモ数を表示します（0件なら `hidden`）。ツールチップ（`title`）は「未完了コメント: 行コメント N 件 / メモ N 件」の内訳です。要素は state owner ID をキーにモジュール変数 `commentBadgeEls`（`Map`）に登録されます。行コメント・メモはコレクション単位で共有保存されるため、コレクション所属プロジェクトの項目にはバッジを置かず、コレクション見出しにのみ表示します。`renderProjectList()` の最後と、行コメント・メモの変更時に必ず呼ばれる `refreshMemoBadge()` の中で `refreshCommentBadges()` が全バッジを再描画します。

**コレクションのグループ表示:** コレクションに所属するプロジェクトは `buildCollectionGroup()` が1つのグループ（`.collection-group`）にまとめて描画します。グループはソート順で最初に現れるメンバーの位置に表示し、中に全メンバーをソート順で並べます。見出し（`.collection-header`）には折りたたみトグル・残レビュー数バッジ・未完了コメントバッジ・コレクション名・件数・名前変更（✏️）・解散（✕）ボタンがあり、見出しクリックで折りたたみます（`collapsedCollectionIds`）。見出しのバッジ（`updateCollectionProgressBadge()`）は、メンバー間で重複を除いた（同じファイルパス＋ハッシュは1件と数える）ハンク数から残数を表示します。保存済み diff テキストがないメンバーは集計から除き、ハンクキーを計算中のメンバーがいる間はバッジを非表示にします。見出しの太い左ボーダー（紫）はメンバー部分（`.collection-members`、薄紫背景）にも続き、各メンバーにはツリー状のガイド線（`::before` / `::after`）を描くので、グループの範囲が前後の通常プロジェクトと区別できます。グループの前後には余白を空けます。

**複数選択モード:** 「プロジェクト一覧」見出しの「☑ 選択」ボタン（`#project-select-mode-btn`）で選択モードに入ると、各項目にチェックボックスが付き、項目クリックが選択の切り替えになります（コレクション見出しのチェックボックスはメンバーを一括選択）。一覧上部の操作バー `#project-select-bar` から、選択中のプロジェクトで「📁 新規コレクション」「➕ 既存に追加」「➖ コレクションから外す」「🗑 削除」を実行できます（[Collections](#collectionsプロジェクトコレクション) 参照）。「🗑 削除」（`#project-delete-selected-btn`）は `deleteProjects()` が確認ダイアログ（全メンバーが削除されて空になるコレクションがあれば、その名前と共有状態も削除される旨を表示）を出したうえで、各プロジェクトを単体削除（`deleteProject()`）と同じ `removeProjectData()` で削除し、最後に `refreshAfterProjectDeletion()` でまとめて再描画します。

---

### Collections（プロジェクトコレクション）

複数のプロジェクト（例: 同じ変更の `git log -p` 出力と `git diff` 出力）をまとめ、レビュー状態などを共有する機能です。

**データモデル:**

- `SK_COLLECTIONS` に `{ id, name, createdAt }[]` を保存します。ID は `coll_YYYYMMDD_xxxxxxxx`（`generateCollectionId()`、`COLLECTION_ID_RE`）で、`__proj_` を含まないためプロジェクトIDと衝突しません。
- 所属はプロジェクトの `collectionId` で表し、1プロジェクトが入れるのは最大1コレクションです。
- 所属中のプロジェクトのレビュー状態・行コメント・メモ・自動行コメントの適用済みログは、既存の各ストア（`SK_REVIEWS` など）の**コレクションID**のキーの下に読み書きします。保存先IDは `getStateOwnerId(projectId)`（アクティブなプロジェクトについては `currentStateOwnerId()`）が返します。そのため、ファイルパスとハンクハッシュが同じハンクは、メンバー間で自動的に同じ状態になります。
- キーワードハイライト・キーワード行抽出・自動行コメントの適用範囲は `全体 / コレクション / プロジェクト` の3段階です。コレクション範囲の設定は `SK_PROJECT_KEYWORDS` / `SK_PROJECT_EXTRACT_KEYWORDS` / `SK_PROJECT_AUTO_COMMENT_RULES` のコレクションIDのキーに保存します。`scopeOwnerId(scope)` が `'collection'` → 現在のプロジェクトのコレクションID、`'project'` → 現在のプロジェクトIDを返し、各機能のマージ済みビュー（`loadKeywordCategories()` など）は「全体 → コレクション → プロジェクト」の順に連結します（`OWNED_SETTING_SCOPES`）。「コレクション」の選択肢やモーダルの「コレクション設定」一括ボタンは、現在のプロジェクトがコレクションに入っていないときは非表示になります。

**操作（Collection actions）:**

| 操作 | 処理 |
|---|---|
| 作成（`createCollectionFromProjects()`） | 名前を入力（初期値は先頭のプロジェクトのファイル名から拡張子を除いたもの）し、選択したプロジェクトを順に参加させる。1件から作成可能 |
| 参加（`attachProjectToCollection()`） | 別のコレクションに所属していれば先に除外し、`mergeStateIntoOwner(projectId, collectionId)` でプロジェクト自身の状態をコレクションへ統合（同じハンクのレビュー状態はコレクション側を優先、行コメント・メモは ID で重複排除して追加、適用済みログは和集合）してからプロジェクト側を削除。プロジェクト範囲の設定はそのまま残す。離脱・状態マージ・プロジェクト一覧の保存のどれかに失敗したら、離脱を含めて `snapshotCollectionChange()` で控えておいた値に戻して `false` を返す |
| 除外（`detachProjectFromCollection()`） | `copyStateToOwner()` でコレクションの状態をプロジェクトIDの下へコピーし、`copyCollectionSettingsToProject()` でコレクション範囲の設定をプロジェクト範囲へコピー（新しい ID を採番し、自動行コメントの適用済みログもその ID に書き換える）。メンバーが0件になったコレクションは `deleteCollectionData()` で自動削除。コピーやプロジェクト一覧の保存に失敗した場合は、`snapshotCollectionChange()` で控えておいた値に戻して所属を変えずに `false` を返す（コレクションとその状態・設定は削除しない）。復元は関係するプロジェクト・コレクションの ID のエントリと所属・コレクション一覧だけを書き戻し、ほかの所有者のデータ（別タブでの保存など）は上書きしない。参加・除外の処理中は `withDeferredAlerts()` で保存失敗のアラートを復元後まで保留し、アラート表示中に別タブの書き込みが割り込まないようにする。復元の保存にも失敗した場合はその旨をアラートで知らせる。複数件を処理する `attachProjectsToCollection()` / `detachProjectsFromCollections()` は失敗した時点でアラートを出して中断し、新規コレクション作成・既存への追加・選択モードでの除外・解散はそこで処理を打ち切る |
| 名前変更・解散 | `renameCollection()` / `dissolveCollection()`（全メンバーを除外 → 自動削除） |
| プロジェクトの削除 | 状態をコピーせずに除外（共有状態は残りのメンバーのために残す）。最後の1件なら自動削除 |
| リセット | 所属中はコレクションで共有しているレビュー状態をリセット |

操作後は `refreshAfterCollectionChange()` がメモ・各設定モーダル・サイドバー・diff を再描画します。インポート時、`collectionId` を持たないインポートデータのプロジェクト（`schemaVersion: 7` 以前のエクスポートや古い設定ファイル）は、ローカルでの所属を引き継ぎます（所属が外れてコレクションの共有状態が消えるのを防ぐため）。インポートの最後に `reconcileCollections()` が「存在しないコレクションを指すプロジェクトには仮のコレクションを作る」「メンバーのプロジェクトID側に入った状態をコレクションへ統合する」「メンバーのいないコレクションを、その状態ごと削除する」ことで整合性を保ちます。

**自動追加ルール（issue #132、`js/collection-auto-rules.js`）:**

設定モーダルの「コレクション自動追加ルール」に正規表現（フラグなし）を登録しておくと、新規プロジェクト作成時に自動でコレクションへ追加します。

- `createNewProject()` がプロジェクトを保存した直後（状態を読み書きする前）に `applyCollectionAutoRulesToProject()` を呼びます。既存プロジェクトの更新（`updateExistingProject()`）では照合しません。
- 照合対象は拡張子を含むファイル名（`fileName`）です。`matchCollectionAutoRules()` がルールを上から順に照合し、コレクション名が得られた最初のルールを採用します。コレクション名はキャプチャグループ1（グループがなければマッチ全体）を `trim()` したもので、空になる場合はマッチしなかったものとして次のルールへ進みます（`collectionNameFromRegex()`）。
- 追加先は `findOrCreateCollectionByName()` が、名前が完全一致（大文字小文字を区別）するコレクションのうち `createdAt` が最も古いものを選び、なければ新規作成します。参加は手動と同じ `attachProjectToCollection()` です。新規作成時は確認ダイアログを出しません。
- 既にコレクションに所属しているプロジェクトは対象外です。「既存のプロジェクトに適用…」ボタン（`applyCollectionAutoRulesToExistingProjects()`）は、コレクション未所属の既存プロジェクトを `createdAt` の古い順に照合し、`confirm()` で件数と対応（最大10件）を確認してから追加します。
- 追加時は `new RegExp(pattern)` で検証し、不正な正規表現・空・登録済みと同じ正規表現はエラー表示して登録しません。「テスト」欄に入力したファイル名を、登録済みルールと入力中の正規表現の両方で照合した結果をプレビュー表示します（`renderCollectionAutoRuleTest()`）。

---

### Render: full diff view

```javascript
renderDiff()
```

`app.parsedDiff` を元に `#diff-container` を再構築します。

```
renderDiff()
  │
  ├─ app.parsedDiff が null → 空状態表示して終了
  │
  ├─ partitionExcludedFiles() で除外ファイルを分離。除外ファイルがあれば除外通知バーを先頭に挿入
  │   （以降の進捗・ファイル一覧・フィルタ判定はレビュー対象ファイルのみ）
  │
  ├─ for each file（app.parsedDiff の順。除外ファイルは app.showExcludedFiles のときのみ、
  │   .file-section-excluded・「除外中」ラベル付きで描画し、進捗には加算しない）:
  │     ├─ フィルタ（isReviewFilterActive(filter)、app.commentFilter、またはテキストフィルタ）が有効かつ、条件に合うハンクが1つも無い → ファイルごとスキップ
  │     │  （表示フィルタのチェックボックス「未レビュー/承認/要修正/保留」で選ばれたステータスのみ表示。
  │     │   「💬コメントあり」が ON なら、さらに行コメントのあるハンクに限定（AND）。
  │     │   テキストフィルタは buildTextFilterMatcher(app.textFilter) で行マッチャーを作り、
  │     │   hunkPassesTextFilter() でハンク内のいずれかの行内容（先頭の +/-/空白を除く。
  │     │   "\ No newline" 行は対象外）が一致するハンクに限定（AND）。クエリが空のときは無効。
  │     │   一致判定はハンクごとに1回だけ行いキャッシュする。一致箇所は
  │     │   applyTextFilterHighlight() で黄色にハイライトされる）
  │     ├─ file.commit があり、直前に描画したファイルの commit.hash と異なる
  │     │     → buildCommitSectionHeader(file.commit) を挿入（git log -p 入力のみ。commit が null の
  │     │        通常の git diff 入力では一切挿入されない）
  │     ├─ file-section > file-header を生成
  │     └─ for each hunk:
  │           ├─ hunkVisible(filePath, hunk, status) が false → スキップ
  │           └─ buildHunkCard(filePath, hunk, status, language, lineComments) → section に追加
  │
  ├─ setOverallProgress()   全体進捗バーを更新（承認/要修正/保留の内訳付き）
  ├─ renderLineCommentList() メモパネルが開いていれば行コメント一覧を更新
  └─ setFocusedHunk(0)      キーボードフォーカスをリセット
```

`buildCommitSectionHeader(commit)` はコミットの短縮ハッシュ・件名・author・date を表示する `.commit-section-header` 要素を1つ生成するだけの単純な関数です。同じコミットに属するファイルが連続する間は再描画されず（`renderDiff()` 側で直前ファイルの `commit.hash` と比較して判定）、同じファイルパスが複数のコミットにまたがって出現する場合は、コミットごとに別々の `file-section` として重複表示されます（ファイル単位でマージすることはしません）。

---

### Build a single hunk card

```javascript
buildHunkCard(filePath, hunk, status, language, lineComments?, keywordGroups?): HTMLElement
```

`lineComments` はこのハンクの `{ [lineIdx]: LineComment[] }`（無ければ `null`）。省略時は localStorage から読み込みます（`renderDiff()` は1回だけ読み込んだものを渡します）。

`status` は `'approved' | 'needs_changes' | 'on_hold' | null`（`null` = 未レビュー）。カードには `status-approved` 等のクラスが付きます。状態にかかわらず初期状態は展開で、折りたたみはヘッダーの ▼/▶ ボタンによる手動操作のみです（承認済みハンクの表示・非表示はツールバーのレビュー状態フィルタで切り替えます）。

1 つのハンクを表すカード要素を生成します。

**内部処理:**

1. `computeLineRecords(hunk)` — 行ごとに `{ type, content, oldLabel, newLabel }` を計算
2. `getHighlightedHunkLines()` — `highlightHunkLines()` で syntax highlight HTML を生成（`language` が null の場合はスキップ）。結果は hunk オブジェクトをキーとする `WeakMap`（`hunkHighlightCache`）に言語ごとキャッシュされ、同じ diff の再描画（表示モード・単語差分・フィルタ・キーワード変更など）では再計算しない。キーワードカテゴリ（`getActiveKeywordGroups()`）も `renderDiff()` が1回だけ読み込んで各カードに渡す
3. `REVIEW_STATUSES` から承認/要修正/保留の3ボタン（`.review-status-group`）を生成。クリックで `setHunkReviewStatus()` を呼び出し、既にアクティブなボタンをもう一度押すと未レビューに戻る
4. Unified / Split の分岐で異なる `<table>` 構造を構築（行コメントの「+」ボタンとコメント行もここで生成。[Line comments](#line-comments) 参照）
5. キーワードハイライト (`applyKeywordHighlight()`) を適用
   - テキストフィルタが有効（クエリが空でなく、正規表現として正しい）な場合は、続けて `applyTextFilterHighlight()` で一致箇所を `<mark class="text-filter-hit">`（背景色は固定の黄色）で囲む。一致範囲を返す関数は `buildTextFilterRangeFinder(app.textFilter)` がハンクごとに1回生成し、表示判定（`buildTextFilterMatcher()`）と同じ比較規則を使う（通常文字列の大小区別なしは行全体を `toLowerCase()` した文字列での部分一致（語末の `Σ`→`ς` なども表示判定と一致）で、コードポイント単位の位置対応表で元の位置に戻す。正規表現は `compileTextFilterRegex()` と同じフラグ＋`g`。長さ0の一致は除外し、サロゲートペアの途中で切れる範囲はペア全体に広げる）。行頭の `+`/`-`/空白マーカー（`.line-prefix`）と "\ No newline" 行は対象外。一致はセル全体のテキストに対して求め、syntax highlight・単語差分・キーワードハイライトの複数ノードにまたがる一致もノードごとに `<mark>` を分けて囲む。キーワードハイライトの後に適用するため、重なった部分はテキストフィルタの黄色が優先される
6. ハンクヘッダーに行コメント件数バッジ（`.hunk-comment-badge`）を配置し、行コメント操作用の委譲クリックリスナー（`handleLineCommentCardClick`）を登録

**Unified 表示の行構造:**

```html
<tr class="line-added | line-removed | line-context" data-anchor-idx="行インデックス">
  <td class="line-num old" data-line-idx="…">旧行番号<button class="line-comment-add-btn">+</button></td>
  <td class="line-num new" data-line-idx="…">新行番号</td>
  <td class="line-content" data-line-idx="…"><span class="line-prefix">+/-/ </span>...</td>
</tr>
<tr class="line-attached-row line-comment-row" data-line-idx="…" data-comment-id="…">  ← 行コメント（あれば）
  <td class="line-comment-cell" colspan="3">...</td>
</tr>
```

**Split（サイドバイサイド）表示の行構造:**

1 つの diff 行が `computeLineRecords` の結果から旧ファイル側と新ファイル側に分離されます。詳細は [サイドバイサイド表示の仕組み](#サイドバイサイド表示の仕組み) を参照。

**Word-level diff highlighting（単語単位の差分表示、`app.wordDiff`）:**

トップバーの「単語単位で差分表示」チェックボックス（`git --word-diff` 相当）で、Unified / Split どちらの表示モードでも独立にON/OFFできます（`setWordDiff()`、状態は `SK_WORD_DIFF` に永続化）。ON のとき、`buildUnifiedTbody()` / `buildSplitTbody()` はハンク内で「置き換え」とみなせる `-`/`+` 行のペアだけを対象に、行全体ではなく変化した単語だけをハイライトします。

1. **ペアリング:** 連続する `-` 行の並びと連続する `+` 行の並びを、位置で1対1に対応付けます（`computeWordDiffPairs()`。Unified 用に独立実装していますが、Split 表示の `buildSplitTbody()` 内の既存のペアリング（`pendingDel`/`pendingAdd`）とまったく同じアルゴリズムです）。片方が余った行（純粋な追加/削除や、置き換えの相手行が無い行）とコンテキスト行はペア対象外＝単語単位ハイライトは適用されません。
2. **トークン化:** `tokenizeForWordDiff(text)` が各行を「単語（Unicode プロパティエスケープ `\p{L}\p{N}_` の連続。日本語のような非ラテン文字の連続も1トークンにまとまる）／空白の連続／それ以外の記号1文字」単位のトークン列に分割します。
3. **トークン差分:** `diffWordTokens(oldTokens, newTokens)` が LCS ベースの O(n·m) 動的計画法でトークン列同士を比較し、`{type: 'equal'|'del'|'add', token}` の並びを返します（あまりに長い行同士の組み合わせ（トークン数の積が閾値超）は DP テーブルが巨大になるため、行全体を置き換え扱いにフォールバックします）。
4. **描画:** `buildWordDiffSegments(ops, side)` が `ops` を片側（`'del'` または `'add'`）分だけ抽出し、隣接する同種の区間をまとめた `{text, changed}` のセグメント列にします。`buildContentCell()` はこのセグメント列を受け取ると、`highlightHunkLines()` の syntax highlight 済み HTML は使わず、変化したセグメントだけを `.worddiff-del`（取り消し線）/ `.worddiff-add` の `<span>` で囲んだプレーンテキストとして描画します（2つの独立したインラインマークアップ（syntax highlighting と word-diff）を文字単位でマージする処理は行っていないため）。ペア対象外の行・コンテキスト行はこれまで通り `highlightHunkLines()` の結果を使います。キーワードハイライト（`applyKeywordHighlight()`）は `.worddiff-*` の `<span>` を含むDOMに対しても、TreeWalker でテキストノードを直接辿るため問題なく併用できます。

Unified 表示では、同じペアの `-` 行・`+` 行が別々の `<tr>` として順に処理されるため、`diffWordTokens()` の結果をペアのキー（両側の `idx` の小さい方）でハンク単位のローカルキャッシュ（`wordDiffOpsCache`）に保持し、2回計算しないようにしています。Split 表示では `emitPairedRow(delRec, addRec)` が両側を同時に扱うため、そのままその場で1回だけ計算します。

---

### Keyboard navigation

```javascript
// c → フォーカス中のハンクに行コメントを追加（openLineCommentComposerForFocusedHunk、Ctrl/Cmd/Alt 併用時は無視）
// j → 次のハンク、k → 前のハンク
// Space → レビュー状態を 未レビュー → 承認 → 要修正 → 保留 → 未レビュー… の順で循環
// 1 / 2 / 3 → 承認 / 要修正 / 保留 を直接設定（同じ状態をもう一度押すと未レビューに戻る）
getHunkCards(): HTMLElement[] // 現在レンダリング中のハンクカード一覧（app.hunkCards。DOM を再検索しない）
setFocusedHunk(index)        // フォーカスを index に移動してスクロール
cycleFocusedHunkStatus()     // Space の処理
setFocusedHunkStatus(value)  // 1/2/3 の処理
```

フォーカス中のハンクカードには `focused` クラスが付きます（`updateFocusedHunkVisual()` は旧・新のカードだけを更新し、全カードを走査しません）。ハンクカードには CSS で `content-visibility: auto` を指定しており、画面外のハンクのレイアウト・描画をブラウザが省略します（ハンク数が多い diff の描画負荷対策）。未描画のカードの高さは `buildHunkCard()` がヘッダー＋行数から見積もってカスタムプロパティ `--hunk-estimated-height` に設定し（折りたたみ中はヘッダー分のみ）、一度描画されたカードは実際の高さが記憶されます。見積もりとのずれでスクロール位置が外れないよう、j/k・stat サマリーのファイル名クリック・メモパネルからのジャンプは `scrollIntoViewSettled()`（周囲のカードが実寸で描画された後にもう一度位置合わせする `scrollIntoView()`）を使います。smooth スクロールでは `scrollend` 後に位置合わせし、スクロールが始まらなかった場合（すでに表示位置にある）や新しいスクロール要求が来た場合は保留中の位置合わせを破棄します。フォーム入力中・モーダル表示中はイベントを無視します。キーとステータスの対応は `REVIEW_STATUSES`（Storage keys セクション付近）で一元管理されています。

---

### Line comments

diff の1行に付けるレビューコメントです。

```
LineComment: { id, text, createdAt, updatedAt, done, lineType: '+'|'-'|' ', lineText, oldLabel, newLabel, autoRuleId }
保存先: SK_LINE_COMMENTS[projectId][filePath][hunk.hash][lineIdx] = LineComment[]
```

- **紐付け:** `(filePath, hunk.hash, lineIdx)` で行を特定します。`lineIdx` は `hunk.lines`（= `computeLineRecords()` の `idx`）内の位置です。ハンクハッシュはハンク本文から計算されるため（[ハンクの同一性判定](#ハンクの同一性判定-hunk-hash)）、レビュー状態と同様に、ハンクの内容が同じなら行番号がずれてもコメントが引き継がれます。`lineType` 以降はコメント時点の行のスナップショットで、元の行が見つからなくなったコメント（孤立コメント）の表示に使います。
- **描画:** `buildUnifiedTbody()` / `buildSplitTbody()` は各行の行番号セルに `buildLineCommentAddButton()` の「+」ボタン（行ホバーで表示）を置き、行の `<tr>` に `data-anchor-idx`（Split の左右ペア行では2つのidxを空白区切り）、各セルに `data-line-idx` を付けます。保存済みコメントは `appendLineCommentRows()` が該当行の直後に `.line-attached-row.line-comment-row`（`colspan` は Unified 3 / Split 4）として挿入します。
- **操作:** 追加・編集・削除はハンクカード単位の委譲リスナー `handleLineCommentCardClick` が処理し、`renderDiff()` を呼ばずに該当行の周辺だけ DOM を差し替えます（入力中の他フォームやスクロール位置を保つため）。入力欄は `openLineCommentComposer(card, idx)`、編集は `startEditingLineComment(card, row)` が生成し、どちらも `buildLineCommentForm()`（`Ctrl/Cmd+Enter` で保存、`Esc` でキャンセル。`Esc` は `stopPropagation()` でメモパネルを閉じるハンドラーへ伝播させない）を使います。変更後は `afterLineCommentsChanged(card)` が設定フォルダへの自動保存予約・件数バッジ・トップバーのメモバッジ（`refreshMemoBadge()`。未チェックのメモ＋未チェックの行コメント（`countOpenLineComments()`）の合計）・一覧の更新を行い、「コメントあり」フィルタ中にハンクのコメントが0件になった場合は `removeHunkCardInPlace(card)` でそのカードだけを取り除きます（取り除けない場合のみ `renderDiff()` で再描画。条件は[レビュー状態変更時のフロー](#レビュー状態変更時のフロー)と同じ）。
- **チェック状態（issue #120）:** `done` はメモのチェックボックスと同様のチェック状態です（欠損時は `false`。既存データ・古いエクスポートもそのまま読み込めます）。コメント行のヘッダーとメモパネルの一覧項目に `buildLineCommentDoneCheckbox()` のチェックボックスを置き、`setLineCommentDone()` で保存します。diff 側はカード単位の委譲 `change` リスナー `handleLineCommentCardChange`、一覧側は項目ごとのリスナーが処理し、`applyLineCommentDoneToRow()` でもう一方（diff のコメント行）にも反映したうえで `afterLineCommentsChanged()` を呼びます。チェック済みのコメントは本文に取り消し線が付き（`.done`）、一覧の見出しには「チェック済み/全件」を表示します。マウスでクリックした場合はフォーカスを外し、`j`/`k`/`c` 等のショートカットがそのまま効くようにします。
- **表示切り替え（issue #124）:** diff 内のコメント行の表示を切り替えます（既定はすべて表示）。トップバーの「💬コメントあり」の隣にある「非表示」トグルボタン（`#hide-all-line-comments-btn`、`aria-pressed`）は `app.hideAllLineComments`（保存しない一時的な状態）を、設定モーダルの「対応済みのコメントを非表示にする（差分内・メモパネル）」チェックボックス（`#hide-done-line-comments-checkbox`）とメモパネルヘッダーの「✓ 対応済みを隠す」トグルボタン（`#memo-hide-done-btn`、`aria-pressed`。issue #138）は同じ `app.hideDoneLineComments`（`SK_HIDE_DONE_LINE_COMMENTS` に保存）を切り替え、互いに同期します。`applyLineCommentVisibility()` が `#diff-container` に `.hide-done-line-comments` / `.hide-all-line-comments` クラスを、`#memo-panel` に `.hide-done-comments` クラスを付け外しし、CSS でコメント行・一覧の `.memo-item.done` / `.line-comment-item.done` を `display: none` にするだけなので再描画は不要で、ハンクの件数バッジ・「コメントあり」フィルタ・トップバー／サイドバーの未完了件数バッジには影響しません。メモパネルでは非表示中も行コメント見出しの `（done/total）` と「対応済み（N）」区切り（`.memo-done-divider`、非表示中は「・非表示中」を付記）を残し、隠れている件数が分かるようにします。行コメントがすべて対応済みのときは「すべて対応済みです（N 件を非表示中）」（`.memo-hidden-hint`）を表示し、対応済みのみの孤立コメント区切り（`.memo-list-divider.done`）は項目とともに隠します。編集中のメモ（`.memo-item.editing`）は非表示になりません。この設定は従来どおり localStorage のみに保存し、エクスポート／設定フォルダ保存の対象には含めません。`app.hideAllLineComments` は diff 内のみが対象で、メモパネルの一覧には影響しません。編集フォームを開いているコメント行（`:has(.line-comment-form)`）と新規コメントの入力欄は非表示になりません。非表示のコメントへ一覧からジャンプした場合、`jumpToLineComment()` はコメント行の代わりにコメント対象の行へスクロールします。
- **再描画時の下書き保持:** `renderDiff()` はカードを作り直すため、冒頭で `captureLineCommentDrafts()` が開いている入力欄・編集フォームの未保存テキスト（とフォーカス・選択範囲）を退避し、末尾で `restoreLineCommentDrafts()` が新しいカードに復元します（フィルタで非表示になったハンクの下書きは復元されません）。
- **同一内容のハンク:** 紐付けはレビュー状態と同じく `(filePath, hunk.hash)` 単位のため、同じファイル内（`git log -p` で同じファイルが複数コミットに現れる場合を含む）に内容がまったく同じハンクが複数あると、それらはコメントを共有します。
- **`c` キー:** カードのクリック時に最後にクリックした行を `card.dataset.activeLineIdx` に記録し、`c` ではその行（無ければハンク内最初の `+`/`-` 行）の入力欄を開きます。
- **一覧:** `renderLineCommentList()` がメモパネルの `#line-comment-section` に、`app.parsedDiff` の順でコメントを並べます。クリックで `jumpToLineComment()` が該当ハンクを展開・フォーカスし、コメント行をスクロール表示して一瞬ハイライト（`.flash`）します。現在の diff に `(filePath, hash)` が存在しない、または `lineIdx` が範囲外のコメントは「現在の diff に見つからないコメント」として末尾にまとめ、削除のみ可能です。
- **ライフサイクル:** プロジェクト削除（`deleteProject()`）で削除されます。プロジェクトの「リセット」（レビュー状態のクリア）では削除しません。エクスポート/インポートの対象です。
- **自動コメント:** `autoRuleId` は [Auto line comments](#auto-line-comments) のルールが追加したコメントにだけ入るルールID（手動コメントは `''`）で、コメント行のラベルに「🤖 自動」タグを表示します（`buildLineCommentRow()`）。それ以外は通常のコメントと同じく編集・チェック・削除できます。

---

### Auto line comments

キーワードに一致した差分行に、決まったコメントを行コメントとして自動追加する機能です。

```
Rule: { id, keyword, comment, fileFilter, caseSensitive, addedOnly, enabled }
保存先: SK_AUTO_COMMENT_RULES = Rule[]（全体）/ SK_PROJECT_AUTO_COMMENT_RULES[projectId] = Rule[]
適用済みログ: SK_AUTO_COMMENT_APPLIED[projectId][filePath][hunk.hash][lineIdx] = ruleId[]
```

- **一致判定:** キーワード行抽出（`extractKeywordMatches()`）と同じです。対象は追加/削除行のみ（コンテキスト行は対象外）、`keyword` は `parseKeywords()` でカンマ区切り（OR）、`caseSensitive` / `addedOnly` / `fileFilter`（ファイルパスの部分一致、大文字小文字を区別しない）も同じ意味です。`enabled: false`、キーワードが空、コメント本文が空のルールは無視します。
- **スコープ:** キーワード行抽出と同じ全体/プロジェクトの2ストア構成で、`loadAutoCommentRules()` がマージ済みビュー（各要素に `scope`）を返し、`moveAutoCommentRuleScope()` がストア間を移動します（ID は維持されるため適用済みログもそのまま有効）。
- **実行タイミング:** `createNewProject()` / `updateExistingProject()`（diff ファイルの新規読み込み・同名プロジェクトの更新・再読み込みボタンのすべてがここを通る）が `renderDiff()` の前に `applyAutoLineComments()` を呼びます。プロジェクト切り替え（保存済み diff の復元）では実行しません。手動実行はモーダルの「▶ 今すぐ適用」（`runAutoLineCommentsManually()`。追加件数をモーダル内に表示し、追加があれば `renderDiff()`）です。
- **重複防止:** 一致した (ルール, filePath, hunk.hash, lineIdx) ごとに次のいずれかに当てはまれば追加しません。(1) 適用済みログにそのルールIDがある、(2) その行に同じルールのコメント（`autoRuleId` 一致）がある、(3) その行に同じ本文のコメントがある。一致した行は（スキップした場合も含め）適用済みログに記録するため、ユーザーが削除した自動コメントが再追加されることはありません。ログのキーにハンクハッシュを含むため、内容が変わったハンクは新しいハンクとして再度評価されます。ルールのコメント本文を後から変更しても、適用済みの行には再追加されません。コメントの保存に失敗した場合は適用済みログも保存しないため、次回の実行で再度追加されます。
- **ライフサイクル:** ルール削除時、追加済みのコメントは残ります。プロジェクト削除時は `deleteAutoCommentDataForProject()` がプロジェクト固有のルールと適用済みログを削除します。ルールと適用済みログはエクスポート/インポートの対象です。
- **除外ファイル:** [Excluded files](#excluded-files) で除外されたファイルには適用しません（`getReviewFiles()` を走査）。

### Excluded files

パターンに一致したファイルをレビュー対象から外す機能です。

```
Rule: { id, pattern, enabled }
保存先: SK_EXCLUDE_FILE_RULES = Rule[]（全体）/ SK_PROJECT_EXCLUDE_FILE_RULES[projectId | collectionId] = Rule[]
```

- **パターン:** `.gitignore` 形式のサブセットを `compileExcludeGlob()` が正規表現（大文字小文字を区別しない）に変換します。`*`（`/` 以外の任意文字列）、`?`、`[abc]` / `[!abc]`、`**`（`**/`・末尾の `/**`）、`\x`（文字 x そのもの。例: `pages/\[id\].tsx`）に対応。`/` を含まない（末尾以外）パターンは任意の階層のファイル名に一致し、含むパターンはパス先頭から一致（先頭の `/` は無視）。末尾の `/` はそのディレクトリ以下すべて。先頭の `!` は否定（それより前のルールで除外されたファイルを対象に戻す）。
- **評価順:** `loadEffectiveExcludeFileRules(projectId)` が「全体 → プロジェクトのコレクション → プロジェクト自身」の順に有効なルールを並べ、`buildExcludeFileMatcher()` は最後に一致したルールで判定します（除外ルールが1件も無ければ null を返し、フィルタ処理自体をスキップ）。アクティブプロジェクトに依存しないため、サイドバーの他プロジェクトのバッジにも使えます。
- **適用箇所:** `renderDiff()`（描画・進捗・ファイル一覧）、`refreshProgress()`、サイドバーのバッジ（`getKnownProjectHunkFiles()` が読み出し時に除外。キャッシュは全ファイルのまま保持するため、ルール変更時にキャッシュ無効化は不要）、キーワード件数・キーワード行抽出（`countKeywordMatches()` / `extractKeywordMatches()`）、自動行コメント（`applyAutoLineComments()`）。これらは `app.parsedDiff` の代わりに `getReviewFiles()` / `filterExcludedFiles()` を使います。`app.parsedDiff` 自体は全ファイルを保持し、行コメント一覧（除外ファイルのコメントも一覧に残る）や `findParsedHunk()` はそのまま全ファイルを対象にします。除外ファイルのコメントへ一覧からジャンプしようとした場合は、`jumpToLineComment()` が「除外ファイルを表示」で表示できる旨を案内します。
- **一時表示:** diff 上部の通知バー（`.excluded-files-notice`）の「除外ファイルを表示」で `app.showExcludedFiles` を切り替えます（保存しない）。
- **UI:** モーダルのパターン入力は 250ms のデバウンス後に `refreshAfterExcludeRulesChange()`（`applyAutoLineComments()`・`renderDiff()`・サイドバー再描画・プレビュー更新）を呼びます。除外が解除されたファイルには、このとき自動行コメントが適用されます（インポート（`mergeImportedData()`）やコレクションの所属変更（`refreshAfterCollectionChange()`）で除外が解除された場合も同様）。新規ルールはプロジェクト選択中ならプロジェクト範囲、未選択なら全体に追加します。各行は描画時の `rule.scope` を更新・移動・削除関数に渡します（インポートのマージで同じ ID が複数のストアに入り得るため、ID からの範囲検索はしない）。範囲の移動は `moveExcludeFileRuleScope()` で、移動先では新しい ID を振ります。移動先の保存に成功してから移動元を削除するため、保存に失敗してもルールは失われません。`[!…]` は `/` にも一致しません。
- **ライフサイクル:** レビュー状態・コメントは削除しないため、ルールを外すと元に戻ります。プロジェクト／コレクション削除時は `deleteExcludeFileRulesForOwner()` が固有のルールを削除し、コレクションから外したプロジェクトには `copyCollectionSettingsToProject()` がコレクション範囲のルールを新しい ID で、プロジェクト自身のルールより前にコピーします（評価順を維持するため）。ルールはエクスポート/インポートの対象です。

---

### Review memos

`#memo-panel`（`.layout` 内、`.main` の右隣に配置）で管理されるプロジェクト単位のチェックリストメモです。

```
MemoItem: { id: string, text: string, done: boolean, createdAt: number, updatedAt: number }
```

`loadAllMemos()` / `saveAllMemos()` で `SK_MEMOS` キーに保存されます。メモは diff の特定ファイルやハンクには紐付いておらず、プロジェクト全体に対するフリーメモです（行単位のコメントは [Line comments](#line-comments) を参照）。メモ一覧と行コメント一覧は `.memo-panel-scroll` 内で一緒にスクロールし、`renderMemoList()` は冒頭で `renderLineCommentList()` も呼び出します。

メモ入力欄は複数行入力に対応した `<textarea>`（`maxlength="5000"`）で、長文やコードの貼り付けにも対応します。`Ctrl+Enter`（macOS では `Cmd+Enter`）でも「追加」ボタンと同じくメモを追加できます（`#memo-input` の `keydown` リスナーが `#memo-add-form` を `requestSubmit()`）。パネル左端の `#memo-panel-resizer` ハンドルをドラッグすると Pointer Events（`initMemoPanelResizer()`）でパネル幅を変更できます（幅は `localStorage` には保存されず、セッション内のみ有効）。

**一括登録（issue #104）:** 追加フォーム右上の「一括登録」ボタン（`#memo-bulk-toggle-btn`、`setMemoBulkMode()`）をトグルすると、`#memo-input` の下に区切り文字入力欄（`#memo-bulk-delimiter`）が現れ、「追加」ボタンの表示も「一括登録」に変わります。この状態でフォームを送信すると、`#memo-input` に入力したテキストを `splitBulkMemoText(text, delimiter)` が区切り文字と完全一致する行で分割し、それぞれを独立したメモとして `addMemos(texts)`（1回の `localStorage` 書き込み・再描画にまとめてメモを追加するバッチ版 `addMemo()`）に渡します。区切り文字に一致した行は分割後も直前のセグメントの末尾行として残ります（例: `"foo\n---\nbar"` を `"---"` で分割すると `["foo\n---", "bar"]` の2件になる）。区切り文字は `SK_MEMO_BULK_DELIMITER` に保存され、次回一括登録モードを開いたときの初期値として復元されます（`loadMemoBulkDelimiter()`）。一括登録モードは通常の追加モードに戻すか、パネルを閉じる（`closeMemoPanel()`）と解除されます。

**メモの編集:** 各メモ項目の ✏ ボタン（`.memo-item-edit`）をクリックすると、そのメモだけがインライン編集フォーム（`.memo-edit-form`、`buildMemoEditForm()`）に切り替わります。編集中のメモ ID はモジュール変数 `editingMemoId` に保持され、`renderMemoList()` はこの ID を持つメモだけ通常表示の代わりに編集フォームを描画します（他のメモは通常どおり一覧表示のまま）。フォーム内の `<textarea>` は開くと自動的にフォーカスされ、カーソルは末尾に置かれます。追加フォームと同様に `Ctrl+Enter`（`Cmd+Enter`）で保存、`Escape` でそのメモの編集だけをキャンセルします（`stopPropagation()` により、パネル全体を閉じる `document` レベルの `Escape` ハンドラーへは伝播しません）。保存は `editMemo(memoId, text)` が行い、`text` をトリムして空でなければ `text` と `updatedAt` を更新し `saveAllMemos()` で永続化します（空文字列の場合は保存せず編集状態のまま）。`editingMemoId` はパネルを閉じたとき（`closeMemoPanel()`）とプロジェクト切替時・表示モード切替時（`refreshMemoUI()`）にリセットされ、別のメモや別プロジェクトの一覧を開いたときに編集フォームが残らないようにしています。

**表示モード（issue #57）:** ビューポート幅が `WIDE_LAYOUT_MEDIA_QUERY`（`(min-width: 1200px)`、CSS 側は同値の `@media (min-width: 1200px)`）以上のときはスライドオーバーレイではなく、`.layout` の3番目のflexカラムとして右側に常時ドッキング表示されます。この場合 `#memo-toggle-btn` と `#memo-panel-close` は CSS で常に非表示になります（`.open` クラスの有無に関わらず、パネル自体は常時ドッキング表示のため開閉トリガー・閉じるボタンが不要）。`isMemoPanelOpen()` は `WIDE_LAYOUT_MEDIA_QUERY.matches` を優先して true を返します。`#memo-toggle-btn` が非表示のため `openMemoPanel()` は呼ばれず、`aria-hidden` の同期は `refreshMemoUI()` が `isMemoPanelOpen()` の結果に基づいて行います（`init()` 完了時・プロジェクト切替時・ブレークポイントをまたいだ `WIDE_LAYOUT_MEDIA_QUERY` の `change` イベント時に呼ばれる）。ドッキング表示中は Escape キーでのクローズを無効化し（常時表示のため閉じる概念がない）、j/k/Space のハンク操作ショートカットは「フォーカスが `#memo-panel` 内にあるか」で判定するよう変更されています（`isMemoPanelOpen()` ではなく `document.getElementById('memo-panel').contains(e.target)`）。これは、ドッキング時は常時 `isMemoPanelOpen() === true` になるため、パネル外にフォーカスがあってもハンク操作を無効化してしまわないようにするためです。

---

### Export / Import

`exportAppData()` は `buildExportData()` で組み立てた以下の JSON 構造をファイルとしてダウンロードします。

```json
{
  "schemaVersion": 10,
  "exportedAt": "2026-08-12T00:00:00.000Z",
  "projects": [...],
  "collections": [
    { "id": "coll_20261008_ab12cd34", "name": "feature-x", "createdAt": 1791417600000 }
  ],
  "collectionAutoRules": [
    { "id": "car_...", "pattern": "^(feat-[^-]+)-" }
  ],
  "reviews": {
    "projectId": { "filePath": { "hunkHash": "needs_changes" } }
  },
  "memos": { ... },
  "lineComments": {
    "projectId": { "filePath": { "hunkHash": { "3": [ { "id": "lc_...", "text": "..." } ] } } }
  },
  "keywordCategories": [
    { "id": "kwcat_...", "keywords": "TODO,FIXME", "color": "#fff000" }
  ],
  "projectKeywordCategories": {
    "projectId": [
      { "id": "kwcat_...", "keywords": "HACK", "color": "#a0c4ff" }
    ]
  },
  "extractKeywords": [
    { "id": "exkw_...", "keyword": "TODO" }
  ],
  "projectExtractKeywords": {
    "projectId": [
      { "id": "exkw_...", "keyword": "HACK" }
    ]
  },
  "autoCommentRules": [
    { "id": "acr_...", "keyword": "TODO", "comment": "対応予定を確認" }
  ],
  "projectAutoCommentRules": {
    "projectId": [ { "id": "acr_...", "keyword": "HACK", "comment": "..." } ]
  },
  "autoCommentApplied": {
    "projectId": { "filePath": { "hunkHash": { "3": ["acr_..."] } } }
  },
  "excludeFileRules": [
    { "id": "exf_...", "pattern": "*.lock", "enabled": true }
  ],
  "projectExcludeFileRules": {
    "projectId": [ { "id": "exf_...", "pattern": "dist/", "enabled": true } ]
  }
}
```

> **注意:** `gitLocalReview_files`（各プロジェクトの diff 本文）はエクスポートに含まれません。インポート後は元の diff ファイルを再度読み込む必要があります。

`importAppData(file)` はインポート時に同じ ID のプロジェクトを上書きし、それ以外の既存プロジェクトはそのまま保持します。`reviews` の値は `sanitizeReviewsData()` / `normalizeReviewStatus()` を経由するため、`schemaVersion: 1` 時代の古いエクスポート（値が真偽値 `true`）もインポート時に自動的に `'approved'` へ変換されます。`schemaVersion` 自体はインポート処理で参照されておらず、あくまで記録用の情報です。

`keywordCategories`（issue #58 で追加）は全体設定のキーワードハイライトのカテゴリ／色設定（`SK_KEYWORDS`、`loadGlobalKeywordCategories()`/`saveGlobalKeywordCategories()` 参照）です。`projectKeywordCategories`（issue #68 で追加、`schemaVersion: 4`）はプロジェクト毎のキーワードカテゴリ（`SK_PROJECT_KEYWORDS`）を `{ [projectId]: category[] }` の形でそのまま保持します。`mergeImportedKeywordCategories(rawGlobal, rawByProjectId)` は `keywordCategories` を同じ `id` のカテゴリで上書きし、`projectKeywordCategories` は各プロジェクトIDごとに同じ `id` のカテゴリを上書きします（いずれもそれ以外の既存カテゴリはそのまま保持、プロジェクトと同じマージ方針）。`schemaVersion: 2` 以前のエクスポートには `keywordCategories` が、`schemaVersion: 3` 以前には `projectKeywordCategories` が存在しませんが、`sanitizeKeywordCategories()` が非配列（`undefined` を含む）を空配列として扱うため、インポート時は何もマージされずスキップされるだけで安全です。

`extractKeywords` / `projectExtractKeywords`（issue #79 で追加、`schemaVersion: 5`）は、上記のキーワードハイライトとは別機能であるキーワード行抽出のキーワード（`SK_EXTRACT_KEYWORDS` / `SK_PROJECT_EXTRACT_KEYWORDS`）です。形状・マージ方針（`mergeImportedExtractKeywords(rawGlobal, rawByProjectId)`）とも `keywordCategories` / `projectKeywordCategories` と同じパターンで、`schemaVersion: 4` 以前のエクスポートにはこれらのキーが存在しませんが同様に安全にスキップされます。

`lineComments`（`schemaVersion: 6`）は行コメント（`SK_LINE_COMMENTS`）です。`mergeImportedData()` は `memos` と同様にプロジェクトID単位で上書きします（インポートデータに含まれるプロジェクトのコメントは丸ごと置き換え、それ以外のプロジェクトのコメントは保持）。`schemaVersion: 5` 以前のエクスポートにはこのキーがありませんが、`sanitizeLineCommentsData()` が空マップとして扱うため安全にスキップされます。手動インポート（`importAppData()`）の後は、表示中の diff があれば `renderDiff()` で再描画します。

`autoCommentRules` / `projectAutoCommentRules` / `autoCommentApplied`（`schemaVersion: 7`）は自動行コメントのルールと適用済みログです。ルールは `mergeImportedAutoCommentRules()` が `extractKeywords` と同じ方針（同じ `id` を上書き）でマージし、適用済みログは `lineComments` と同様にプロジェクトID単位で置き換えます（`lineComments` が置き換えられたのに適用済みログを含まないプロジェクトは、ローカルのログを削除してコメントとの整合を保ちます）。

`collections`（`schemaVersion: 8`）はプロジェクトコレクションの一覧で、各プロジェクトには所属先の `collectionId` が付きます（`sanitizeImportedProjects()` が引き継ぎ）。コレクションの共有状態とコレクション範囲の設定は、`reviews` や `projectKeywordCategories` などの既存のマップにコレクションIDのキーで含まれるため、追加のキーはありません。有効なプロジェクトが1件以上あるインポートでは、`collections` を同じ `id` で上書きマージし、`collectionId` を持たないプロジェクトはローカルでの所属を引き継ぎ、最後に `reconcileCollections()` で整合性を保ちます（[Collections](#collectionsプロジェクトコレクション) 参照）。

`collectionAutoRules`（`schemaVersion: 9`、issue #132）はコレクション自動追加ルールです。`mergeImportedCollectionAutoRules()` が同じ `id` を上書きしてマージし（プロジェクトの有無にかかわらず実行）、設定モーダルの一覧を再描画します。

`excludeFileRules` / `projectExcludeFileRules`（`schemaVersion: 10`）は除外ファイルのルールです。`mergeImportedExcludeFileRules()` が `autoCommentRules` と同じ方針（同じ `id` を上書き）でマージし（プロジェクトの有無にかかわらず実行）、モーダルの一覧を再描画します。

`mergeImportedData()` 自体はプロジェクト件数に依存せず `keywordCategories`/`projectKeywordCategories` を先にマージしますが、これが実際に効くのは `loadSettingsFromFolderOnStartup()` や `checkSettingsFileExternalChange()`（設定フォルダからの自動読み込み・外部変更検知）のように `mergeImportedData()` を直接呼ぶ経路のみです。手動インポートの `importAppData(file)` は、インポート対象のプロジェクトが0件の場合はキーワードカテゴリの有無に関わらず「インポート可能なプロジェクトが見つかりませんでした」で早期returnし `mergeImportedData()` 自体を呼ばないため、プロジェクトを1件も含まないJSONファイルをUIから手動インポートしてキーワードカテゴリだけ復元する、という使い方はできません。

---

### File System Access API — file handles

Chrome / Edge など `window.showOpenFilePicker` をサポートするブラウザ専用の機能です。

```javascript
const supportsFileSystemAccess = typeof window.showOpenFilePicker === 'function';
```

`FileSystemFileHandle` は JSON シリアライズ不可のため、`IndexedDB`（`gitLocalReview_handles` DB, `fileHandles` ストア）に保存します。

| 関数 | 説明 |
|---|---|
| `saveFileHandle(projectId, handle)` | IndexedDB に保存 |
| `loadFileHandle(projectId)` | IndexedDB から取得 |
| `deleteFileHandleRecord(projectId)` | IndexedDB から削除 |
| `refreshHandleIndex()` | `projectIdsWithHandles` Set を IndexedDB から再構築 |
| `verifyHandlePermission(handle, mode)` | パーミッション確認・要求 |

**プロジェクトファイルの外部更新チェック（issue #83）:** ディスク上のファイルが（例えば `git diff` を再実行して同名ファイルに再度書き出すなど）アプリ外から更新されたことを、プロジェクト一覧の「🔃 再読み込み」を毎回手動で試さなくても気付けるようにする仕組みです。

| 関数 | 説明 |
|---|---|
| `recordProjectFileBaseline(projectId, fileHandle)` | `fileHandle.getFile().lastModified` を読み取り、プロジェクトレコードの `fileLastModified` フィールドに保存（比較の基準値）。`createNewProject()` / `updateExistingProject()` が `fileHandle` 付きで呼ばれた際に `saveFileHandle().then(...)` のチェーンから毎回呼ばれる（新規作成・同名上書き・手動再読み込みのいずれの経路でも通る） |
| `checkProjectFileUpdates()` | `projectIdsWithHandles` の各プロジェクトについて、権限が既に `granted`（`queryPermission()`。バックグラウンドタイマーからの呼び出しのためユーザー操作なしで `requestPermission()` は行わない）なら `handle.getFile().lastModified` を現在の `proj.fileLastModified` と比較し、不一致なら `projectsWithExternalFileUpdate` に追加して `renderProjectList()` を呼ぶ |
| `startProjectFileUpdateWatcher()` | `checkProjectFileUpdates()` を `PROJECT_FILE_CHECK_INTERVAL_MS`（1分）ごとに実行するタイマーを開始。`init()` から File System Access 対応ブラウザでのみ呼ばれる |

`fileLastModified` はプロジェクトレコード（`SK_PROJECTS`）自体のフィールドとして永続化されるため、ページの再読み込みをまたいでも基準値が失われず誤検知しません。`sanitizeImportedProjects()` はこの値もそのまま通しますが、対応する `FileSystemFileHandle` が同じ端末の IndexedDB に存在しない限り（＝手動でのJSONインポートでは通常存在しない）意味を持たない、無害なデータです。

---

### File System Access API — directory handles & settings folder

フォルダハンドル（既定の開くフォルダ・設定保存先フォルダ）は同じ `gitLocalReview_handles` DB の `folderHandles` ストアに保存されます。

| キー定数 | 用途 |
|---|---|
| `FOLDER_KEY_OPEN` (`'defaultOpenFolder'`) | 「📂 Diff ファイルを開く」の既定フォルダ |
| `FOLDER_KEY_SETTINGS` (`'settingsFolder'`) | 設定の自動保存先フォルダ |

**設定フォルダの自動保存フロー:**

```
diff 読み込み / レビュー変更 / プロジェクト削除
          │
          └─ scheduleSettingsAutoSave()   (デバウンス)
                │
                └─ autoSaveSettingsToFolder()
                      │
                      ├─ 書き込み権限チェック（未許可） → showAutoSaveWarning() で警告表示、終了
                      ├─ 外部変更チェック（settingsFileKnownModified に保持している前回の mtime と比較）
                      │     └─ 変更あり → 上書きをスキップして通知（showSettingsExternalUpdateNotice()）
                      └─ buildExportData() → git-local-review-settings.json に書き込み
                            ├─ 成功 → hideAutoSaveWarning()
                            └─ 例外 → showAutoSaveWarning()
```

外部変更の検知は `startSettingsExternalChangeWatcher()` が 1 分ごとに行います。

**自動保存状態の警告（issue #60）:** `#autosave-warning-banner`（トップバー直下・画面上部に常時表示可能なバナー）は、保存先フォルダが設定されているにもかかわらず自動保存が実行できていない場合（書き込み権限が許可されていない、または書き込み時に例外が発生した場合）に表示されます。`showAutoSaveWarning(message)` / `hideAutoSaveWarning()` が表示・非表示とメッセージ文言を切り替え、バナーが占める高さ（`AUTOSAVE_WARNING_HEIGHT_PX`）は CSS カスタムプロパティ `--autosave-warning-height` 経由で `.layout` の高さ計算に反映されます。以下の経路で状態が更新されます。

- `autoSaveSettingsToFolder()`: 書き込み権限が無い、または書き込みが例外で失敗した場合に表示。成功時は非表示
- `saveSettingsToFolder()`（サイドバー（メイン画面）の「設定保存」ボタンによる手動保存。#61 でサイドバーから設定モーダルへ一時移動していたが、その後サイドバーへ戻された）: 自動保存と同じ書き込み経路を使うため、失敗時は同様に表示（`alert()` に加えて表示）。成功時は非表示

**手動保存時の外部変更チェック（issue #70）:** `saveSettingsToFolder()` は書き込み直前に `statSettingsFile()` で現在の設定ファイルの `lastModified`（ファイルが無ければ `null`）を取得し、`settingsFileKnownModified`（前回このタブが保存/読込した時点の値。未読込なら `null`）と比較します。一致しなければ `confirm()` で上書きの可否をユーザーに確認します。この不一致は「他の環境で更新された」だけでなく、`currentModified === null` なら「他の環境で削除された」、`settingsFileKnownModified === null` なら「他の環境で新規作成された」ケースもあり得るため、ダイアログの文言は3パターンを判定して出し分けます。

- キャンセルした場合: 保存を中止し、`showSettingsExternalUpdateNotice()` を呼んでサイドバーの外部変更通知（「読み込む」導線）を表示する
- 続行した場合: 通常通り上書き保存する

`autoSaveSettingsToFolder()` も同じ比較を行いますが、そちらはユーザー操作を伴わない自動実行のため常に無言でスキップします。手動保存は明示的なユーザー操作であるため、`confirm()` でユーザーの最終判断に委ねる点が異なります。
- `refreshSettingsFolderUI()`: フォルダ選択・解除時、および `init()` 起動時に、実際の保存試行を待たずプロアクティブに書き込み権限を確認し、表示状態を同期

このバナーは「保存先フォルダが未設定」の場合や、外部変更検知による意図的なスキップ（`showSettingsExternalUpdateNotice()` が既に専用の通知とアクションを提供している）では表示されません。前者は警告対象外、後者は失敗ではなく想定内の一時停止のためです。

**任意タイミングでの読み込み（issue #83）:** `reloadSettingsFromFolderManually()` を呼ぶボタンは2つあります。`#settings-reload-btn`（`#settings-external-update-notice` 内、外部変更検知時のみ表示）に加えて、「設定保存」ボタンの隣に常時表示の `#settings-load-btn`（「📥 設定読込」）があり、外部変更の有無にかかわらず任意のタイミングで保存先フォルダから読み込み直せます。保存先フォルダが未設定の状態で `#settings-load-btn` を押した場合は `reloadSettingsFromFolderManually()` が `saveSettingsToFolder()` 同様のアラートで案内します（`#settings-reload-btn` 側は通知自体がフォルダ設定済みのときしか表示されないため、通常この分岐には到達しません）。

**読み込み時の書き込み権限確保（issue #88）:** `reloadSettingsFromFolderManually()` は読み込み自体には `read` 権限で足りるが、`readwrite` を要求する。ブラウザの再起動などで書き込み権限が失効・未許可のまま残っていると、読み込みは成功しても自動保存だけが気付かれにくい形で失敗し続けるため、読み込みボタンという既存のユーザー操作（ジェスチャー）に便乗して書き込み権限もまとめて確保する。権限確保の直後に `refreshSettingsFolderUI()` を呼び、次のデバウンス済み自動保存を待たずに自動保存警告バナー（issue #60）の表示状態を最新の権限に同期する。

---

### File loading

```javascript
async loadDiffFiles(files: File[], encodingPref?: string, fileHandles?: FileSystemFileHandle[]): Promise<void>
async loadFile(file: File, fileHandle?: FileSystemFileHandle, encodingPref?: string): Promise<void>
```

各イベントリスナー（ファイル選択・ドロップ・再読み込みボタン）が個別に `loadDiffFiles()` を呼び出し、`loadDiffFiles()` がループで各ファイルに対して `loadFile()` を呼び出す構成です。設定ファイルからの復元など一部の経路は直接 `loadFile()` を呼び出します。

**同名ファイルの衝突検出:**

```javascript
projectsByFileName(fileName): Project[]
```

同じ `fileName` を持つ既存プロジェクトがある場合、`showConflictModal()` でユーザーに上書きか新規作成かを選択させます。

---

### Initialise

```javascript
(async function init() { ... })();
```

ページロード時に一度だけ実行されます。

```
init()
  │
  ├─ initTopbarTooltips()                      トップバーのカスタムツールチップを登録
  ├─ loadViewMode() → updateViewModeButtons()
  ├─ reviewFilter（表示フィルター）の復元
  ├─ commentFilter（「コメントあり」フィルター）の復元
  ├─ initTextFilter()                          テキストフィルタのイベント登録（状態は保存しない）
  ├─ hideDoneLineComments（行コメントの「チェック済み非表示」）の復元 → applyLineCommentVisibility()
  ├─ initDiffFontSettings()                    差分のフォント（SK_DIFF_FONT）の復元・反映・イベント登録
  ├─ 「コレクションの初期状態」セレクトの復元・変更イベント登録
  ├─ refreshHandleIndex()
  ├─ [File System Access 対応ブラウザのみ]
  │     ├─ refreshOpenFolderUI()
  │     ├─ refreshSettingsFolderUI()
  │     ├─ loadSettingsFromFolderOnStartup()   設定ファイルがあれば自動読み込み
  │     ├─ startSettingsExternalChangeWatcher()
  │     └─ startProjectFileUpdateWatcher()     プロジェクトファイルの外部更新監視（#83）
  ├─ [コレクションの初期状態が「閉じる」のとき] 復元対象プロジェクトのコレクション以外を collapsedCollectionIds に追加
  ├─ renderProjectList()
  └─ 最後に開いていたプロジェクトを復元 (SK_CURRENT → restoreProjectDiff)
```

---

## 状態管理の全体像

```
┌─────────────────────────────────────────────────────┐
│                    ブラウザメモリ                      │
│  app.currentProjectId                               │
│  app.parsedDiff                                     │
│  app.viewMode                                       │
│  app.wordDiff                                       │
│  app.reviewFilter                                   │
│  app.commentFilter                                  │
│  app.hideDoneLineComments / app.hideAllLineComments │
│  app.showExcludedFiles                              │
│  app.focusedHunkIndex                               │
│  app.hunkCards (DOM 参照キャッシュ)                   │
│  app.fileProgressEls (DOM 参照キャッシュ)             │
│  app.projectBadgeEls (DOM 参照キャッシュ)             │
│  projectProgressCache (サイドバーバッジ計算キャッシュ) │
└─────────────────────────────────────────────────────┘
          ↕ read/write
┌─────────────────────────────────────────────────────┐
│                  localStorage                        │
│  gitLocalReview_projects      プロジェクト一覧        │
│  gitLocalReview_reviews       レビュー状態（承認等）  │
│  gitLocalReview_memos         レビューメモ            │
│  gitLocalReview_files         diff テキスト本文       │
│  gitLocalReview_currentProject 最後に開いた ID        │
│  gitLocalReview_viewMode      表示モード              │
│  gitLocalReview_wordDiff      単語単位差分表示ON/OFF  │
│  gitLocalReview_reviewFilter  表示フィルター設定       │
│  gitLocalReview_projectSort   並び順                 │
│  gitLocalReview_keywords      キーワードカテゴリ配列  │
│                                （全体設定）             │
│  gitLocalReview_projectKeywords キーワードカテゴリ    │
│                        （プロジェクトID → 配列）      │
│  gitLocalReview_extractKeywords 行抽出キーワード配列  │
│                                （全体設定）             │
│  gitLocalReview_projectExtractKeywords 行抽出キーワード│
│                        （プロジェクトID → 配列）      │
│  gitLocalReview_memoBulkDelimiter メモ一括登録の区切り│
│                                文字（全プロジェクト共通）│
│  gitLocalReview_lineComments  行コメント              │
│  gitLocalReview_commentFilter 「コメントあり」フィルタ │
│  gitLocalReview_hideDoneLineComments 対応済みコメント │
│                    の非表示ON/OFF（差分内・メモパネル）│
│  gitLocalReview_autoCommentRules 自動行コメントのルール│
│                                （全体設定）             │
│  gitLocalReview_projectAutoCommentRules 同上          │
│                        （プロジェクトID → 配列）      │
│  gitLocalReview_autoCommentApplied 自動行コメントの   │
│                                適用済みログ             │
│  gitLocalReview_excludeFileRules 除外ファイルのルール │
│                                （全体設定）             │
│  gitLocalReview_projectExcludeFileRules 同上          │
│                  （プロジェクト/コレクションID → 配列）│
│  gitLocalReview_collections   プロジェクトコレクション │
│  gitLocalReview_collectionInitialState コレクションの │
│                                初期状態（開く/閉じる）  │
│  gitLocalReview_collectionAutoRules コレクション自動 │
│                                追加ルール（全体設定）   │
│  gitLocalReview_diffFont      差分のフォント           │
│                                { family, size }        │
│  ※ reviews / memos / lineComments / autoCommentApplied │
│    と project* 系のキーにはコレクションIDも入る        │
└─────────────────────────────────────────────────────┘
          ↕ read/write（File System Access API 対応のみ）
┌─────────────────────────────────────────────────────┐
│               IndexedDB                              │
│  fileHandles   プロジェクトID → FileSystemFileHandle  │
│  folderHandles 'defaultOpenFolder' / 'settingsFolder' │
└─────────────────────────────────────────────────────┘
          ↕ read/write（File System Access API 対応のみ）
┌─────────────────────────────────────────────────────┐
│              ローカルファイルシステム                  │
│  git-local-review-settings.json  (設定自動保存先)     │
└─────────────────────────────────────────────────────┘
```

---

## ハンクの同一性判定 (hunk hash)

diff ファイルが更新されると行番号がずれることがありますが、ハンクの内容（`+`/`-`/` ` で始まる行のテキスト）が同じであれば「レビュー状態」が引き継がれます。

```
hunk.lines（例: ["-old line", "+new line", " context"]）
     │
     └─ sha256hex(text)  ← Web Crypto または djb2hex (フォールバック)
           │              ※ computeAllHashes(files) が全ハンクに適用
           └─ hex 文字列 → hunk.hash として保存

レビュー状態の保存形式:
  reviews[projectId][filePath][hunk.hash] = 'approved' | 'needs_changes' | 'on_hold'
  （キーが存在しなければ未レビュー）

行コメントの保存形式（同じハッシュに、ハンク内の行インデックスを加えて紐付け）:
  lineComments[projectId][filePath][hunk.hash][lineIdx] = LineComment[]
```

この設計により、`git rebase` や `git merge` で行番号が変化しても、変更内容が同じハンクは正しく元のレビュー状態と紐付きます。

プロジェクトがコレクションに所属している間は、上記の `projectId` の位置にコレクションIDが入ります（[Collections](#collectionsプロジェクトコレクション) 参照）。そのため、同じコレクション内の別プロジェクトに、ファイルパスと本文（コンテキスト行を含む）が同じハンクがあれば、レビュー状態・行コメントが共有されます。たとえば `git log -p` と `git diff` では、1つのコミットだけが変更した箇所のハンクは一致しますが、複数のコミットが近い行を変更した箇所（`git diff` 側では1つのハンクにまとまる）、コンテキスト行数（`-U`）が異なる場合、リネームでファイルパスが異なる場合は一致しません。

---

## サイドバイサイド表示の仕組み

`buildHunkCard()` 内で `app.viewMode === 'split'` のときに使われます。

`computeLineRecords(hunk)` の結果をいったん全行フラットな配列として持ち、その後以下のように旧ファイル側と新ファイル側のペアに組み立てます。

```
diff 行                旧ファイル列       新ファイル列
────────────────────  ─────────────────  ─────────────
" context"            行番号 + テキスト  行番号 + テキスト
"-removed"            行番号 + テキスト  （空）
"+added"              （空）             行番号 + テキスト
```

`-` 行と `+` 行が連続して現れる場合は同一行の変更とみなし、同じ `<tr>` の左右に並べます（`buildSplitTbody()` 内のペアリングロジック）。

テーブルは `table-layout: fixed` のため列幅は先頭行で決まりますが、先頭行は `colspan=2` の見出し（変更前 / 変更後）なので、そのままでは 4 列が均等幅になります。これを避けるため `<colgroup>` で列（`col-line-num` / `col-line-content` ×2）を宣言し、行番号列の幅を CSS（`.diff-table-split col.col-line-num`）で `.line-num` と同じ幅に固定しています。

単語単位の差分表示（`app.wordDiff`、Unified 表示でも使われる同じ「置き換えペア」の考え方）はこのペアリングをそのまま流用しています。詳細は [Build a single hunk card](#build-a-single-hunk-card) の「Word-level diff highlighting」を参照してください。

---

## ファイル読み込みの全フロー

```
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│ load-btn     │  │ drag & drop  │  │ reload-btn   │
│ (file input) │  │ (drop event) │  │ (handle)     │
└──────┬───────┘  └──────┬───────┘  └──────┬───────┘
       │                 │                 │
       │          filesFromDataTransfer()  │
       │                 │                 │
       └─────────────────┴─────────────────┘
                         │
                         ▼
               loadDiffFiles(files, encodingPref, handles)
                         │
                    for each file
                         │
                         ▼
                    loadFile(file, ...)
                         │
              ┌──────────┴──────────┐
              │                     │
       decodeGitLog()          parseDiff()
         (文字コード判定)      (diff パース)
              │                     │
              └──────────┬──────────┘
                         │
              ├─ computeAllHashes()  ハンクハッシュ計算
              │
              projectsByFileName() で衝突確認
                         │
              ┌──────────┴──────────┐
              │                     │
         衝突なし                衝突あり
              │                     │
         新規プロジェクト      ┌─────┴─────┐
         として保存           │           │
              │          単一ファイル   複数ファイル一括
              │        showConflictModal()  最終更新日時が最も新しい
              │        (ユーザー選択待ち)  同名プロジェクトを自動更新
              │               │           │
              └───────────────┴───────────┘
                         │
                         ▼
     createNewProject() / updateExistingProject()
                         │
         （新規作成時のみ）applyCollectionAutoRulesToProject()
                         │
              applyAutoLineComments()  自動行コメント
                         │
                         ▼
         renderDiff() / renderProjectList()
```

複数ファイル一括読み込み時に同名の既存プロジェクトと衝突した場合は、`showConflictModal()` を出さずに `loadDiffFile()` の `batchMode` が自動的に処理する（`updateExistingProject()` を呼び出し、最終更新日時が最も新しい同名プロジェクトを更新する）。単一ファイル読み込み時のみ、モーダルでユーザーに更新先プロジェクトの選択（または新規作成）を委ねる。

同じバッチ内に同名ファイルが複数含まれる場合（バッチ開始前には存在しなかった同名プロジェクト同士）は、後続のファイルが先に作成されたプロジェクトを上書きしないよう、`loadDiffFiles()` がバッチ全体で共有する `batchCreatedIds`（このバッチ内で新規作成したプロジェクトIDの集合）を `loadDiffFile()` に渡し、自動更新の対象から除外する。この場合、後続の同名ファイルはそれぞれ独立した新規プロジェクトとして作成される。

---

## よくある修正パターン

### 新しい localStorage キーを追加する

1. `Storage keys` セクションに `SK_XXX = 'gitLocalReview_xxx'` を追加
2. 対応する `loadXxx()` / `saveXxx()` 関数を `localStorage helpers` セクションに追加
3. `sanitize` 関数が必要な場合はあわせて追加

### 新しい言語のシンタックスハイライトを追加する

1. `detectLanguage()` の `extMap` オブジェクトに拡張子と highlight.js 言語 ID を追加
2. highlight.js 本体がその言語に対応しているか確認（`vendor/highlight.min.js` に同梱のバンドルのため、非対応の場合はバンドルを差し替える必要あり）

### diff パーサーを変更する

`parseDiff()` を変更する際は、`splitLargeHunk()` と `computeLineRecords()` も合わせて確認してください。これらは連携してハンクの構造を扱っています。`commit` フィールド（`git log -p` 対応）を変更する場合は `renderDiff()` のコミット見出し挿入ロジックと `buildCommitSectionHeader()` も合わせて確認してください。

### レビュー状態の構造を変更する

`REVIEW_STATUSES` / `VALID_REVIEW_STATUS_VALUES`、`normalizeReviewStatus()`、`sanitizeReviewsData()` のバリデーションロジックを同時に変更してください。`setHunkReviewStatus()` / `buildHunkCard()`（ステータスボタン生成・カードの `status-*` クラス）、`renderDiff()` の `hunkPassesReviewFilter()`、`refreshProgress()` / `setOverallProgress()` の集計ロジックも合わせて確認が必要です。旧形式からの移行が必要な場合は `normalizeReviewStatus()` に変換ルールを追加し、`buildExportData()` の `schemaVersion` を上げて変更点をコメントに残すと良いでしょう（`schemaVersion` 自体はインポート時に参照されず記録用です）。

### 設定モーダルへ新しい設定項目を追加する（issue #61）

既定のフォルダ・保存先フォルダ・文字コードの設定 UI は `#settings-modal-overlay`（`.settings-modal-body` 内）にまとまっています（キーワードカテゴリは #93 で別モーダル `#keyword-modal-overlay` へ分離済み — 後述）。新しい設定項目を追加する場合:

1. 対象の要素（行）を `.settings-modal-body` 内に追加する。既存要素は `id` をそのまま維持しているため、対応するイベントリスナーは DOM 上の位置に関わらずそのまま動作する（`getElementById()` ベースのため）
2. モーダルの開閉自体は `openSettingsModal()` / `closeSettingsModal()` / `isSettingsModalOpen()` が管理しており、新しい設定項目側で個別に開閉処理を書く必要はない
3. モーダルを開いた状態でキーボードショートカット（j/k/Space 等）や Escape キーが正しく無効化/有効化されるかは、`isSettingsModalOpen()` を参照している箇所（`keydown` リスナー、ドラッグ&ドロップの読み込みガード）で担保されている。新しい設定項目の追加だけであれば、通常この部分の変更は不要

### キーワードハイライトモーダル（issue #93）

キーワードカテゴリの設定 UI は、以前は設定モーダル内にありましたが、トップバーの「🎨 ハイライト」ボタンで開閉する専用モーダル `#keyword-modal-overlay`（`.keyword-modal`、`.settings-modal-header`/`.settings-modal-body` クラスを再利用）に分離されました。中身（`#keyword-categories`、`#keyword-category-add-btn`、`#keyword-bulk-*` などのID）や `renderKeywordCategoryList()` 等のロジックは移動前から変更していません。開閉は `openKeywordModal()` / `closeKeywordModal()` / `isKeywordModalOpen()` が担い、設定モーダル・抽出モーダルと同様に `keydown` リスナー（Escape・j/k/Space の無効化）とドラッグ&ドロップの読み込みガードにも `isKeywordModalOpen()` が組み込まれています。

---

> このドキュメントはアプリのコード（`index.html` / `css/` / `js/`）を修正した際に合わせて更新してください（詳細は [CLAUDE.md](../CLAUDE.md) 参照）。
