# リリース運用（RELEASING）

Painterd のリリース手順とバージョン規則。※ このファイルの正本は `scripts/RELEASING.md`。
ビルド成果物の出力先 `docs/` と同居するため、ビルド時に vite プラグインが正本から `docs/RELEASING.md` へコピーする（手で docs/ 側だけ編集しないこと）。

## バージョン規則

- アプリバージョンは Semantic Versioning（`MAJOR.MINOR.PATCH`）。`package.json` の `version` が正で、PWA・画面表示・成果物すべてに伝播する。
- ビルドバージョンは全成果物で同じ1つの値を使う。形式は **`yyyymmddxxxxxxxx`**（16文字）:
  - 前半8桁: ビルド日（JST の年月日。例 `20261204`）
  - 後半8桁: ランダム文字列 `[a-z0-9]` ちょうど8文字
  - 例: `20261204a3f9k2z7`（表示ラベルは WebX 流儀で `build 20261204a3f9k2z7` と接頭辞付きでよい）
  - 生成はビルド時に `vite.config.ts` が自動で行う。手書きで固定しない。再ビルドのたびに新しい値になるのが正しい挙動。
- バージョン情報の担保先（manifest 標準に version フィールドは無いため）:
  - `version.json`（ビルド生成）: appVersion / buildVersion / buildDate / gitHash / channel / swCacheName
  - Vite define `__APP_VERSION__` / `__BUILD_VERSION__` / `__BUILD_DATE__` をアプリに埋め込み、「Painterd について」画面に表示
  - Service Worker のキャッシュ名: `painterd-v<appVersion>-<buildVersion>`
  - `index.html` のカスタムメタ（`painterd:app-version` 等）

## リリース手順

1. 変更内容を `CHANGELOG.md` の `[Unreleased]` に記録する。
2. リリース時に `[Unreleased]` を `[X.Y.Z] - YYYY-MM-DD` 節へ移し、README のステータス表記を更新する。
3. `package.json` の `version` を上げる（SemVer）。
4. `npm run typecheck && npm run build` を通し、`docs/` 成果物（index.html / sw.js / version.json / manifest）が揃っていることを確認する。
5. push は都度ユーザーの承認を取ってから行う（変更内容を先に説明する）。
6. GitHub Releases を作成する: タグ `vX.Y.Z`、ノートは CHANGELOG の該当節を転記、資産として必要に応じてビルド一式（docs/ の zip）を添付する。
7. GitHub Pages の公開を確認する（Settings → Pages: `main` ブランチ `/docs`）。

## Wiki / ドキュメント

- 使い方ドキュメントは GitHub Wiki で公開し、原稿はリポジトリ内 `wiki/` に保持する。
- 設計の正は `DESIGN.md`。仕様変更時は DESIGN → 実装 → CHANGELOG の順で揃える。
