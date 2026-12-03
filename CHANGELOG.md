# Changelog

Painterd の変更履歴。書式は Keep a Changelog に準拠し、バージョンは Semantic Versioning（`MAJOR.MINOR.PATCH`）に従います。
各リリースの詳細は GitHub Releases（タグ `vX.Y.Z`）にも同じ内容を掲載します。

## [Unreleased]

## [0.1.0] - 2026-12-04

単独版（スタンドアロン）の初版。TypeScript + React + Vite、GitHub Pages（`/Painterd/`、`docs/` 出力）。

### Added
- ページ／用紙設定: A3 / A4 / A5 / B4 / B5 / レター / リーガル / はがき / 自由サイズ（mm）、縦・横、余白プリセット（標準/狭い/広い/カスタム）、背景（無地/罫線/方眼/ドット/五線譜）。座標は mm 基準、作業解像度 150dpi
- 複数ページ: 追加・複製・削除・並び替え＋サムネイル付きスライドインパネル
- 入力: Pointer Events 統一。入力モード 3 択（指〈マウス〉のみ / 両用 / スタイラスのみ）、パームリジェクション（ペン優先・掌判定・2本指のみパン/ズーム）、筆圧による可変幅ストローク（自前アウトラインレンダラ、入り抜き・手ぶれ補正・coalesced events 対応）
- ツール: ペン、消しゴム（ストローク単位）、部分消しゴム。ibisPaint 参考 UI（下部ツールバー、太さ/不透明度クイックスライダー、カラーパレット＋カラー入力）
- レイヤー: ページごとに 追加・削除・複製・並び替え・表示切替・不透明度（ベクター手書きレイヤー）
- Undo/Redo（操作単位、2本指タップ=Undo / 3本指タップ=Redo ジェスチャ、Ctrl+Z 等にも対応）
- 保存 = PSD: ページをトップレベルグループ、各レイヤーを標準 PSD レイヤーとして書き出し（ag-psd）。文書 JSON 全体は XMP メタデータ（リソース 1060）に Base64 で埋め込み、Painterd で完全復元可能。外部 PSD はレイヤーを画像としてベストエフォート取り込み
- 書き出し: PNG / JPEG / WebP（現在のページ）、PDF（全ページ・用紙サイズそのまま、依存なしの自前生成）
- 自動保存: OPFS-first（Worker 経由＋3秒タイムアウト、直前世代バックアップ付き）。非対応・無応答時は IndexedDB へ自動フォールバックし、保存方式を「について」に表示
- PWA: manifest（アイコン PNG 192/512/maskable/monochrome、apple-touch-icon 180、スクリーンショット wide/narrow、shortcuts、file_handlers で .psd を開く、launch_handler、share_target、protocol_handlers ほか）、Service Worker（アプリシェル＋資産を precache、オフライン起動、更新時は控えめに通知）、インストール導線（beforeinstallprompt / iOS 手動案内）
- バージョン情報: ビルド生成の version.json、Vite define 埋め込み、「Painterd について」画面、index.html メタ、SW キャッシュ名に appVersion＋buildVersion（形式 `yyyymmddxxxxxxxx`）を統一使用

### Known issues
- 作業解像度は 150dpi（DESIGN の目標 300dpi は今後の版で検討）
- レイヤー種別はベクターのみ UI 実装（ラスター/テキスト/図形/画像は型定義のみ。ただし外部 PSD 取り込み時は画像レイヤーとして表示される）

## プロジェクト開始時（設計）

### Added
- プロジェクト開始。設計を確定（DESIGN.md）
  - 対応: iPad / iPhone / Android / Windows（Web / PWA、単独版を先行し後に WebX へ移植）
  - 入力モード 3 択（指〈マウス〉のみ / 両用 / スタイラスのみ）、パームリジェクション
  - 用紙サイズ指定（A4 等）、ページ > レイヤー > オブジェクトのハイブリッド構造
  - UI/UX は ibisPaint 参考
  - 保存形式は PSD、書き出しは PSD / PNG / JPEG / WebP / PDF
- README / CHANGELOG / リリース運用ドキュメント / Wiki 原稿を用意
