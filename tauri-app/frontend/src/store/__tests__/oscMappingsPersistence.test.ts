/// <reference types="vitest/globals" />
/// OSC IN mappings dans l'enveloppe .hfg — loadShowEnvelope les replay en
/// backend (clear+replay) ET doit rafraîchir le store UI : sans ça le
/// drawer OSC IN affiche 0 mapping après un load pourtant restauré.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  useGraphStore,
  getInvokeCalls,
  resetStore,
  makeSimpleGraph,
  setInvokeResponse,
} from './testHelpers';

beforeEach(() => {
  resetStore();
});

function makeMapping(address: string) {
  return {
    address,
    destination: { kind: 'macro', name: 'scale' },
    transform: { scale: 1, offset: 0, min: 0, max: 1, smooth: 0, deadzone: 0 },
    enabled: true,
  };
}

function makeEnvelope(oscMappings?: unknown) {
  const graph = makeSimpleGraph(3);
  return {
    format: 'stagespace-show',
    version: 2,
    nodes: graph.nodes,
    edges: graph.edges,
    ...(oscMappings !== undefined ? { oscMappings } : {}),
  } as any;
}

describe('loadShowEnvelope — restauration des OSC IN mappings', () => {
  it('clear + replay des mappings du fichier en backend', async () => {
    const mappings = [makeMapping('/fader/1'), makeMapping('/fader/2')];
    await useGraphStore.getState().loadShowEnvelope(makeEnvelope(mappings));

    expect(getInvokeCalls().some((c) => c.cmd === 'osc_clear_mappings')).toBe(true);
    const adds = getInvokeCalls().filter((c) => c.cmd === 'osc_add_mapping');
    expect(adds).toHaveLength(2);
  });

  it('rafraîchit le store UI après le replay — le drawer lit le store', async () => {
    const mappings = [makeMapping('/fader/1'), makeMapping('/fader/2')];
    // le backend (mocké) renvoie les mappings restaurés
    setInvokeResponse('osc_list_mappings', mappings);

    await useGraphStore.getState().loadShowEnvelope(makeEnvelope(mappings));

    expect(useGraphStore.getState().oscMappings.size).toBe(2);
    expect(useGraphStore.getState().oscMappings.get('/fader/1')).toBeDefined();
  });

  it('section absente → clear backend ET store vidé', async () => {
    setInvokeResponse('osc_list_mappings', []);
    await useGraphStore.getState().loadShowEnvelope(makeEnvelope());

    expect(getInvokeCalls().some((c) => c.cmd === 'osc_clear_mappings')).toBe(true);
    expect(useGraphStore.getState().oscMappings.size).toBe(0);
  });
});
