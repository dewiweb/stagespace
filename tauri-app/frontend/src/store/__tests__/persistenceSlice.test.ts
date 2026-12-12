/// <reference types="vitest/globals" />

import { describe, it, expect, beforeEach } from 'vitest';
import {
  useGraphStore,
  getInvokeCalls,
  clearInvokeCalls,
  resetStore,
  makeSimpleGraph,
  makeSlot,
  setInvokeResponse,
} from './testHelpers';
import { useCuelistStore } from '../useCuelistStore';
import { useScoreStore } from '../useScoreStore';

beforeEach(() => {
  resetStore();
});

describe('saveGraph', () => {
  it('saves graph to localStorage with timestamp', async () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);

    await useGraphStore.getState().saveGraph('test-graph');

    const stored = JSON.parse(localStorage.getItem('stagespace_graph_test-graph')!);
    expect(stored.nodes).toHaveLength(4);
    expect(stored.edges).toHaveLength(3);
    expect(stored.timestamp).toBeGreaterThan(0);
  });
});

describe('loadGraph', () => {
  it('loads graph from localStorage', async () => {
    const graph = makeSimpleGraph(3);
    localStorage.setItem('stagespace_graph_test-graph', JSON.stringify({
      nodes: graph.nodes,
      edges: graph.edges,
      timestamp: Date.now(),
    }));

    await useGraphStore.getState().loadGraph('test-graph');

    expect(useGraphStore.getState().nodes).toHaveLength(4);
    expect(useGraphStore.getState().edges).toHaveLength(3);
  });

  it('throws if graph not found', async () => {
    await expect(useGraphStore.getState().loadGraph('nonexistent')).rejects.toThrow('not found');
  });
});

describe('deleteGraph', () => {
  it('removes graph from localStorage', async () => {
    localStorage.setItem('stagespace_graph_test-graph', '{}');
    await useGraphStore.getState().deleteGraph('test-graph');
    expect(localStorage.getItem('stagespace_graph_test-graph')).toBeNull();
  });
});

describe('listGraphs', () => {
  it('lists all saved graphs', async () => {
    localStorage.setItem('stagespace_graph_graph1', '{}');
    localStorage.setItem('stagespace_graph_graph2', '{}');
    localStorage.setItem('stagespace_other_key', '{}');

    const graphs = await useGraphStore.getState().listGraphs();
    expect(graphs).toContain('graph1');
    expect(graphs).toContain('graph2');
    expect(graphs).not.toContain('other_key');
  });

  it('returns empty array when no graphs saved', async () => {
    const graphs = await useGraphStore.getState().listGraphs();
    expect(graphs).toEqual([]);
  });
});

describe('saveGraphToFile', () => {
  it('calls save_graph_to_file with graph data', async () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);

    await useGraphStore.getState().saveGraphToFile('/path/to/file.json');

    const calls = getInvokeCalls().filter((c) => c.cmd === 'save_graph_to_file');
    expect(calls).toHaveLength(1);
    expect(calls[0].args?.filePath).toBe('/path/to/file.json');
    expect(calls[0].args?.graphJson.nodes).toHaveLength(4);
  });
});

describe('loadGraphFromFile', () => {
  it('calls load_graph_from_file and sets nodes/edges', async () => {
    // Mock returns { nodes: [], edges: [] } for load_graph_from_file
    await useGraphStore.getState().loadGraphFromFile('/path/to/file.json');

    const calls = getInvokeCalls().filter((c) => c.cmd === 'load_graph_from_file');
    expect(calls).toHaveLength(1);
    expect(calls[0].args?.filePath).toBe('/path/to/file.json');
  });
});

// ─── Show file v2 (format stagespace-show) ───

