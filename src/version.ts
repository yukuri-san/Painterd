// アプリ内で使うバージョン情報（値は vite.config.ts がビルド時に生成）
// buildVersion の形式は yyyymmddxxxxxxxx（JST日付8桁 + ランダム[a-z0-9]8桁 = 16文字）。
// 表示時は WebX 流儀で "build " 接頭辞を付ける。
export const APP_VERSION = __APP_VERSION__
export const BUILD_VERSION = __BUILD_VERSION__
export const BUILD_DATE = __BUILD_DATE__
export const GIT_HASH = __GIT_HASH__
export const SW_CACHE_NAME = __SW_CACHE_NAME__
export const BUILD_LABEL = `build ${BUILD_VERSION}`
export const CHANNEL = 'standalone'
