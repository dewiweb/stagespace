/// <reference types="vitest/globals" />
/// U3 — le diagnostic d'un recall partiel doit surfacer la cause backend
/// réelle (tracks hors liste, graphe invalide…) au lieu de l'ancien
/// « Check the spatializer » — un échec de respawn est toujours antérieur
/// à l'émission OSC, le spatializer n'y est jamais en cause.
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { emitMockEvent, clearListeners } from '../../test/setup';
import { toast } from '../../utils/toast-helpers';
import { useCueRecallListener } from '../backendListeners';
import { useCuelistStore } from '../useCuelistStore';

describe('useCueRecallListener — diagnostic de recall partiel (U3)', () => {
  beforeEach(() => {
    clearListeners();
    vi.spyOn(toast, 'error').mockClear();
  });

  it('surfaces the backend failure cause — never points at the spatializer', async () => {
    const { unmount } = renderHook(() => useCueRecallListener());

    emitMockEvent('cue-recalled', {
      cue_id: 'cue-1',
      failed_moves: [
        { id: 'mv-orbit', error: "Move 'mv-orbit': track_index 0 hors de la liste OSC globale (0 entrées) — mapping stale, re-sélectionner les tracks" },
      ],
    });
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());

    const [message, timeout] = (toast.error as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(message).toContain('mv-orbit');
    expect(message).toContain('track_index 0 hors de la liste OSC globale');
    expect(message).not.toContain('spatializer');
    expect(timeout).toBe(0);
    unmount();
  });

  it('dedupes identical causes across multiple failed moves', async () => {
    const { unmount } = renderHook(() => useCueRecallListener());

    emitMockEvent('cue-recalled', {
      cue_id: 'cue-1',
      failed_moves: [
        { id: 'mv-a', error: 'same cause' },
        { id: 'mv-b', error: 'same cause' },
      ],
    });
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());

    const [message] = (toast.error as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(message).toContain('2 move(s)');
    expect(message).toContain('mv-a');
    expect(message).toContain('mv-b');
    // Une seule occurrence de la cause dédupliquée.
    expect(message.split('same cause')).toHaveLength(2);
    unmount();
  });

  it('tolerates the legacy string[] shape (stale dev backend)', async () => {
    const { unmount } = renderHook(() => useCueRecallListener());

    emitMockEvent('cue-recalled', {
      cue_id: 'cue-1',
      failed_moves: ['mv-legacy'],
    });
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());

    const [message] = (toast.error as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(message).toContain('mv-legacy');
    expect(message).not.toContain('spatializer');
    unmount();
  });

  it('no toast when nothing failed', async () => {
    const { unmount } = renderHook(() => useCueRecallListener());
    useCuelistStore.setState({ cues: [], currentCueIndex: -1 } as never);

    emitMockEvent('cue-recalled', { cue_id: 'cue-1', failed_moves: [] });
    await new Promise((r) => setTimeout(r, 30));

    expect(toast.error).not.toHaveBeenCalled();
    unmount();
  });
});