describe('saveGraphToFile v2 — show complet', () => {
  it('saves slots, cues, osc config and spatial fx in the envelope', async () => {
    const slot = makeSlot({ id: 'slot-a', name: 'Circle A' });
    useGraphStore.setState({
      nodes: makeSimpleGraph(2).nodes,
      edges: makeSimpleGraph(2).edges,
      moveSlots: [slot],
      setlistOrder: ['slot-a'],
      editingSlotId: 'slot-a',
      oscAddress: '10.0.0.5',
      oscPort: 7000,
      oscProfile: 'iem',
      oscInPort: 8123,
      zones: [
        {
          shape: { shape: 'sphere', center: [0, 0, 0], radius: 2 },
          falloff: 1.5,
          channels: { gain: 0.5 },
          objects: null,
          enabled: true,
        },
      ],
      kinematicSmoothing: 0.7,
    } as any);
    useCuelistStore.setState({
      cues: [{ id: 'cue-1', name: 'Opening' } as any],
    });

    await useGraphStore.getState().saveGraphToFile('/tmp/show.hfg');

    const call = getInvokeCalls().find((c) => c.cmd === 'save_graph_to_file');
    const env = call?.args?.graphJson;
    expect(env.format).toBe('stagespace-show');
    expect(env.version).toBe(2);
    expect(env.slots).toHaveLength(1);
    expect(env.slots[0].id).toBe('slot-a');
    expect(env.cues).toHaveLength(1);
    expect(env.osc).toEqual({
      oscAddress: '10.0.0.5',
      oscPort: 7000,
      oscProfile: 'iem',
      oscInPort: 8123,
    });
    expect(env.spatialFx.zones).toHaveLength(1);
    expect(env.spatialFx.kinematicSmoothing).toBe(0.7);
    expect(env.tracks.manualOscIds.length).toBeGreaterThan(0);
  });
});

describe('loadGraphFromFile v2 — restore complet', () => {
  it('restores slots, cues and osc config from a v2 show file', async () => {
    const slot = makeSlot({ id: 'slot-b', name: 'Spiral B' });
    const graph = makeSimpleGraph(4);
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 2,
      savedAt: 123,
      nodes: graph.nodes,
      edges: graph.edges,
      slots: [slot],
      setlistOrder: ['slot-b'],
      editingSlotId: 'slot-b',
      cues: [{ id: 'cue-x', name: 'Finale' }],
      osc: { oscAddress: '192.168.1.10', oscPort: 8000, oscProfile: 'holophonix', oscInPort: 9000 },
      tracks: {
        holProject: null,
        manualOscIds: [1, 2, 3],
        manualPositions: { 1: [0, 0, 0] },
        selectedTrackIds: [1, 2],
      },
    });

    await useGraphStore.getState().loadGraphFromFile('/tmp/show.hfg');

    const s = useGraphStore.getState();
    expect(s.nodes).toHaveLength(4);
    expect(s.moveSlots).toHaveLength(1);
    expect(s.moveSlots[0].name).toBe('Spiral B');
    expect(s.editingSlotId).toBe('slot-b');
    expect(s.oscAddress).toBe('192.168.1.10');
    expect(s.manualOscIds).toEqual([1, 2, 3]);
    expect(Array.from(s.selectedTrackIds)).toEqual([1, 2]);
    expect(useCuelistStore.getState().cues[0]?.name).toBe('Finale');
    // Config OSC poussée au backend
    const oscPush = getInvokeCalls().find((c) => c.cmd === 'set_osc_output');
    expect(oscPush?.args?.address).toBe('192.168.1.10');
    // Slots persistés
    expect(localStorage.getItem('stagespace-move-slots')).not.toBeNull();
  });

  it('refuses to load a show while playback is active', async () => {
    useGraphStore.setState({ movements: [{ id: 'mv-1' }] } as any);
    await expect(
      useGraphStore.getState().loadGraphFromFile('/tmp/show.hfg'),
    ).rejects.toThrow('playback');
  });

  // U2 — une section tracks vide ne dit rien sur la venue : elle ne doit pas
  // effacer la venue configurée (sinon tous les track_index deviennent
  // invalides au chargement — le cas conduite-epilogue avant son correctif).
  it('keeps the configured venue when the show carries an empty tracks array (artefact form)', async () => {
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      selectedTrackIds: new Set([1, 2]),
    } as any);
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 2,
      savedAt: 0,
      nodes: [],
      edges: [],
      tracks: [],
    });

    await useGraphStore.getState().loadGraphFromFile('/tmp/no-venue.hfg');

    expect(useGraphStore.getState().manualOscIds).toEqual([1, 2, 3, 4]);
    expect(Array.from(useGraphStore.getState().selectedTrackIds)).toEqual([1, 2]);
  });

  it('keeps the configured venue when the show carries an object-form but empty tracks section', async () => {
    useGraphStore.setState({ manualOscIds: [5, 6, 7] } as any);
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 2,
      savedAt: 0,
      nodes: [],
      edges: [],
      tracks: { holProject: null, manualOscIds: [], manualPositions: {}, selectedTrackIds: [] },
    });

    await useGraphStore.getState().loadGraphFromFile('/tmp/no-venue.hfg');

    expect(useGraphStore.getState().manualOscIds).toEqual([5, 6, 7]);
  });

  it('still loads legacy v0/v1 graph-only files', async () => {
    const graph = makeSimpleGraph(2);
    // v1 enveloppe
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-graph',
      version: 1,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    await useGraphStore.getState().loadGraphFromFile('/tmp/old.hfg');
    expect(useGraphStore.getState().nodes).toHaveLength(4);

    // v0 brut
    setInvokeResponse('load_graph_from_file', { nodes: graph.nodes, edges: graph.edges });
    await useGraphStore.getState().loadGraphFromFile('/tmp/older.hfg');
    expect(useGraphStore.getState().nodes).toHaveLength(4);
  });

  it('rejects files newer than the supported version', async () => {
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 99,
      nodes: [],
      edges: [],
    });
    await expect(
      useGraphStore.getState().loadGraphFromFile('/tmp/future.hfg'),
    ).rejects.toThrow('newer than supported');
  });
});


