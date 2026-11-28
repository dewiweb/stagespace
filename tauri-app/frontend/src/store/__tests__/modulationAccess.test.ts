/// <reference types="vitest/globals" />

import { describe, it, expect, beforeEach } from 'vitest';
import { useSignalGraphStore } from '../useSignalGraphStore';
import { useGraphStore, resetStore, setupEditingSlot } from './testHelpers';

beforeEach(() => {
  resetStore();
  useSignalGraphStore.setState({
    nodes: [], edges: [], context: 'global',
    global: { nodes: [], edges: [] },
  });
});

describe('primeParamModulation', () => {
  it('crée une chaîne LFO → SignalOut ciblée et la persiste dans le slot', () => {
    setupEditingSlot('slot-1', {
      nodes: [], edges: [],
    } as any);
    useSignalGraphStore.getState().setContext('slot-1', null);

    const res = useSignalGraphStore.getState().primeParamModulation('param:circ-1:radius');
    const st = useSignalGraphStore.getState();

    expect(res.created).toBe(true);
    const source = st.nodes.find((n) => n.id === res.sourceId);
    const out = st.nodes.find((n) => n.id === res.outId);
    expect(source?.data.type).toBe('SignalLfo');
    expect(out?.data.type).toBe('SignalOut');
    expect(out?.data.params?.target).toBe('param:circ-1:radius');
    expect(out?.data.params?.amount).toBe(0.1);
    expect(st.edges.some((e) => e.source === source?.id && e.target === out?.id)).toBe(true);

    const slot = useGraphStore.getState().moveSlots.find((sl) => sl.id === 'slot-1');
    expect(slot?.signalGraph?.nodes).toHaveLength(2);
    expect(slot?.signalGraph?.edges).toHaveLength(1);
    expect(st.global.nodes).toHaveLength(0);
  });

  it('ne duplique pas une cible existante — retourne le SignalOut à révéler', () => {
    useSignalGraphStore.getState().setContext('slot-1', null);
    const first = useSignalGraphStore.getState().primeParamModulation('param:circ-1:radius');
    const second = useSignalGraphStore.getState().primeParamModulation('param:circ-1:radius');

    expect(first.created).toBe(true);
    expect(second).toEqual({ outId: first.outId, sourceId: null, created: false });
    expect(useSignalGraphStore.getState().nodes).toHaveLength(2);
  });

  it('en contexte global, écrit la copie canonique globale', () => {
    useSignalGraphStore.getState().setContext(null);
    useSignalGraphStore.getState().primeParamModulation('yaw');

    const st = useSignalGraphStore.getState();
    expect(st.global.nodes).toHaveLength(2);
    expect(st.global.edges).toHaveLength(1);
    expect(localStorage.getItem('stagespace-signal-graph-v1')).toContain('yaw');
  });
});
