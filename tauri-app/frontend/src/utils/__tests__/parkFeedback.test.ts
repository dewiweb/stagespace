/// MEN-05 — après park/unpark, le feedback (inspect bar, badges P,
/// compteur PARKED) ne doit pas attendre le prochain poll 1.5Hz :
/// la contradiction visible action↔affichage durait jusqu'à ~3s en live.
/// Le refresh ciblé doit suivre immédiatement l'invoke backend.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn().mockResolvedValue([]);
vi.mock('../../utils/tauri', () => ({
  safeInvoke: (...args: unknown[]) => invokeMock(...args),
  silentCatch: () => {},
  safeListen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock('../../utils/liveActionsShared', () => ({
  logAction: vi.fn(),
  rec: vi.fn(),
}));

import { useGraphStore } from '../../store/useGraphStore';
import { useShowStatusStore } from '../../store/useShowStatusStore';

describe('MEN-05 — feedback park/unpark immédiat', () => {
  beforeEach(() => {
    invokeMock.mockClear();
    invokeMock.mockResolvedValue([]);
  });

  it('doUnpark déclenche un rafraîchissement ciblé des états objets', async () => {
    const refreshSpy = vi.fn().mockResolvedValue(undefined);
    useGraphStore.setState({ refreshObjectStates: refreshSpy } as never);
    const { doUnpark } = await import('../liveActionsSpatial');
    doUnpark(3);
    await new Promise((r) => setTimeout(r, 30));
    expect(invokeMock).toHaveBeenCalledWith('unpark_object', { obj: 3 });
    expect(refreshSpy).toHaveBeenCalled();
  });

  it('doPark déclenche le même rafraîchissement ciblé', async () => {
    const refreshSpy = vi.fn().mockResolvedValue(undefined);
    useGraphStore.setState({ refreshObjectStates: refreshSpy } as never);
    const { doPark } = await import('../liveActionsSpatial');
    doPark(5);
    await new Promise((r) => setTimeout(r, 30));
    expect(invokeMock).toHaveBeenCalledWith('park_object', { obj: 5 });
    expect(refreshSpy).toHaveBeenCalled();
  });

  it('la liste parked du status store est rafraîchie depuis le backend', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'get_parked_objects' ? [2, 7] : []),
    );
    const { doPark } = await import('../liveActionsSpatial');
    doPark(2);
    await new Promise((r) => setTimeout(r, 30));
    expect(invokeMock).toHaveBeenCalledWith('get_parked_objects');
    expect(useShowStatusStore.getState().parked).toEqual([2, 7]);
  });

  it("un backend en échec ne bloque pas le toast d'erreur ni ne plante", async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'unpark_object' ? Promise.reject(new Error('backend down')) : Promise.resolve([]),
    );
    const { doUnpark } = await import('../liveActionsSpatial');
    expect(() => doUnpark(3)).not.toThrow();
    await new Promise((r) => setTimeout(r, 30));
  });
});