describe('score — curseurs + end-modes dans l’enveloppe (PT4)', () => {
  it('save — l’arrangement de curseurs et les end-modes voyagent dans le show', async () => {
    const { useScoreStore } = await import('../useScoreStore');
    useScoreStore.setState({
      curveEndModes: { 'globalfx:speed': 'release' },
      scoreCursors: [
        { id: 'c2', cursorMs: 0, clockRate: 2.0 },
        { id: 'c3', cursorMs: 0, clockRate: 1.01 },
      ],
    } as any);

    await useGraphStore.getState().saveGraphToFile('/tmp/show.hfg');

    const call = getInvokeCalls().find((c) => c.cmd === 'save_graph_to_file');
    const env = call?.args?.graphJson;
    // L’arrangement est persisté — ids + taux, JAMAIS les positions
    // (transport éphémère, doctrine PT4).
    expect(env.score.cursors).toEqual([
      { id: 'c2', clockRate: 2.0 },
      { id: 'c3', clockRate: 1.01 },
    ]);
    expect(JSON.stringify(env.score.cursors)).not.toContain('cursorMs');
    // Regression S-END — les end-modes étaient perdus au save/load.
    expect(env.score.curveEndModes).toEqual({ 'globalfx:speed': 'release' });
  });

  it('load — l’arrangement du doc est restauré atomiquement (ids exacts)', async () => {
    const graph = makeSimpleGraph(2);
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 2,
      savedAt: 123,
      nodes: graph.nodes,
      edges: graph.edges,
      slots: [],
      cues: [],
      score: {
        clips: [],
        durationMs: 60000,
        cursors: [
          { id: 'c2', clockRate: 2.0 },
          { id: 'strate', clockRate: 0.5 },
        ],
      },
    });

    await useGraphStore.getState().loadGraphFromFile('/tmp/show.hfg');

    const call = getInvokeCalls().find((c) => c.cmd === 'score_cursors_replace');
    expect(call).toBeDefined();
    // Mapping clockRate → rate (wire backend) — ids exacts conservés.
    expect(call?.args?.cursors).toEqual([
      { id: 'c2', rate: 2.0 },
      { id: 'strate', rate: 0.5 },
    ]);
  });

  it('load legacy — un show sans curseurs retire l’arrangement de session', async () => {
    const graph = makeSimpleGraph(2);
    setInvokeResponse('load_graph_from_file', {
      format: 'stagespace-show',
      version: 2,
      savedAt: 123,
      nodes: graph.nodes,
      edges: graph.edges,
      slots: [],
      cues: [],
      score: { clips: [], durationMs: 60000 },
    });

    await useGraphStore.getState().loadGraphFromFile('/tmp/old.hfg');

    const call = getInvokeCalls().find((c) => c.cmd === 'score_cursors_replace');
    // Le document est la vérité — absent = aucun curseur.
    expect(call?.args?.cursors).toEqual([]);
  });

  it('restoreScoreCursors — les ids invalides sont filtrés avant l’IPC', async () => {
    const { useScoreStore } = await import('../useScoreStore');
    clearInvokeCalls();
    await useScoreStore.getState().restoreScoreCursors([
      { id: 'c2', clockRate: 2.0 },
      { id: 'master', clockRate: 1.5 },   // réservé — filtré
      { id: 'bad-id', clockRate: 1.0 },   // tiret — filtré (namespacing)
      { id: 'c3', clockRate: 0 },          // taux absurde — filtré
    ]);
    const call = getInvokeCalls().find((c) => c.cmd === 'score_cursors_replace');
    expect(call?.args?.cursors).toEqual([{ id: 'c2', rate: 2.0 }]);
  });
});

