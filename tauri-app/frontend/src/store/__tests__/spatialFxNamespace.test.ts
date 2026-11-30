/// <reference types="vitest/globals" />
// Conversion namespace track_id ↔ obj_index à la frontière du panneau FX —
// l'opérateur saisit des track numbers (1-based, `/track/N`), le backend
// reçoit des obj_indices (0-based). Règle namespace d'AGENTS.md.
import {
  parseObjectsSpecUI,
  objIndexLabel,
  objIndicesLabel,
} from '../slices/spatialFxSlice';

// Mapping courant typique : obj_index 0..3 ↔ tracks 1..4 (contigu).
const CONTIGUOUS = [1, 2, 3, 4];
// Mapping remappé : obj_index 0 ↔ track 5, obj_index 1 ↔ track 2… — les
// deux espaces ne coïncident plus du tout.
const REMAPPED = [5, 2, 8, 1];

describe('parseObjectsSpecUI', () => {
  it('empty input means all objects (null indices)', () => {
    expect(parseObjectsSpecUI('', CONTIGUOUS)).toEqual({ indices: null, unknownTracks: [], invalid: false });
    expect(parseObjectsSpecUI('   ', CONTIGUOUS).indices).toBeNull();
  });

  it('converts track numbers to obj_indices in a contiguous mapping', () => {
    const r = parseObjectsSpecUI('1,3', CONTIGUOUS);
    expect(r.indices).toEqual([0, 2]);
    expect(r.unknownTracks).toEqual([]);
    expect(r.invalid).toBe(false);
  });

  it('converts through the current remap, not the identity', () => {
    // track 5 = obj 0, track 1 = obj 3 — c'est tout le sens du fix :
    // sans conversion, saisir "5" ciblait l'objet 5 au lieu de l'objet 0.
    const r = parseObjectsSpecUI('5,1', REMAPPED);
    expect(r.indices).toEqual([0, 3]);
    expect(r.unknownTracks).toEqual([]);
  });

  it('flags unknown tracks instead of silently resolving', () => {
    const r = parseObjectsSpecUI('1,9', CONTIGUOUS);
    expect(r.unknownTracks).toEqual([9]);
    // Le track connu est quand même converti — le rejet est décidé par
    // l'appelant sur la base de unknownTracks.
    expect(r.indices).toEqual([0]);
  });

  it('flags non-numeric input as invalid', () => {
    expect(parseObjectsSpecUI('abc', CONTIGUOUS).invalid).toBe(true);
    expect(parseObjectsSpecUI('1,two', CONTIGUOUS).invalid).toBe(true);
    expect(parseObjectsSpecUI('#', CONTIGUOUS).invalid).toBe(true);
  });

  it('accepts the #n raw obj_index escape hatch verbatim', () => {
    const r = parseObjectsSpecUI('#2', CONTIGUOUS);
    expect(r.indices).toEqual([2]);
    expect(r.invalid).toBe(false);
    expect(r.unknownTracks).toEqual([]);
  });

  it('rejects malformed escape hatches', () => {
    expect(parseObjectsSpecUI('#-1', CONTIGUOUS).invalid).toBe(true);
    expect(parseObjectsSpecUI('#x', CONTIGUOUS).invalid).toBe(true);
  });

  it('mixes tracks and raw indices, comma or space separated', () => {
    const r = parseObjectsSpecUI('1 #3, 2', CONTIGUOUS);
    expect(r.indices).toEqual([0, 3, 1]);
  });
});

describe('objIndexLabel', () => {
  it('shows the track number for mapped objects', () => {
    expect(objIndexLabel(0, CONTIGUOUS)).toBe('1');
    expect(objIndexLabel(2, REMAPPED)).toBe('8');
  });

  it('falls back to #n for objects outside the current mapping', () => {
    expect(objIndexLabel(7, CONTIGUOUS)).toBe('#7');
  });
});

describe('objIndicesLabel round-trip', () => {
  it('display output reparses to the same obj_indices (lossless)', () => {
    // Y compris les objets hors mapping : affichés `#n`, l'escape hatch les
    // restitue à l'identique — éditer une zone ne perd pas ses cibles.
    const indices = [0, 2, 7];
    const label = objIndicesLabel(indices, CONTIGUOUS);
    expect(label).toBe('1,3,#7');
    const r = parseObjectsSpecUI(label, CONTIGUOUS);
    expect(r.indices).toEqual(indices);
    expect(r.unknownTracks).toEqual([]);
    expect(r.invalid).toBe(false);
  });
});

describe('formatLiveValue / describeLiveChannels', () => {
  it('collapses denormal kinematic noise to 0', async () => {
    const { formatLiveValue } = await import('../slices/spatialFxSlice');
    expect(formatLiveValue(6.242505024443439e-7)).toBe('0');
    expect(formatLiveValue(5.2e-291)).toBe('0');
    expect(formatLiveValue(-0.0001)).toBe('0');
  });

  it('rounds live values to 2 decimals without padding zeros', async () => {
    const { formatLiveValue } = await import('../slices/spatialFxSlice');
    expect(formatLiveValue(-3)).toBe('-3');
    expect(formatLiveValue(0.456789)).toBe('0.46');
    expect(formatLiveValue(0.5)).toBe('0.5');
  });

  it('describeLiveChannels formats rows readably', async () => {
    const { describeLiveChannels } = await import('../slices/spatialFxSlice');
    expect(describeLiveChannels({ gain: -3, spread: 4.2e-111 })).toBe('gain=-3 spread=0');
  });
});

describe('assertZoneNameUnique — unicité des noms (Z2, adressage score par nom)', () => {
  it('rejette un doublon exact ou ne différant que par des espaces', async () => {
    const { assertZoneNameUnique } = await import('../slices/spatialFxSlice');
    const zones = [{ id: 'z1', name: 'entree' }];
    expect(() => assertZoneNameUnique(zones, 'entree', null)).toThrow(/already exists/);
    expect(() => assertZoneNameUnique(zones, '  entree  ', null)).toThrow(/already exists/);
  });
  it('accepte un nom libre, le nom propre en édition, et les noms vides', async () => {
    const { assertZoneNameUnique } = await import('../slices/spatialFxSlice');
    const zones = [{ id: 'z1', name: 'entree' }];
    expect(() => assertZoneNameUnique(zones, 'sortie', null)).not.toThrow();
    expect(() => assertZoneNameUnique(zones, 'entree', 'z1')).not.toThrow();
    expect(() => assertZoneNameUnique(zones, '', null)).not.toThrow();
    expect(() => assertZoneNameUnique(zones, null, null)).not.toThrow();
  });
});
