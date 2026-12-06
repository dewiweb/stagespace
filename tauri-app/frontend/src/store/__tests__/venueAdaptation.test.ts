/// A-VENUE — wiring store : éditer une dimension re-dérive le scale et
/// le pousse au backend via le chemin set_venue_config existant.
import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore, resetStore, getInvokeCalls, clearInvokeCalls } from './testHelpers';

describe('venue adaptation — dérivation store', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useGraphStore.setState({
      venueEnabled: true,
      venueWidth: '10', venueDepth: '10', venueHeight: '6',
      refWidth: '10', refDepth: '10', refHeight: '6',
      venueScale: '1,1,1', venueOffset: '0,0,0', venueYaw: '0',
    });
  });

  it('salle deux fois plus large → scale dérivé "2,1,1" poussé au backend', async () => {
    await useGraphStore.getState().setVenueDims({ width: '20' });
    expect(useGraphStore.getState().venueScale).toBe('2,1,1');
    const calls = getInvokeCalls().filter((c) => c.cmd === 'set_venue_config');
    expect(calls.length).toBeGreaterThan(0);
    const last = calls[calls.length - 1].args as { scale: number[] };
    expect(last.scale).toEqual([2, 1, 1]);
  });

  it('référence re-taggée → adaptation immédiate', async () => {
    // Le show était composé pour une salle 20×20 — dans la salle 10×10
    // courante tout compresse de moitié.
    await useGraphStore.getState().setReferenceDims({ width: '20', depth: '20' });
    expect(useGraphStore.getState().venueScale).toBe('0.5,0.5,1');
  });

  it('dimension dégénérée → scale unité, pas de crash ni NaN', async () => {
    await useGraphStore.getState().setVenueDims({ width: '0' });
    expect(useGraphStore.getState().venueScale).toBe('1,1,1');
    await useGraphStore.getState().setVenueDims({ width: 'abc' });
    expect(useGraphStore.getState().venueScale).toBe('1,1,1');
  });

  it('aller-retour aux dimensions égales → identité restaurée', async () => {
    await useGraphStore.getState().setVenueDims({ width: '20' });
    expect(useGraphStore.getState().venueScale).toBe('2,1,1');
    await useGraphStore.getState().setVenueDims({ width: '10' });
    expect(useGraphStore.getState().venueScale).toBe('1,1,1');
  });
});