describe('R1/R3 — loadShowEnvelope : oscIndex backfillé + setlist mirrorée', () => {
  const envelopeWithSlots = (slots: any[]) => ({
    version: 2,
    format: 'stagespace-show',
    nodes: [],
    edges: [],
    slots,
    setlistOrder: slots.map((s) => s.id),
    cues: [],
    tracks: { manualOscIds: [1, 2, 3, 4] },
  }) as never;

  beforeEach(() => {
    clearInvokeCalls();
    localStorage.removeItem('stagespace-move-setlist');
  });

  it('slots sans oscIndex (shows exemples) → indexes uniques non-nuls au chargement', async () => {
    // Le cas exact du road-trip : les .hfg livrés n'ont pas d'oscIndex,
    // normalizeSlot défaut à 0 — solo/jeu-par-numéro cassés.
    const slots = ['a', 'b', 'c'].map((id) => makeSlot({ id, oscIndex: undefined }));
    await useGraphStore.getState().loadShowEnvelope(envelopeWithSlots(slots));
    const loaded = useGraphStore.getState().moveSlots;
    const indexes = loaded.map((s) => s.oscIndex);
    expect(indexes.every((n) => n > 0)).toBe(true);
    expect(new Set(indexes).size).toBe(loaded.length);
  });

  it('oscIndex existants préservés (stabilité console), zéros comblés sans collision', async () => {
    const slots = [
      makeSlot({ id: 'a', oscIndex: 5 }),   // programmé sur la console — intangible
      makeSlot({ id: 'b', oscIndex: 0 }),   // legacy → doit prendre une valeur libre ≠ 5
      makeSlot({ id: 'c', oscIndex: undefined }),
    ];
    await useGraphStore.getState().loadShowEnvelope(envelopeWithSlots(slots));
    const loaded = useGraphStore.getState().moveSlots;
    expect(loaded[0].oscIndex).toBe(5);
    const indexes = loaded.map((s) => s.oscIndex);
    expect(indexes.every((n) => n > 0)).toBe(true);
    expect(new Set(indexes).size).toBe(3);
  });

  it('la setlist chargée est mirrorée en localStorage (survit au reload)', async () => {
    const slots = ['a', 'b'].map((id) => makeSlot({ id }));
    await useGraphStore.getState().loadShowEnvelope(envelopeWithSlots(slots));
    const mirror = JSON.parse(localStorage.getItem('stagespace-move-setlist') ?? 'null');
    expect(mirror).toEqual(['a', 'b']);
  });
});

describe('S8 — clé score absente ≠ vide : un client ignorant ne détruit pas la partition', () => {
  const baseEnvelope = (withScore: 'absent' | 'empty' | 'clips') => {
    const env: Record<string, unknown> = {
      version: 2,
      format: 'stagespace-show',
      nodes: [],
      edges: [],
      slots: [],
      setlistOrder: [],
      cues: [],
      tracks: { manualOscIds: [1, 2, 3, 4] },
    };
    if (withScore !== 'absent') {
      env.score = {
        clips: withScore === 'clips'
          ? [{ id: 'sc-1', ref: { type: 'slot', slotId: 'x' }, startMs: 1000, durationMs: 2000 }]
          : [],
        laneStates: {},
        durationMs: 60000,
      };
    }
    return env as never;
  };

  const seedScore = () => {
    useScoreStore.getState().setScoreDoc({
      clips: [{ id: 'sc-keep', ref: { type: 'slot', slotId: 'x' }, startMs: 500, durationMs: 1000 }],
      laneStates: { 'obj-1': { muted: true } },
      durationMs: 60000,
    } as never);
  };

  it('enveloppe SANS clé score → la partition existante survit (le client ignorant ne la touche pas)', async () => {
    seedScore();
    await useGraphStore.getState().loadShowEnvelope(baseEnvelope('absent'));
    const s = useScoreStore.getState();
    expect(s.clips.map((c: { id: string }) => c.id)).toEqual(['sc-keep']);
    expect(s.laneStates?.['obj-1']?.muted).toBe(true);
  });

  it('enveloppe AVEC score peuplé → appliqué (comportement nominal préservé)', async () => {
    seedScore();
    await useGraphStore.getState().loadShowEnvelope(baseEnvelope('clips'));
    expect(useScoreStore.getState().clips.map((c: { id: string }) => c.id)).toEqual(['sc-1']);
  });

  it('enveloppe avec score VIDE explicite → vidage appliqué (un vrai effacement reste un effacement)', async () => {
    seedScore();
    await useGraphStore.getState().loadShowEnvelope(baseEnvelope('empty'));
    expect(useScoreStore.getState().clips).toEqual([]);
  });
});
