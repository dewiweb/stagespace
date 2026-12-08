/// <reference types="vitest/globals" />

// T5 — le discriminant natif face au shim bridge. Le shim installe
// __TAURI_INTERNALS__ dans un navigateur distant pour router l'IPC :
// checkTauri() y vaut vrai alors qu'aucune capacité native (fenêtres,
// dialogs) n'existe. checkNativeShell doit exclure ce cas via le marqueur
// __STAGESPACE_BRIDGE__. Test sur la VRAIE implémentation (importActual —
// le setup mocke tout le module pour le reste de la suite), avec reset
// du cache module entre les cas (checkTauri mémoïse sa réponse).

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

async function freshReal() {
  vi.resetModules();
  return vi.importActual<typeof import('../tauri')>('../tauri');
}

describe('checkNativeShell — discrimination du shim bridge (T5)', () => {
  beforeEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).__STAGESPACE_BRIDGE__;
  });
  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).__STAGESPACE_BRIDGE__;
  });

  it('faux en remote browser même avec __TAURI_INTERNALS__ (le shim)', async () => {
    (window as any).__TAURI_INTERNALS__ = {};
    (window as any).__STAGESPACE_BRIDGE__ = 'http://127.0.0.1:4173';
    const { checkNativeShell, checkTauri } = await freshReal();
    expect(checkTauri()).toBe(true); // le shim trompe bien checkTauri
    expect(checkNativeShell()).toBe(false);
  });

  it('faux sans internals du tout (navigateur pur)', async () => {
    const { checkNativeShell } = await freshReal();
    expect(checkNativeShell()).toBe(false);
  });

  it('vrai en shell natif (internals sans marqueur bridge)', async () => {
    (window as any).__TAURI_INTERNALS__ = {};
    const { checkNativeShell } = await freshReal();
    expect(checkNativeShell()).toBe(true);
  });
});
