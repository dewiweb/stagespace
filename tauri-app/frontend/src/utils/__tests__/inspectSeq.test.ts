/// <reference types="vitest/globals" />
/// pickInspectorContext — la course de récence de l'inspector. Le scénario
/// utilisateur fondateur : slot sélectionné dans Moves, puis cue armée
/// dans Cues → l'inspector DOIT suivre la cue (la priorité statique
/// initiale le piégeait sur le move).
import { describe, expect, it } from 'vitest';
import { pickInspectorContext, nextInspectSeq } from '../inspectSeq';

const base = {
  editingZoneId: null as string | null,
  editingModulationId: null as string | null,
  editingChannelObj: null as number | null,
  armedCueId: null as string | null,
  editingSlotId: null as string | null,
  selectedPoseName: null as string | null,
  zoneSeq: 0, modulationSeq: 0, channelSeq: 0, cueSeq: 0, poseSeq: 0, slotSeq: 0,
};

describe('pickInspectorContext', () => {
  it('scénario utilisateur : slot cliqué puis cue armée → la cue gagne', () => {
    const slotSeq = nextInspectSeq(); // clic slot dans Moves
    const cueSeq = nextInspectSeq();  // puis armement dans Cues
    const ctx = pickInspectorContext({
      ...base,
      editingSlotId: 'slot-1', slotSeq,
      armedCueId: 'cue-1', cueSeq,
    });
    expect(ctx).toBe('cue');
  });

  it('inverse : cue armée puis slot cliqué → le slot gagne (dernier geste)', () => {
    const cueSeq = nextInspectSeq();
    const slotSeq = nextInspectSeq();
    const ctx = pickInspectorContext({
      ...base,
      armedCueId: 'cue-1', cueSeq,
      editingSlotId: 'slot-1', slotSeq,
    });
    expect(ctx).toBe('slot');
  });

  it('superposition non-destructive : cue désarmée → le slot refait surface', () => {
    const slotSeq = nextInspectSeq();
    const cueSeq = nextInspectSeq();
    // La cue est désarmée (armedCueId null) — le slot survit dessous,
    // jamais détruit, et refait surface sans nouveau geste.
    const ctx = pickInspectorContext({
      ...base,
      editingSlotId: 'slot-1', slotSeq,
      armedCueId: null, cueSeq,
    });
    expect(ctx).toBe('slot');
  });

  it('zone cliquée après la cue → la zone gagne ; fermée → la cue refait surface', () => {
    const cueSeq = nextInspectSeq();
    const zoneSeq = nextInspectSeq();
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, editingZoneId: 'z', zoneSeq,
    })).toBe('zone');
    // Fermeture de la zone (×) — editingZoneId null, la cue refait surface
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, editingZoneId: null, zoneSeq,
    })).toBe('cue');
  });

  it('aucun geste (seq 0, état restauré) : la priorité fixe zone > cue > slot tranche', () => {
    expect(pickInspectorContext({
      ...base, editingZoneId: 'z', armedCueId: 'c', editingSlotId: 's',
    })).toBe('zone');
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', editingSlotId: 's',
    })).toBe('cue');
  });

  it('pose sélectionnée après cue armée → la pose gagne ; désélectionnée → la cue refait surface', () => {
    const cueSeq = nextInspectSeq();
    const poseSeq = nextInspectSeq();
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, selectedPoseName: 'p', poseSeq,
    })).toBe('pose');
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, selectedPoseName: null, poseSeq,
    })).toBe('cue');
  });

  it('pose entre cue et slot dans la priorité fixe à gestes nuls', () => {
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', selectedPoseName: 'p', editingSlotId: 's',
    })).toBe('cue');
    expect(pickInspectorContext({
      ...base, selectedPoseName: 'p', editingSlotId: 's',
    })).toBe('pose');
  });

  it('rien d\'actif → null (le sol move-editor/global de l\'inspector)', () => {
    expect(pickInspectorContext(base)).toBeNull();
  });

  it('modulation cliquée dans FX → elle gagne ; fermée → le contexte dessous refait surface', () => {
    const cueSeq = nextInspectSeq();
    const modulationSeq = nextInspectSeq();
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, editingModulationId: 'm', modulationSeq,
    })).toBe('modulation');
    expect(pickInspectorContext({
      ...base, armedCueId: 'c', cueSeq, editingModulationId: null, modulationSeq,
    })).toBe('cue');
  });

  it('zone puis modulation — deux entités FX en compétition par récence pure', () => {
    const zoneSeq = nextInspectSeq();
    const modulationSeq = nextInspectSeq();
    expect(pickInspectorContext({
      ...base, editingZoneId: 'z', zoneSeq, editingModulationId: 'm', modulationSeq,
    })).toBe('modulation');
    // fermeture de la modulation → la zone refait surface, jamais détruite
    expect(pickInspectorContext({
      ...base, editingZoneId: 'z', zoneSeq, editingModulationId: null, modulationSeq,
    })).toBe('zone');
  });
});
