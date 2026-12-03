# Painterd

**Word の手書き版** — 用紙（A4 など）を指定して、ペンで書くための文書・お絵描きアプリ。

iPad / iPhone / Android / Windows に対応する Web アプリ（PWA）です。
Apple Pencil・S Pen・Surface Pen などのスタイラスに対応し、事務的なメモから本格的なイラストまでを 1 つの文書で扱えることを目指します。

## 特徴（予定を含む）

- **用紙**: A3 / A4 / A5 / B4 / B5 / レター / はがき / 自由サイズ、縦・横、余白、罫線・方眼などの背景
- **入力**: 入力モード 3 択（指〈マウス〉のみ / 指とスタイラス両用 / スタイラスのみ）、筆圧・傾き、パームリジェクション
- **描画**: ページ > レイヤー > オブジェクトのハイブリッド構造（ベクター手書き線＋ラスター＋テキスト／図形／画像）
- **UI/UX**: ibisPaint 参考（キャンバス最大化、下部ツールバー、クイックスライダー、スライドインのレイヤー／ページパネル、ジェスチャ操作）
- **保存**: **PSD** 形式（Photoshop / Photopea / GIMP / Clip Studio でも開ける形＋Painterd 拡張データ埋め込み）
- **書き出し**: PSD / PNG / JPEG / WebP / PDF

## 使い方・ドキュメント

- [Wiki](https://github.com/yukuri-san/Painterd/wiki) — 使い方、ツール解説、PSD・書き出し、入力・ペン設定、FAQ
- [DESIGN.md](DESIGN.md) — 設計メモ
- [CHANGELOG.md](CHANGELOG.md) — 変更履歴
- [docs/RELEASING.md](docs/RELEASING.md) — リリース運用（バージョン規則・GitHub Releases）

## リリース

正式な節目ごとに GitHub Releases にタグ（`vX.Y.Z`）とリリースノートを公開します。
最新の安定版は [Releases](https://github.com/yukuri-san/Painterd/releases) から確認できます。

## ステータス

**v0.1.0 実装済み**（単独版。用紙設定・複数ページ、入力モード 3 択＋パームリジェクション、筆圧ペン＋消しゴム、レイヤー、PSD 保存/読み込み、PNG/JPEG/WebP/PDF 書き出し、OPFS 自動保存、PWA 対応）。仕様は DESIGN.md が正です。
