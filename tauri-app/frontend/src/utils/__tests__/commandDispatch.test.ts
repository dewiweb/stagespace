import { describe, it, expect, beforeEach } from 'vitest';
import { resetStore, useGraphStore, getInvokeCalls, setInvokeResponse } from '../../store/__tests__/testHelpers';
import { parseCommand } from '../commandParser';
import { dispatchCommand } from '../commandDispatch';
import { usePoseStore } from '../../store/usePoseStore';
import { useCuelistStore } from '../../store/useCuelistStore';

/// Verrous C3 — la dispatch exécute les commandes parsées contre le
/// vivant : conversion track_id→obj_index obligatoire (doctrine
/// namespace), sélection pure → manipSelection (la même que le marquee),
/// erreurs en clair sans exécution partielle.

const run = async (input: string) => {
  const r = parseCommand(input);
  if (!r.ok) return { ok: false, echo: r.error };
  return dispatchCommand(r.command);
};

const calls = (cmd: string) => getInvokeCalls().filter((c) => c.cmd === cmd);

beforeEach(() => {
  resetStore();
  setInvokeResponse('pose_capture', { name: 'capture-1', positions: { 1: [0, 0, 0], 2: [1, 0, 0] }, description: '', created_at: 0 });
  setInvokeResponse('pose_snap', 2);
  setInvokeResponse('pose_goto', { movement_id: 'm', objects: 2, skipped: [] });
  setInvokeResponse('store_cue', {
    id: 'captured-new', name: 'x', moves: [], zones: [], object_channels: {},
    channel_modulations: [], manual_positions: {}, per_track_depths: [],
    active_move_ids: [], global_graph: null, signal_graph: null,
    macros: null, spatial_macros: null, osc_mappings: [],
  });
  usePoseStore.setState({ poses: [] });
  useGraphStore.setState({
    manualOscIds: [1, 2, 3, 4, 5],
    objectStates: { 0: 'track', 1: 'track', 2: 'track' },
    emittedPositions: { 0: [1, 2, 3], 1: [4, 5, 6], 2: [7, 8, 9] },
    manipSelection: new Set<number>(),
    moveSlots: [
      { id: 's1', oscIndex: 1, trackIds: [1] },
      { id: 's2', oscIndex: 2, trackIds: [2] },
    ],
  } as never);
  useCuelistStore.setState({
    cues: [
      { id: 'c1', name: 'Ouverture', cue_number: null },
      { id: 'c2', name: 'Ensemble', cue_number: null },
    ],
    armedCueId: null,
    currentCueIndex: 0,
  } as never);
});

describe('dispatchCommand — sélection pure', () => {
  it('trk 1+3 remplit manipSelection en obj_index', async () => {
    const r = await run('trk 1+3');
    expect(r.ok).toBe(true);
    expect([...useGraphStore.getState().manipSelection].sort()).toEqual([0, 2]);
    expect(r.echo).toMatch(/2/);
  });
  it('track hors patch — erreur, pas de sélection partielle', async () => {
    const r = await run('trk 1+99');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/99/);
    expect(useGraphStore.getState().manipSelection.size).toBe(0);
  });
});

