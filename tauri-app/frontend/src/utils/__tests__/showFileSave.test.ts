/// <reference types="vitest/globals" />

// F9 — Save en Remote UI (navigateur) : pas de dialog natif. Le show part
// en téléchargement .hfg au lieu d'échouer sur « dialog.save not allowed ».
// Un chemin serveur déjà associé reste sauvegardé directement par IPC
// (le backend écrit sur SA machine — ça marche dans un navigateur).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { saveShow } from '../showFileActions';
import { useSessionStore } from '../../store/useSessionStore';
import { toast } from '../toast-helpers';
import { resetStore, getInvokeCalls } from '../../store/__tests__/testHelpers';
import { mockTauriAvailable } from '../../test/setup';

describe('saveShow — fallback Remote UI (F9)', () => {
  let clickedHref: string | null;
  let clickedDownload: string | null;
  let blobContent: string;

  beforeEach(() => {
    resetStore();
    useSessionStore.setState({ dirty: true, currentShowPath: null, recentShows: [] });
    vi.spyOn(toast, "success").mockClear();
    vi.spyOn(toast, "error").mockClear();
    mockTauriAvailable.value = false;

    // jsdom n'implémente ni createObjectURL ni Blob.text() — capture du
    // contenu au constructeur du Blob et espion du clic de téléchargement.
    clickedHref = null;
    clickedDownload = null;
    blobContent = '';
    vi.stubGlobal('Blob', class {
      type: string;
      constructor(parts: unknown[], opts?: { type?: string }) {
        blobContent = (parts ?? []).join('');
        this.type = opts?.type ?? '';
      }
    });
    vi.stubGlobal('URL', Object.assign(Object.create(URL), {
      createObjectURL: vi.fn(() => 'blob:mock'),
      revokeObjectURL: vi.fn(),
    }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clickedHref = this.href;
      clickedDownload = this.download;
    });
  });

  afterEach(() => {
    mockTauriAvailable.value = true;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('navigateur sans chemin — téléchargement .hfg au lieu du dialog natif', async () => {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const ok = await saveShow();

    expect(ok).toBe(true);
    // Le dialog natif n'est JAMAIS appelé — c'était le crash F9.
    expect(save).not.toHaveBeenCalled();
    // Le téléchargement a été déclenché avec le nom par défaut.
    expect(clickedDownload).toBe('show.hfg');
    expect(clickedHref).toBe('blob:mock');
    // Aucune écriture fichier backend demandée.
    expect(getInvokeCalls().filter((c) => c.cmd === 'save_graph_to_file')).toHaveLength(0);
    // Toast en langage utilisateur, pas de message technique brut.
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('downloaded'));
    expect(toast.error).not.toHaveBeenCalled();
    // Document marqué propre — le travail de l'opérateur est préservé.
    expect(useSessionStore.getState().dirty).toBe(false);
    // Le contenu est une enveloppe de show rechargeable.
    await vi.waitFor(() => expect(blobContent).toContain('stagespace-show'));
  });

  it('navigateur avec chemin serveur — Ctrl+S écrit directement, pas de téléchargement', async () => {
    useSessionStore.setState({ currentShowPath: '/srv/shows/toto.hfg' });
    const ok = await saveShow();

    expect(ok).toBe(true);
    expect(clickedDownload).toBeNull();
    const writes = getInvokeCalls().filter((c) => c.cmd === 'save_graph_to_file');
    expect(writes).toHaveLength(1);
    expect(writes[0].args?.filePath).toBe('/srv/shows/toto.hfg');
  });

  it('navigateur avec chemin serveur — Save As force le téléchargement (le dialog n existe pas)', async () => {
    useSessionStore.setState({ currentShowPath: '/srv/shows/toto.hfg' });
    const ok = await saveShow(true);

    expect(ok).toBe(true);
    // Nom repris du chemin connu — l'opérateur retrouve son fichier.
    expect(clickedDownload).toBe('toto.hfg');
    expect(getInvokeCalls().filter((c) => c.cmd === 'save_graph_to_file')).toHaveLength(0);
  });

  it('desktop — comportement inchangé : dialog natif puis écriture', async () => {
    mockTauriAvailable.value = true;
    const { save } = await import('@tauri-apps/plugin-dialog');
    vi.mocked(save).mockResolvedValue('/home/op/shows/toto.hfg');
    const ok = await saveShow();

    expect(ok).toBe(true);
    expect(save).toHaveBeenCalled();
    expect(clickedDownload).toBeNull();
    expect(getInvokeCalls().filter((c) => c.cmd === 'save_graph_to_file')).toHaveLength(1);
  });
});
