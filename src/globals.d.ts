// Vite define で埋め込まれるビルド情報（vite.config.ts 参照）
declare const __APP_VERSION__: string
declare const __BUILD_VERSION__: string
declare const __BUILD_DATE__: string
declare const __GIT_HASH__: string
declare const __SW_CACHE_NAME__: string

interface Window {
  launchQueue?: {
    setConsumer: (consumer: (params: { files: FileSystemFileHandle[] }) => void) => void
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
