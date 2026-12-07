/// <reference types="vite/client" />

/// Injectée par `define` dans vite.config.ts — version de package.json.
declare const __APP_VERSION__: string;

/// Compteurs de perf dev — écrits par le render loop / listeners IPC,
/// jamais peuplés en usage normal. Outil de diagnostic console.
interface Window {
  __debugPerf?: {
    ipcFps?: number;
    ipcMaxGap?: number;
    renderFps?: number;
    renderStutter?: number;
    glMs?: number;
    animateMs?: number;
    labelMs?: number;
    mvts?: number;
    posLen?: number;
  };
}
