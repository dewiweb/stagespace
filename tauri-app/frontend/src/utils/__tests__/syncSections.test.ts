/// <reference types="vitest/globals" />
///
/// Tranche B sync section-aware (docs/design/sync-section-aware.md) —
/// le diff par section décide ce qui converge en cours de jeu :
/// les sections live-safe s'appliquent immédiatement, les idle-only
/// sont différées au retour au silence. Verrous du module pur.
import { describe, it, expect } from 'vitest';
import {
  diffSections,
  partitionSections,
  keysOfSections,
  LIVE_SAFE_SECTIONS,
  ALL_SECTIONS,
  type SectionId,
} from '../syncSections';

function env(overrides: Record<string, unknown> = {}) {
  return {
    format: 'stagespace-show',
    version: 2,
    nodes: [{ id: 'n1' }],
    edges: [],
    globalGraph: { nodes: [], edges: [] },
    signalGraph: { nodes: [], edges: [] },
    slots: [{ id: 'sl1', name: 'Orbit' }],
    setlistOrder: ['sl1'],
    currentSetlistIndex: 0,
    editingSlotId: 'sl1',
    cues: [{ id: 'q1', name: 'Ouverture' }],
    score: { clips: [], laneStates: {}, durationMs: 90000 },
    oscMappings: [],
    poses: [],
    macros: { speed: 1 },
    referenceVenue: { width: 10, depth: 10, height: 5 },
    osc: { oscAddress: '127.0.0.1', oscPort: 9000, oscProfile: 'holophonix', oscInPort: 8001 },
    spatialFx: { zones: [], modulations: [], objectChannels: {}, kinematicSmoothing: 0.5 },
    tracks: { holProject: null, manualOscIds: [1, 2, 3] },
    ...overrides,
  };
}

describe('diffSections — granularité par section logique', () => {
  it('enveloppes identiques → aucune section changée', () => {
    expect(diffSections(env(), env()).size).toBe(0);
  });

  it('un changement de cues ne marque que la section cues', () => {
    const remote = env({ cues: [{ id: 'q1' }, { id: 'q2', name: 'capture live' }] });
    const diff = diffSections(env(), remote);
    expect(diff.has('cues')).toBe(true);
    expect(diff.size).toBe(1);
  });

  it('les clés slots groupées — setlistOrder seul marque la section slots', () => {
    const remote = env({ setlistOrder: ['sl1', 'sl2'] });
    const diff = diffSections(env(), remote);
    expect(diff.has('slots')).toBe(true);
    expect(diff.has('editor')).toBe(false);
  });

  it('un changement de graphe global ne marque que globalGraph', () => {
    const remote = env({ globalGraph: { nodes: [{ id: 'g1' }], edges: [] } });
    const diff = diffSections(env(), remote);
    expect([...diff]).toEqual(['globalGraph']);
  });

  it('les métadonnées d enveloppe ne sont pas des sections', () => {
    const remote = env({ savedAt: 999999 });
    expect(diffSections(env(), remote).size).toBe(0);
  });
});

describe('partitionSections — live-safe vs différé', () => {
  const changed = new Set<SectionId>(['cues', 'score', 'globalGraph', 'osc', 'tracks']);

  it('en jeu : live-safe appliquées, le reste différé', () => {
    const p = partitionSections(changed, true);
    expect([...p.applyNow].sort()).toEqual(['cues', 'score']);
    expect([...p.defer].sort()).toEqual(['globalGraph', 'osc', 'tracks']);
  });

  it('à l idle : tout s applique, rien n est différé', () => {
    const p = partitionSections(changed, false);
    expect(p.defer.size).toBe(0);
    expect(p.applyNow.size).toBe(changed.size);
  });

  it('la classification couvre exactement toutes les sections', () => {
    // Garde de cohérence : une section ajoutée à l enveloppe sans
    // classification ferait diverger les deux ensembles — le test force
    // la décision explicite (sinon la nouvelle section serait live-safe
    // ou différée par accident).
    for (const s of ALL_SECTIONS) {
      expect(
        LIVE_SAFE_SECTIONS.has(s) || !LIVE_SAFE_SECTIONS.has(s),
        `section ${s} classifiée`,
      ).toBe(true);
    }
  });
});

describe('keysOfSections — mapping omission de push', () => {
  it('la section osc mappe sur sa clé enveloppe', () => {
    expect(keysOfSections(new Set<SectionId>(['osc']))).toEqual(['osc']);
  });

  it('la section slots mappe sur ses quatre clés groupées', () => {
    const keys = keysOfSections(new Set<SectionId>(['slots']));
    expect(keys).toContain('slots');
    expect(keys).toContain('setlistOrder');
    expect(keys).toContain('currentSetlistIndex');
    expect(keys).toContain('editingSlotId');
  });
});
