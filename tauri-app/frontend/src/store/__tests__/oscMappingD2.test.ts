/// <reference types="vitest/globals" />
/// D2 — OSC mapping enrichi : destination modparam (pilotage des règles
/// de modulation par OSC), aspects delta/velocity du source.
import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore, getInvokeCalls, resetStore, setInvokeResponse } from './testHelpers';
import { parseDestination, describeDestination } from '../slices/oscSlice';

beforeEach(() => {
  resetStore();
  setInvokeResponse('osc_list_mappings', []);
});

describe('parseDestination — modparam', () => {
  it('parse modparam:<rule>:<field> vers la destination typée', () => {
    expect(parseDestination('modparam:abc123:scale')).toEqual({
      kind: 'modulation_param',
      rule: 'abc123',
      field: 'scale',
    });
    expect(parseDestination('modparam:monologue:min')).toEqual({
      kind: 'modulation_param',
      rule: 'monologue',
      field: 'min',
    });
  });

  it('les quatre champs sont reconnus, la casse est normalisée', () => {
    for (const f of ['scale', 'offset', 'min', 'max']) {
      const d = parseDestination(`modparam:r:${f}`);
      expect(d.kind).toBe('modulation_param');
    }
    const d = parseDestination('modparam:r:SCALE');
    expect(d).toMatchObject({ field: 'scale' });
  });

  it('champ inconnu → rejet vers handler (pas de modparam tronqué)', () => {
    const d = parseDestination('modparam:r:bogus');
    expect(d.kind).toBe('handler');
  });

  it('roundtrip describe — l édition pré-remplit le formulaire', () => {
    const d = parseDestination('modparam:abc:offset');
    expect(describeDestination(d)).toBe('modparam:abc:offset');
  });
});

describe('addOscMapping — aspect de la source', () => {
  it('l aspect delta est passé au backend dans le mapping', async () => {
    await useGraphStore.getState().addOscMapping('/enc/1', 'handler:enc', null, 'delta');
    const call = getInvokeCalls().find((c) => c.cmd === 'osc_add_mapping');
    expect(call).toBeDefined();
    expect((call!.args as any).mapping.source).toBe('delta');
  });

  it('aspect omis → value (comportement historique)', async () => {
    await useGraphStore.getState().addOscMapping('/fader/1', 'macro:scale', null);
    const call = getInvokeCalls().find((c) => c.cmd === 'osc_add_mapping');
    expect((call!.args as any).mapping.source).toBe('value');
  });

  it('modparam + velocity combinés — la vélocité pilote la règle', async () => {
    await useGraphStore.getState().addOscMapping('/jog/1', 'modparam:r1:scale', null, 'velocity');
    const call = getInvokeCalls().find((c) => c.cmd === 'osc_add_mapping');
    const m = (call!.args as any).mapping;
    expect(m.destination).toEqual({ kind: 'modulation_param', rule: 'r1', field: 'scale' });
    expect(m.source).toBe('velocity');
  });
});