describe('dispatchCommand — trk verbes', () => {
  it('trk 2 pos convertit track_id→obj_index', async () => {
    const r = await run('trk 2 pos 1 2 3');
    expect(r.ok).toBe(true);
    const c = calls('set_manual_position');
    expect(c).toHaveLength(1);
    expect(c[0].args).toMatchObject({ objectIndex: 1, position: [1, 2, 3] });
  });
  it('trk 1+3 park boucle sur les objets', async () => {
    const r = await run('trk 1+3 park');
    expect(r.ok).toBe(true);
    expect(calls('park_object').map((c) => c.args?.obj).sort()).toEqual([0, 2]);
  });
  it('pos nu utilise la manipSelection courante', async () => {
    useGraphStore.setState({ manipSelection: new Set([0, 1]) } as never);
    const r = await run('pos 5 5 5');
    expect(r.ok).toBe(true);
    expect(calls('set_manual_position')).toHaveLength(2);
  });
  it('verbe nu sans sélection — erreur en clair', async () => {
    const r = await run('park');
    expect(r.ok).toBe(false);
    expect(r.echo.toLowerCase()).toMatch(/selection/);
  });
  it('release groupe source-aware — manual→clear, park→unpark', async () => {
    useGraphStore.setState({ objectStates: { 0: 'manual', 1: 'park' } } as never);
    const r = await run('trk 1+2 release');
    expect(r.ok).toBe(true);
    expect(calls('clear_manual_position').map((c) => c.args?.objectIndex)).toEqual([0]);
    expect(calls('unpark_object').map((c) => c.args?.obj)).toEqual([1]);
  });
  it('origin — positions émises vers trackpos, skip rapporté', async () => {
    useGraphStore.setState({ emittedPositions: { 0: [1, 2, 3] } } as never);
    const r = await run('trk 1+2 origin');
    expect(r.ok).toBe(true);
    const c = calls('set_track_position');
    expect(c).toHaveLength(1);
    expect(c[0].args).toMatchObject({ track: 1 });
    expect(r.echo).toMatch(/1\/2/);
  });
  it('release en stase attention — libère avec null, pas -1', async () => {
    useGraphStore.setState({ objectStates: { 0: 'freeze' } } as never);
    const r = await run('trk 1 release');
    expect(r.ok).toBe(true);
    const c = calls('set_attention');
    expect(c).toHaveLength(1);
    expect(c[0].args?.obj).toBeNull();
  });
  it('attention exige exactement un objet', async () => {
    const r = await run('trk 1+2 attention');
    expect(r.ok).toBe(false);
    expect(r.echo.toLowerCase()).toMatch(/mono|single|one/);
  });
});

describe('dispatchCommand — cues', () => {
  it('cue 2 arm par position 1-based', async () => {
    const r = await run('cue 2 arm');
    expect(r.ok).toBe(true);
    expect(useCuelistStore.getState().armedCueId).toBe('c2');
  });
  it('cue 1 seul arme (sélection console)', async () => {
    const r = await run('cue 1');
    expect(r.ok).toBe(true);
    expect(useCuelistStore.getState().armedCueId).toBe('c1');
  });
  it('cue par nom entre guillemets', async () => {
    const r = await run('cue "Ensemble" arm');
    expect(r.ok).toBe(true);
    expect(useCuelistStore.getState().armedCueId).toBe('c2');
  });
  it('cue inconnue — erreur en clair', async () => {
    const r = await run('cue 9 arm');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/9/);
  });
});

describe('dispatchCommand — poses et globaux', () => {
  it('pose capture auto-nommée sur la sélection', async () => {
    useGraphStore.setState({ manipSelection: new Set([0, 1]) } as never);
    const r = await run('pose capture');
    expect(r.ok).toBe(true);
    expect(r.echo).toMatch(/capture-1/);
  });
  it('capture refusée par le backend — l\'écho ne ment pas', async () => {
    setInvokeResponse('pose_capture', new Error('Nothing to capture'));
    useGraphStore.setState({ manipSelection: new Set([0]) } as never);
    const r = await run('pose capture');
    expect(r.ok).toBe(false);
    expect(r.echo).not.toMatch(/captured/);
  });
  it('snap vérifie l\'existence puis rapporte le résultat réel', async () => {
    usePoseStore.setState({ poses: [{ name: 'mesh', positions: {}, description: '', created_at: 0 }] } as never);
    const r = await run('pose mesh snap');
    expect(r.ok).toBe(true);
  });
  it('pose inconnue — erreur', async () => {
    const r = await run('pose mesh snap');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/mesh/);
  });
  it('pose update invoque pose_update — écho véridique aux compteurs', async () => {
    usePoseStore.setState({ poses: [{ name: 'mesh', positions: { 1: [0, 0, 0] } }] } as never);
    setInvokeResponse('pose_update', { pose: { name: 'mesh', positions: { 1: [1, 0, 0] } }, updated: 3, kept: 1 });
    const r = await run('pose mesh update');
    expect(r.ok).toBe(true);
    expect(calls('pose_update')).toHaveLength(1);
    expect(r.echo).toMatch(/3/);
    expect(r.echo).toMatch(/1.*kept/);
  });
  it('pose duplicate invoque pose_save sous copy — écho nomme la copie', async () => {
    usePoseStore.setState({ poses: [{ name: 'mesh', positions: { 1: [0, 0, 0] } }] } as never);
    const r = await run('pose mesh duplicate');
    expect(r.ok).toBe(true);
    const c = calls('pose_save');
    expect(c).toHaveLength(1);
    expect(c[0].args?.pose?.name).toBe('mesh copy');
    expect(r.echo).toMatch(/mesh copy/);
  });
  it('pose delete invoque pose_delete — écho véridique', async () => {
    usePoseStore.setState({ poses: [{ name: 'mesh', positions: { 1: [0, 0, 0] } }] } as never);
    const r = await run('pose mesh delete');
    expect(r.ok).toBe(true);
    expect(calls('pose_delete')).toHaveLength(1);
    expect(r.echo).toMatch(/deleted 'mesh'/);
  });
  it('pose update sur pose inconnue — erreur honnête', async () => {
    const r = await run('pose ghost update');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/ghost/);
  });
  it('clear clear invoque release_all_held (la portée maximale — H1)', async () => {
    useGraphStore.setState({ objectStates: {}, zones: [], modulations: [], heldChannels: [] } as never);
    const r = await run('clear clear');
    expect(r.ok).toBe(true);
    expect(calls('release_all_held')).toHaveLength(1);
  });
  it('store invoque store_cue en mode held_only', async () => {
    const r = await run('store test-cue');
    expect(r.ok).toBe(true);
    const c = calls('store_cue');
    expect(c).toHaveLength(1);
    expect(c[0].args?.request?.held_only).toBe(true);
    expect(c[0].args?.request?.name).toBe('test-cue');
  });
  it('update invoque store_cue sans release', async () => {
    const r = await run('update');
    expect(r.ok).toBe(true);
    const c = calls('store_cue');
    expect(c).toHaveLength(1);
    expect(c[0].args?.request?.release).toBe(false);
  });
  it('slot 2 play trouve le slot par oscIndex', async () => {
    const r = await run('slot 2 play');
    expect(r.ok).toBe(true);
  });
  it('slot hors patch — erreur', async () => {
    const r = await run('slot 9 play');
    expect(r.ok).toBe(false);
  });
});

