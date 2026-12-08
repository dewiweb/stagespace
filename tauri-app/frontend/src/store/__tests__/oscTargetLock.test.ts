/// <reference types="vitest/globals" />

// F3 — Verrou OSC pendant le jeu : cliquer un renderer découvert ne doit
// produire ni triple toast, ni toast du tout quand la config est déjà
// celle-ci. No-op silencieux à config identique, UN toast consolidé sinon.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useGraphStore } from '../useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { resetStore } from './testHelpers';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('OSC target lock (F3)', () => {
  beforeEach(() => {
    resetStore();
    useGraphStore.setState({
      oscAddress: '127.0.0.1',
      oscPort: 9000,
      oscProfile: 'holophonix',
    } as never);
    vi.spyOn(toast, 'warning').mockClear();
  });

  it('config identique pendant le jeu — no-op total, aucun toast', async () => {
    useGraphStore.setState({ movements: [{ id: 'mv-1' }] } as never);
    useGraphStore.getState().applyOscTarget({ host: '127.0.0.1', port: 9000, profile: 'holophonix' });
    await flush();

    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('config différente pendant le jeu — UN seul toast, rien appliqué', async () => {
    useGraphStore.setState({ movements: [{ id: 'mv-1' }] } as never);
    useGraphStore.getState().applyOscTarget({ host: '192.168.0.15', port: 9000, profile: 'holophonix' });
    await flush();

    expect(toast.warning).toHaveBeenCalledTimes(1);
    const s = useGraphStore.getState();
    expect(s.oscAddress).toBe('127.0.0.1');
  });

  it('config différente hors jeu — appliquée sans toast', async () => {
    useGraphStore.getState().applyOscTarget({ host: '192.168.0.15', port: 9001, profile: 'iem' });
    await flush();

    expect(toast.warning).not.toHaveBeenCalled();
    const s = useGraphStore.getState();
    expect(s.oscAddress).toBe('192.168.0.15');
    expect(s.oscPort).toBe(9001);
    expect(s.oscProfile).toBe('iem');
  });

  it('diff partiel — seuls les champs différents changent', async () => {
    useGraphStore.getState().applyOscTarget({ host: '192.168.0.15', port: 9000, profile: 'holophonix' });
    await flush();

    const s = useGraphStore.getState();
    expect(s.oscAddress).toBe('192.168.0.15');
    expect(s.oscPort).toBe(9000);
    expect(s.oscProfile).toBe('holophonix');
  });

  it('setter individuel — valeur identique pendant le jeu : pas de toast', async () => {
    useGraphStore.setState({ movements: [{ id: 'mv-1' }] } as never);
    useGraphStore.getState().setOscAddress('127.0.0.1');
    useGraphStore.getState().setOscPort(9000);
    useGraphStore.getState().setOscProfile('holophonix');
    await flush();

    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('setter individuel — valeur différente pendant le jeu : toast conservé', async () => {
    useGraphStore.setState({ movements: [{ id: 'mv-1' }] } as never);
    useGraphStore.getState().setOscAddress('10.0.0.1');
    await flush();

    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(useGraphStore.getState().oscAddress).toBe('127.0.0.1');
  });
});
