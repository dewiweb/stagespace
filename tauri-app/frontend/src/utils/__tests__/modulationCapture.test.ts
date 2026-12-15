/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal } from '../liveActions';
import { doModulationEdit } from '../liveActionsSpatial';
import { rehearsalState } from '../liveActionsShared';
import { writeThroughAbort } from '../writeThroughTake';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import type { ChannelModulation } from '../../types/generated/ChannelModulation';

// Capture de la modulation nommée — l'édition live d'une règle
// cinématique (ModulationInspector, patch optimiste + push debouncé)
// est un geste de performance : les champs automatisables scale/offset/
// min/max s'écrivent en keyframes `mod:<src>><ch>[@<obj>][#<n>]:<field>`
// sur la lane SPATIALFX — le substrat de lecture existe déjà dans
// score/curves.rs (update_modulation par clé sémantique stable).
const mod = (over: Partial<ChannelModulation>): ChannelModulation => ({
  id: 'm1', name: '', object: null,
  source: 'Speed', channel: 'Gain',
  scale: 1, offset: 0, min: null, max: null,
  listener: [0, 0, 0], held: false,
  ...over,
});

describe('capture modulation — write-through SPATIALFX', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    writeThroughAbort();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ durationMs: 90000 });
    useGraphStore.setState({
      moveSlots: [], manualOscIds: [1, 2], showLog: [],
      modulations: [mod({})],
    } as never);
  });

  const armAt = (ms: number) => {
    useScoreStore.getState()._setTransport(true, ms, undefined, undefined, [
      { id: 'master', cursorMs: ms, clockRate: 1 },
    ]);
  };

  it('éditer scale écrit un keyframe mod:speed>gain:scale au curseur live', () => {
    armAt(3000);
    doRehearsal('record');
    const before = mod({});
    doModulationEdit(before, { ...before, scale: 2.5 });
    const curve = useScoreStore.getState().spatialFxCurves?.['mod:speed>gain:scale'];
    expect(curve?.length).toBe(1);
    expect(curve?.[0].v).toBeCloseTo(2.5, 3);
    // Le curseur live est interpolé — quelques ms de wall-clock passent
    // entre l'armement et la capture. L'estampille est « environ 3000 »,
    // jamais exactement — c'est le write-through qui est testé, pas le
    // transport.
    expect(curve?.[0].t).toBeGreaterThanOrEqual(3000);
    expect(curve?.[0].t).toBeLessThan(3100);
    doRehearsal('stop-live');
  });

  it('règle object-specific — la clé porte @<obj_index>', () => {
    armAt(1000);
    doRehearsal('record');
    const before = mod({ object: 1 });
    useGraphStore.setState({ modulations: [before] } as never);
    doModulationEdit(before, { ...before, offset: 0.3 });
    const curve = useScoreStore.getState().spatialFxCurves?.['mod:speed>gain@1:offset'];
    expect(curve?.length).toBe(1);
    doRehearsal('stop-live');
  });

  it('triplets dupliqués — la seconde règle porte #1 (occurrence)', () => {
    armAt(1000);
    doRehearsal('record');
    const first = mod({ id: 'm1' });
    const second = mod({ id: 'm2' });
    useGraphStore.setState({ modulations: [first, second] } as never);
    // Éditer la PREMIÈRE — pas de suffixe (#0 omis, format playback).
    doModulationEdit(first, { ...first, scale: 2 });
    expect(useScoreStore.getState().spatialFxCurves?.['mod:speed>gain:scale']?.length).toBe(1);
    // Éditer la SECONDE — occurrence #1.
    doModulationEdit(second, { ...second, scale: 3 });
    expect(useScoreStore.getState().spatialFxCurves?.['mod:speed>gain#1:scale']?.length).toBe(1);
    doRehearsal('stop-live');
  });

  it('les champs non automatisables (name, source, channel, object) ne sont jamais captés', () => {
    armAt(1000);
    doRehearsal('record');
    const before = mod({});
    doModulationEdit(before, { ...before, name: 'nouveau nom' });
    doModulationEdit(before, { ...before, source: 'Jerk' });
    doModulationEdit(before, { ...before, object: 0 });
    expect(Object.keys(useScoreStore.getState().spatialFxCurves ?? {})).toHaveLength(0);
    doRehearsal('stop-live');
  });

  it('min/max null (sans borne) ne sont pas capturables — les valeurs finies oui', () => {
    armAt(1000);
    doRehearsal('record');
    const before = mod({ min: 0.2 });
    // Vers null = borne retirée — inexprimable dans une courbe {t,v}.
    doModulationEdit(before, { ...before, min: null });
    expect(Object.keys(useScoreStore.getState().spatialFxCurves ?? {})).toHaveLength(0);
    // Vers une valeur finie — capté.
    const b2 = mod({});
    doModulationEdit(b2, { ...b2, max: 0.9 });
    expect(useScoreStore.getState().spatialFxCurves?.['mod:speed>gain:max']?.[0].v).toBeCloseTo(0.9, 3);
    doRehearsal('stop-live');
  });

  it('un write groupé émet un keyframe par champ changé', () => {
    armAt(2000);
    doRehearsal('record');
    const before = mod({});
    doModulationEdit(before, { ...before, scale: 2, offset: 0.1 });
    expect(useScoreStore.getState().spatialFxCurves?.['mod:speed>gain:scale']?.length).toBe(1);
    expect(useScoreStore.getState().spatialFxCurves?.['mod:speed>gain:offset']?.length).toBe(1);
    doRehearsal('stop-live');
  });

  it('pas de changement de valeur = pas de keyframe', () => {
    armAt(1000);
    doRehearsal('record');
    const before = mod({ scale: 1.5 });
    doModulationEdit(before, { ...before, scale: 1.5 });
    expect(Object.keys(useScoreStore.getState().spatialFxCurves ?? {})).toHaveLength(0);
    doRehearsal('stop-live');
  });

  it('les canaux et sources se sérialisent dans les formes canoniques du playback', () => {
    armAt(1000);
    doRehearsal('record');
    const before = mod({ source: 'AngularSpeed', channel: 'Lfe' });
    useGraphStore.setState({ modulations: [before] } as never);
    doModulationEdit(before, { ...before, scale: 4 });
    // formes from_str côté Rust : angvel / lfe (lowercase).
    expect(useScoreStore.getState().spatialFxCurves?.['mod:angvel>lfe:scale']?.length).toBe(1);
    doRehearsal('stop-live');
  });
});
