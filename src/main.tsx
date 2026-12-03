import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

// Service Worker 登録（オフライン起動・更新検知）
// 方針: 新 SW が待機状態になったら控えめに通知し、ユーザーの再読み込みで切り替える。
// 即時 skipWaiting + 自動リロードは行わない（編集中に真っ白・状態喪失を防ぐため）。
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/Painterd/sw.js', { scope: '/Painterd/' })
      const notify = () => window.dispatchEvent(new Event('painterd-update-available'))
      if (reg.waiting && navigator.serviceWorker.controller) notify()
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing
        if (!sw) return
        sw.addEventListener('statechange', () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) notify()
        })
      })
    } catch {
      /* SW が使えなくてもアプリ自体は動作する */
    }
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