describe('dispatchCommand — clear scopé (H1)', () => {
  const seedHeld = () => {
    useGraphStore.setState({
      objectStates: { 0: 'manual', 1: 'track', 2: 'park', 3: 'manual', 4: 'track' },
      manipSelection: new Set([0, 1, 2]),
      zones: [
        { id: 'z1', name: 'sphere', held: true, objects: null },
      ],
      modulations: [
        { id: 'm1', name: 'vibrato', held: true, object: 0 },
        { id: 'm2', name: 'globalmod', held: true, object: null },
        { id: 'm3', name: 'hors-sélection', held: true, object: 3 },
      ],
      heldChannels: [[0, 'SPREAD'], [3, 'WIDTH']],
    } as never);
  };

  it('clear nu sans sélection — erreur qui enseigne le verbe doublé', async () => {
    const r = await run('clear');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/clear clear/);
    expect(calls('release_all_held')).toHaveLength(0);
  });

  it('clear scopé — positions, canaux et modulations DE LA SÉLECTION seulement', async () => {
    seedHeld();
    const r = await run('clear');
    expect(r.ok).toBe(true);
    // obj 0 (manual, dans la sélection) libéré — obj 3 (manual, hors) survit
    expect(calls('clear_manual_position').map((c) => c.args?.objectIndex)).toEqual([0]);
    // canal SPREAD de obj 0 libéré — WIDTH de obj 3 survit
    const rc = calls('release_channel');
    expect(rc).toHaveLength(1);
    expect(rc[0].args).toMatchObject({ objectIndex: 0, channel: 'SPREAD' });
    // modulation vibrato (object 0) libérée — global (null) et hors-sélection (3) survivent
    const rm = calls('release_modulation');
    expect(rm).toHaveLength(1);
    expect(rm[0].args?.id).toBe('m1');
    // zones JAMAIS scopées — pas d'objet, pas de sélection
    expect(calls('release_zone')).toHaveLength(0);
    expect(calls('release_all_held')).toHaveLength(0);
  });

  it('clear scopé — park survit même dans la sélection, l’écho le dit', async () => {
    seedHeld();
    const r = await run('clear');
    expect(calls('unpark_object')).toHaveLength(0);
    expect(r.echo).toMatch(/parked/);
  });

  it('clear scopé — rien de tenu dans la sélection : honnête', async () => {
    useGraphStore.setState({
      objectStates: { 0: 'track' }, manipSelection: new Set([0]),
      zones: [], modulations: [], heldChannels: [],
    } as never);
    const r = await run('clear');
    expect(r.ok).toBe(true);
    expect(r.echo).toMatch(/nothing held/);
  });

  it('clear clear — la portée maximale : positions globales, tout le tenu, stase attention', async () => {
    seedHeld();
    const r = await run('clear clear');
    expect(r.ok).toBe(true);
    expect(calls('clear_all_manual_positions')).toHaveLength(1);
    expect(calls('release_all_held')).toHaveLength(1);
    const att = calls('set_attention');
    expect(att).toHaveLength(1);
    expect(att[0].args?.obj).toBeNull();
    // park survit TOUJOURS — la version renforcée, sa raison d'être
    expect(calls('unpark_object')).toHaveLength(0);
    expect(r.echo).toMatch(/parked/);
  });
});

