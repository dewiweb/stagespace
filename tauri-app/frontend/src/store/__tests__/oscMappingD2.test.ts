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

describe('validateDestinationSpec — rejet upfront (roadtrip T2)', () => {
  // macro:speed était documenté dans le manuel mais rejeté par le backend
  // en silence — variante absente de l'enum MacroTarget (speed est per-move).
  it('macro:speed est refusé avec un message listant les cibles valides', async () => {
    const { validateDestinationSpec } = await import('../slices/oscSlice');
    const err = validateDestinationSpec('macro:speed');
    expect(err).toBeTruthy();
    expect(err).toContain('scale');
    expect(err).toContain('height_offset');
  });

  it('les neuf cibles macro du contrat passent', async () => {
    const { validateDestinationSpec } = await import('../slices/oscSlice');
    for (const m of ['scale', 'shift_x', 'shift_y', 'shift_z', 'yaw', 'pitch', 'roll', 'radius_scale', 'height_offset']) {
      expect(validateDestinationSpec(`macro:${m}`)).toBeNull();
    }
  });

  it('canal inconnu refusé, canaux du contrat acceptés (casse libre)', async () => {
    const { validateDestinationSpec } = await import('../slices/oscSlice');
    expect(validateDestinationSpec('channel:bogus:3')).toBeTruthy();
    for (const c of ['gain', 'spread', 'distance', 'presence', 'yaw', 'aperture', 'lfe']) {
      expect(validateDestinationSpec(`channel:${c}:3`)).toBeNull();
    }
    expect(validateDestinationSpec('channel:GAIN:3')).toBeNull();
  });

  it('handler, position et modparam ne sont pas contraints (pas de rejet)', async () => {
    const { validateDestinationSpec } = await import('../slices/oscSlice');
    expect(validateDestinationSpec('handler:whatever')).toBeNull();
    expect(validateDestinationSpec('position:2')).toBeNull();
    expect(validateDestinationSpec('modparam:rule:scale')).toBeNull();
    expect(validateDestinationSpec('barename')).toBeNull();
  });
});
