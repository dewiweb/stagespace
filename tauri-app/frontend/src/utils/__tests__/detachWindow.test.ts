/// <reference types="vitest/globals" />

// T4 — détachement en Remote UI (navigateur) : WebviewWindow n'existe pas
// hors Tauri et le clic ne faisait rien en silence. Fallback window.open —
// le second écran FOH est un onglet/fenêtre du navigateur distant, nommé
// par label pour que le second clic refocus au lieu de dupliquer.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { detachWindow } from '../detachWindow';
import { toast } from '../toast-helpers';
import { mockTauriAvailable } from '../../test/setup';

describe('detachWindow — fallback Remote UI (T4)', () => {
  let opened: Array<{ url: string; name: string; feats: string }>;

  beforeEach(() => {
    mockTauriAvailable.value = false;
    vi.spyOn(toast, 'warning').mockClear();
    opened = [];
    vi.stubGlobal('open', (url: string, name: string, feats: string) => {
      opened.push({ url, name, feats });
      return { focus: () => {} };
    });
  });

  afterEach(() => {
    mockTauriAvailable.value = true;
    vi.unstubAllGlobals();
  });

  it('ouvre une fenêtre navigateur nommée par label avec la vue demandée', () => {
    detachWindow('run', 'STAGESPACE — Run', 1200, 760);
    expect(opened).toHaveLength(1);
    expect(opened[0].url).toBe('/?view=run');
    expect(opened[0].name).toBe('run');
    expect(opened[0].feats).toContain('width=1200');
    expect(opened[0].feats).toContain('height=760');
  });

  it('avertit si le navigateur bloque le pop-up', () => {
    vi.stubGlobal('open', () => null);
    detachWindow('run', 'STAGESPACE — Run', 1200, 760);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/pop-up/i));
  });

  it('ne passe pas par window.open en contexte Tauri', () => {
    mockTauriAvailable.value = true;
    detachWindow('run', 'STAGESPACE — Run', 1200, 760);
    expect(opened).toHaveLength(0);
  });
});