describe('dispatchCommand — entités zone/mod (H2)', () => {
  beforeEach(() => {
    useGraphStore.setState({
      zones: [
        { id: 'z1', name: 'sphere', held: true },
        { id: 'z2', name: 'zone sud', held: false },
      ],
      modulations: [
        { id: 'm1', name: 'vibrato', held: true },
        { id: 'm2', name: '', held: true },
      ],
    } as never);
  });

  it('zone <nom> release — résolution par nom vers l’id', async () => {
    const r = await run('zone sphere release');
    expect(r.ok).toBe(true);
    expect(calls('release_zone')).toHaveLength(1);
    expect(calls('release_zone')[0].args?.id).toBe('z1');
  });

  it('zone <index> release — 1-based, doctrine cue', async () => {
    const r = await run('zone 2 release');
    expect(r.ok).toBe(true);
    expect(calls('release_zone')[0].args?.id).toBe('z2');
  });

  it('zone nom quoté avec espaces', async () => {
    const r = await run('zone "zone sud" release');
    expect(r.ok).toBe(true);
    expect(calls('release_zone')[0].args?.id).toBe('z2');
  });

  it('zone inconnue — erreur en clair, rien n’exécute', async () => {
    const r = await run('zone nullepart release');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/nullepart/);
    expect(calls('release_zone')).toHaveLength(0);
  });

  it('zone index hors liste — erreur avec la taille réelle', async () => {
    const r = await run('zone 9 release');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/2/);
  });

  it('zone delete — destruction verbale explicite', async () => {
    const r = await run('zone sphere delete');
    expect(r.ok).toBe(true);
    expect(calls('remove_zone')[0].args?.id).toBe('z1');
  });

  it('mod release par nom', async () => {
    const r = await run('mod vibrato release');
    expect(r.ok).toBe(true);
    expect(calls('release_modulation')[0].args?.id).toBe('m1');
  });

  it('mod delete par index', async () => {
    const r = await run('mod 2 delete');
    expect(r.ok).toBe(true);
    expect(calls('remove_channel_modulation')[0].args?.id).toBe('m2');
  });
});

describe('dispatchCommand — polarité normalisée (H3)', () => {
  it('disarm désarme la cue armée', async () => {
    useCuelistStore.setState({ armedCueId: 'c1' } as never);
    const r = await run('disarm');
    expect(r.ok).toBe(true);
    expect(useCuelistStore.getState().armedCueId).toBeNull();
  });

  it('disarm sans rien d’armé — honnête', async () => {
    const r = await run('disarm');
    expect(r.ok).toBe(false);
    expect(r.echo).toMatch(/nothing armed/i);
  });

  it('attention nu — libère la stase (off déterministe)', async () => {
    const r = await run('attention');
    expect(r.ok).toBe(true);
    const att = calls('set_attention');
    expect(att).toHaveLength(1);
    expect(att[0].args?.obj).toBeNull();
  });

  it('soundcheck nu — toggle : arrêté → démarre', async () => {
    const { useSoundcheckStore } = await import('../../utils/liveActionsSpatial');
    useSoundcheckStore.setState({ running: false });
    const r = await run('soundcheck');
    expect(r.echo).toMatch(/start/i);
  });

  it('soundcheck nu — toggle : en cours → arrête', async () => {
    const { useSoundcheckStore } = await import('../../utils/liveActionsSpatial');
    useSoundcheckStore.setState({ running: true });
    const r = await run('soundcheck');
    expect(r.echo).toMatch(/stop/i);
  });

  it('soundcheck start/stop explicites intacts', async () => {
    const r = await run('soundcheck stop');
    expect(r.echo).toMatch(/stop/);
  });
});
