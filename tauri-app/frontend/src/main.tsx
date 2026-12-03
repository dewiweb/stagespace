import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// DEV : ?score-demo — pré-remplit la surface score pour revue visuelle
// sans backend (dead-code éliminé en build prod).
if (import.meta.env.DEV && new URLSearchParams(location.search).has('score-demo')) {
  void import('./dev/scoreDemoSeed').then((m) => m.seedScoreDemo())
}

// DEV : hooks e2e — expose les vraies instances des stores sur
// window.__live (voir src/dev/e2eHooks.ts). Dead-code éliminé en prod.
// Exception dev-bridge : le bridge sert le build de PROD sur 127.0.0.1 —
// sans le gate hostname, les hooks documentés pour les tests browser
// (puppeteer) n'existent jamais dans le seul contexte où ils servent.
// En prod Tauri l'origine est tauri.localhost — les hooks restent absents.
if (import.meta.env.DEV || location.hostname === '127.0.0.1') {
  void import('./dev/e2eHooks').then((m) => m.installE2eHooks());
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
