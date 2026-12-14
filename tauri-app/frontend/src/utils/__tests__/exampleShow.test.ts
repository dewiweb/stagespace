import { describe, it, expect, beforeEach } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// Import ?raw (vite/client) — pas de node:fs/__dirname, absents du tsconfig.
import rawHfg from '../../../../../examples/full-feature-show.hfg?raw';
import { isValidConnection, getInputPorts } from '../connectionRules';
import type { NodeType } from '../../store/useGraphStore';
import {
  useGraphStore,
  getInvokeCalls,
  resetStore,
  setInvokeResponse,
} from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useGlobalGraphStore } from '../../store/useGlobalGraphStore';
import type { Node, Edge } from '@xyflow/react';

/// Charge examples/full-feature-show.hfg (repo root) et vérifie que le show
/// est chargeable : enveloppe v2, graphes valides (règles de connexion,
/// ports, arité), cohérence slots/tracks/cues.
const raw = JSON.parse(rawHfg);

const nodeType = (n: Node) => (n.data as { type?: NodeType }).type as NodeType;

function validateGraph(label: string, nodes: Node[], edges: Edge[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const usedInputs = new Map<string, Set<string>>();
  for (const e of edges) {
    const src = byId.get(e.source);
    const dst = byId.get(e.target);
    expect(src, `${label}: edge ${e.id} source missing`).toBeDefined();
    expect(dst, `${label}: edge ${e.id} target missing`).toBeDefined();
    const from = nodeType(src!);
    const to = nodeType(dst!);
    expect(isValidConnection(from, to), `${label}: ${from} -> ${to}`).toBe(true);
    const th = e.targetHandle ?? 'in';
    expect(getInputPorts(to).map((p) => p.name), `${label}: port ${th} on ${to}`).toContain(th);
    const used = usedInputs.get(e.target) ?? new Set<string>();
    expect(used.has(th), `${label}: ${to}.${th} fed twice`).toBe(false);
    used.add(th);
    usedInputs.set(e.target, used);
  }
}

const VALID_CHANNELS = new Set(['gain', 'spread', 'distance', 'presence', 'yaw', 'aperture', 'lfe']);

describe('examples/full-feature-show.hfg', () => {
  it('is a v2 show envelope', () => {
    expect(raw.format).toBe('stagespace-show');
    expect(raw.version).toBe(2);
    expect(Array.isArray(raw.nodes)).toBe(true);
    expect(Array.isArray(raw.edges)).toBe(true);
  });

  it('top-level graph is valid', () => {
    validateGraph('edited', raw.nodes, raw.edges);
  });

  it('global graph is valid (source + Output, global-only nodes)', () => {
    const types = raw.globalGraph.nodes.map(nodeType);
    expect(types.some((t: NodeType) => ['Input', 'Merge', 'MoveRef'].includes(t))).toBe(true);
    expect(types).toContain('Output');
    validateGraph('global', raw.globalGraph.nodes, raw.globalGraph.edges);
  });

  it('every slot has a valid graph and n_objects == trackIds.length', () => {
    for (const slot of raw.slots) {
      expect(slot.movementId).toBeNull();
      const g = slot.graphJson;
      expect(g, `${slot.id}: missing graphJson`).toBeTruthy();
      validateGraph(slot.id, g.nodes, g.edges);
      const objects = g.nodes.find((n: Node) => nodeType(n) === 'Objects');
      expect(objects).toBeDefined();
      expect(objects.data.params.n_objects).toBe(slot.trackIds.length);
    }
  });

  it('setlist references existing slots only', () => {
    const ids = new Set(raw.slots.map((s: { id: string }) => s.id));
    for (const so of raw.setlistOrder) expect(ids.has(so)).toBe(true);
    expect(ids.has(raw.editingSlotId)).toBe(true);
  });

  it('cues have consistent moves (shared tracks allowed — merge resolves)', () => {
    for (const cue of raw.cues) {
      expect(cue.moves.length).toBeGreaterThan(0);
      const used = new Set<number>();
      let overlap = 0;
      for (const mv of cue.moves) {
        expect(mv.track_indices.length).toBe(mv.osc_ids.length);
        validateGraph(`${cue.id}/${mv.id}`, mv.graph_json.nodes, mv.graph_json.edges);
        for (const ti of mv.track_indices) {
          if (used.has(ti)) overlap++;
          used.add(ti);
        }
      }
      // Seul le cue Superposition partage volontairement des tracks
      // (test de la résolution de conflit du MergeRuntime).
      if (cue.id !== 'cue-superposition') expect(overlap, `${cue.id}`).toBe(0);
    }
  });

  it('tracks are self-consistent without a .hol project', () => {
    expect(raw.tracks.holProject).toBeNull();
    expect(raw.tracks.manualOscIds.length).toBeGreaterThan(0);
    for (const key of Object.keys(raw.tracks.manualPositions)) {
      const idx = Number(key);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(raw.tracks.manualOscIds.length);
    }
    const ids = new Set(raw.tracks.manualOscIds);
    for (const t of raw.tracks.selectedTrackIds) expect(ids.has(t)).toBe(true);
    for (const slot of raw.slots) {
      for (const t of slot.trackIds) expect(ids.has(t), `${slot.id}: track ${t}`).toBe(true);
    }
  });

  it('spatial FX uses only known channels', () => {
    for (const z of raw.spatialFx.zones) {
      expect(z.channels && Object.keys(z.channels).length).toBeGreaterThan(0);
      for (const ch of Object.keys(z.channels)) {
        expect(VALID_CHANNELS.has(ch), `zone channel '${ch}'`).toBe(true);
      }
      expect(['sphere', 'box']).toContain(z.shape.shape);
    }
    for (const m of raw.spatialFx.modulations) {
      expect(['Speed', 'Acceleration', 'Jerk', 'AngularSpeed']).toContain(m.source);
      expect(m.channel.length).toBeGreaterThan(0);
    }
    for (const [obj, channels] of Object.entries(raw.spatialFx.objectChannels)) {
      expect(Number(obj)).toBeLessThan(raw.tracks.manualOscIds.length);
      for (const ch of Object.keys(channels as object)) {
        expect(VALID_CHANNELS.has(ch), `object channel '${ch}'`).toBe(true);
      }
    }
  });
});

it('demo sections cover the full surface — poses, score, signal graph, venue', () => {
    // Poses — le PoseRamp du slot gallery référence 'cluster' : la pose
    // doit exister dans le fichier (sinon la rampe se résout en échec).
    const poseNames = raw.poses.map((p: { name: string }) => p.name);
    for (const required of ['grille', 'front', 'cluster', 'ascension']) {
      expect(poseNames).toContain(required);
    }
    for (const p of raw.poses) {
      for (const pos of Object.values(p.positions)) {
        expect(pos).toHaveLength(3);
      }
    }
    // Le slot PoseRamp cible une pose existante — interdépendance gardée.
    const poseramp = raw.slots.find((s: { id: string }) => s.id === 'slot-g-poseramp');
    const prNodes = poseramp.graphJson.nodes;
    const prEngine = prNodes.find((n: Node) => nodeType(n) === 'PoseRamp');
    expect(prEngine.data.params.to).toBe('pose:cluster');

    // Score — la partition de démo bouclée traverse les capacités :
    // clips slots, événements gestuels, poses, OSC-out, markers, courbes.
    expect(raw.score.durationMs).toBe(90000);
    expect(raw.score.loopStartMs).toBe(0);
    expect(raw.score.loopEndMs).toBe(90000);
    expect(raw.score.clips.length).toBeGreaterThanOrEqual(20);
    const refs = raw.score.clips.map((c: { ref: { type: string } }) => c.ref.type);
    for (const kind of ['slot', 'gesture', 'pose', 'throw', 'osc', 'attention', 'manualClear']) {
      expect(refs, `event ${kind}`).toContain(kind);
    }
    // Les refs slot pointent des slots existants.
    const slotIds = new Set(raw.slots.map((s: { id: string }) => s.id));
    for (const c of raw.score.clips) {
      if (c.ref.type === 'slot') expect(slotIds.has(c.ref.slotId)).toBe(true);
    }
    expect(raw.score.markers.length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(raw.score.globalFxCurves)).toContain('radius_scale');
    expect(Object.keys(raw.score.modulationCurves)).toContain('energy');
    // Canon poly-temporel — un curseur additionnel persisté.
    expect(raw.score.cursors.length).toBeGreaterThanOrEqual(1);
    // Lane mutée pédagogique + mode stacked démontré.
    expect(raw.score.laneStates['obj-8']?.muted).toBe(true);
    expect(raw.score.laneStates['obj-1']?.mode).toBe('stacked');

    // Signal graph global — LFO→yaw + écoute de la courbe score energy.
    const sigTypes = raw.signalGraph.nodes.map(nodeType);
    expect(sigTypes).toContain('SignalLfo');
    expect(sigTypes).toContain('SignalOsc');
    expect(sigTypes).toContain('SignalOut');
    validateGraph('signal', raw.signalGraph.nodes, raw.signalGraph.edges);

    // Venue de référence persistée.
    expect(raw.referenceVenue.width).toBeGreaterThan(0);

    // Continuous semantics — les slots chaînage/suivi/pose sont présents
    // avec leurs flags (docs continuous-semantics).
    type CsSlot = { id: string; endMode?: string; loopMode?: string; anchorMode?: string; anchorTarget?: number; anchorPose?: string };
    const byId = new Map<string, CsSlot>((raw.slots as CsSlot[]).map((s) => [s.id, s]));
    expect(byId.get('slot-cs-travel-hold')?.endMode).toBe('hold');
    expect(byId.get('slot-cs-travel-hold')?.loopMode).toBe('oneshot');
    expect(byId.get('slot-cs-orbit-current')?.anchorMode).toBe('current');
    expect(byId.get('slot-cs-follow-me')?.anchorMode).toBe('follow');
    expect(byId.get('slot-cs-follow-me')?.anchorTarget).toBe(1);
    expect(byId.get('slot-cs-pose-start')?.anchorMode).toBe('pose');
    expect(byId.get('slot-cs-pose-start')?.anchorPose).toBe('ascension');

    // Physics stateful — jamais backward/ping_pong (validation backend :
    // re-simulation depuis t=0 à chaque éval inverse — erreur de compile).
    const STATEFUL = new Set(['Pendulum', 'Bouncing', 'Spring', 'Avoidance', 'Swarm']);
    for (const slot of raw.slots) {
      const types = slot.graphJson.nodes.map((n: Node) => nodeType(n));
      if (types.some((t: NodeType) => STATEFUL.has(t))) {
        expect(slot.direction, `${slot.id} stateful direction`).toBe('forward');
      }
    }
  });

// ─── End-to-end : le fichier réel passe par loadGraphFromFile (invoke mocké) ───

describe('loadGraphFromFile — full-feature-show.hfg', () => {
  beforeEach(() => {
    resetStore();
    setInvokeResponse('load_graph_from_file', raw);
    // Le mock résout `undefined` par défaut — les list_* FX doivent renvoyer
    // des valeurs pour que refreshSpatialFx ne lise pas `.zones` sur undefined.
    setInvokeResponse('list_zones', []);
    setInvokeResponse('list_channel_modulations', []);
    setInvokeResponse('list_spatial_channels', {});
    setInvokeResponse('osc_list_mappings', []);
  });

  it('restores the whole show without errors', async () => {
    await useGraphStore.getState().loadGraphFromFile('/tmp/full-feature-show.hfg');
    const s = useGraphStore.getState();

    // Slots + setlist + édition
    expect(s.moveSlots.map((sl: { id: string }) => sl.id)).toEqual(raw.setlistOrder);
    expect(s.editingSlotId).toBe('slot-orbit');
    expect(s.nodes.length).toBeGreaterThan(0);

    // F5 — le slot édité est projeté dans le move editor : l'Inspector
    // titre le vrai nom du slot (pas « Untitled move ») et les write-
    // through partent des vraies valeurs du slot, pas du move par défaut.
    const { useMoveEditorStore } = await import('../../store/useMoveEditorStore');
    const projected = useMoveEditorStore.getState().current;
    const orbit = s.moveSlots.find((sl) => sl.id === 'slot-orbit');
    expect(projected?.name).toBe(orbit?.name);

    // Tracks manuelles
    expect(s.manualOscIds).toEqual(raw.tracks.manualOscIds);
    expect(Array.from(s.selectedTrackIds as Set<number>)).toEqual(raw.tracks.selectedTrackIds);

    // Cues restaurées
    expect(useCuelistStore.getState().cues.map((c) => c.id)).toEqual(raw.cues.map((c: { id: string }) => c.id));

    // Graphe global restauré + pushé au backend
    expect(useGlobalGraphStore.getState().nodes.length).toBe(raw.globalGraph.nodes.length);

    // Config OSC poussée
    const oscPush = getInvokeCalls().find((c) => c.cmd === 'set_osc_output');
    expect(oscPush?.args?.address).toBe('127.0.0.1');
    expect(oscPush?.args?.profile).toBe('holophonix');

    // Spatial FX replayés : clear + zones + modulations + channels + smoothing.
    // Le show régénéré (A1.4) est natif Z2 : les 2 zones à effets et les 4
    // modulations vivent dans la collection — aucune migration n'a lieu.
    expect(getInvokeCalls().some((c) => c.cmd === 'clear_zones')).toBe(true);
    expect(getInvokeCalls().filter((c) => c.cmd === 'add_zone')).toHaveLength(4);
    expect(getInvokeCalls().filter((c) => c.cmd === 'add_channel_modulation')).toHaveLength(5);
    // La 4e modulation : speed→spread scale 0.12, canonisée dans la collection.
    const demoMod = getInvokeCalls()
      .filter((c) => c.cmd === 'add_channel_modulation')
      .find((c) => c.args?.params?.name === 'speed→spread démo');
    expect(demoMod).toBeDefined();
    expect(demoMod?.args?.params?.source).toBe('speed');
    expect(demoMod?.args?.params?.channel).toBe('spread');
    expect(demoMod?.args?.params?.scale).toBe(0.12);
    // Zones à effets (jalon 1.0.0 champs de force) : le vortex inertiel
    // niveau 2 et le vent niveau 1 sont replayés avec leurs effets.
    const vortexZone = getInvokeCalls()
      .filter((c) => c.cmd === 'add_zone')
      .find((c) => c.args?.params?.effect?.kind === 'vortex_inertial');
    expect(vortexZone).toBeDefined();
    const windZone = getInvokeCalls()
      .filter((c) => c.cmd === 'add_zone')
      .find((c) => c.args?.params?.effect?.kind === 'wind');
    expect(windZone).toBeDefined();
    // Le fichier porté ne contient plus aucun node Zone/Velocity — ni dans
    // le graphe global ni dans les copies des cues (Z2 — sinon l'extraction
    // backend dupliquerait les effets de la collection).
    const restoredTypes = useGlobalGraphStore.getState().nodes.map((n) => (n.data as { type?: string }).type);
    expect(restoredTypes).not.toContain('Zone');
    expect(restoredTypes).not.toContain('Velocity');
    for (const cue of useCuelistStore.getState().cues) {
      const gg = cue.global_graph as { nodes?: { data?: { type?: string } }[] } | null;
      const types = (gg?.nodes ?? []).map((n) => n.data?.type);
      expect(types).not.toContain('Zone');
      expect(types).not.toContain('Velocity');
    }
    // Modulation par-objet (object: 2 → Jerk→Gain) présente dans le replay
    const objMod = getInvokeCalls()
      .filter((c) => c.cmd === 'add_channel_modulation')
      .find((c) => c.args?.params?.object_index === 2);
    expect(objMod?.args?.params?.source).toBe('jerk');
    expect(getInvokeCalls().filter((c) => c.cmd === 'set_spatial_channel')).toHaveLength(2);
    expect(getInvokeCalls().some((c) => c.cmd === 'set_kinematic_smoothing')).toBe(true);

    // OSC IN mappings replayés (macro, channel wildcard, position, handler)
    expect(getInvokeCalls().some((c) => c.cmd === 'osc_clear_mappings')).toBe(true);
    expect(getInvokeCalls().filter((c) => c.cmd === 'osc_add_mapping')).toHaveLength(4);

    // Macros globales
    expect(s.macros.radius_scale).toBe(1);
  });

  it('replayed zones carry valid backend params', async () => {
    await useGraphStore.getState().loadGraphFromFile('/tmp/full-feature-show.hfg');
    const zoneCalls = getInvokeCalls().filter((c) => c.cmd === 'add_zone');
    const sphere = zoneCalls[0].args?.params;
    expect(sphere.shape).toBe('sphere');
    expect(sphere.channels).toEqual({ spread: 1 });
    const box = zoneCalls[1].args?.params;
    expect(box.shape).toBe('box');
    expect(box.channels).toEqual({ gain: -3 });
  });
});

describe('Z2 load-migration — legacy show avec nodes Zone/Velocity', () => {
  beforeEach(() => {
    resetStore();
    setInvokeResponse('list_zones', []);
    setInvokeResponse('list_channel_modulations', []);
    setInvokeResponse('list_spatial_channels', {});
    setInvokeResponse('osc_list_mappings', []);
  });

  it('migre les nodes vers la collection, dédupliqués entre graphe et copies de cues', async () => {
    const zoneNode = {
      id: 'zone-n1', type: 'custom', position: { x: 0, y: 0 },
      data: { type: 'Zone', label: 'Zone', params: { shape: 'sphere', center: [1, 2, 3], radius: 2, channels: { gain: 0.5 } } },
    };
    const outNode = { id: 'out', type: 'custom', position: { x: 0, y: 0 }, data: { type: 'Output', label: 'Output', params: {} } };
    const legacy = JSON.parse(JSON.stringify(raw));
    legacy.globalGraph = {
      nodes: [zoneNode, outNode],
      edges: [{ id: 'e1', source: 'zone-n1', target: 'out' }],
    };
    legacy.cues = [{
      id: 'cue-legacy', cue_number: '1', name: 'legacy', mode: 'Full', scope: {},
      pre_wait: 0, follow: null, timecode: null,
      global_graph: { nodes: [zoneNode, outNode], edges: [{ id: 'e1', source: 'zone-n1', target: 'out' }] },
    }];
    legacy.spatialFx = { zones: [], modulations: [], objectChannels: {} };
    setInvokeResponse('load_graph_from_file', legacy);
    await useGraphStore.getState().loadGraphFromFile('/tmp/legacy.hfg');
    // Une seule zone migrée malgré les deux copies (graphe + cue).
    expect(getInvokeCalls().filter((c) => c.cmd === 'add_zone')).toHaveLength(1);
    const z = getInvokeCalls().find((c) => c.cmd === 'add_zone')?.args?.params;
    expect(z.shape).toBe('sphere');
    expect(z.a).toEqual([1, 2, 3]);
    expect(z.channels).toEqual({ gain: 0.5 });
    expect(z.name).toBe('zone-n1');
    // Graphes nettoyés — global ET copie de cue.
    expect(useGlobalGraphStore.getState().nodes.map((n) => (n.data as { type?: string }).type)).not.toContain('Zone');
    const cueGraph = useCuelistStore.getState().cues[0]?.global_graph as { nodes?: { data?: { type?: string } }[] } | null;
    expect((cueGraph?.nodes ?? []).map((n) => n.data?.type)).not.toContain('Zone');
  });
});

// ─── Non-drift : l'artefact EST ce que le générateur produit ───────────────
// Le .hfg est un artefact généré (scripts/generate-example-show.ts). Cette
// vérification relance le générateur et compare byte-à-byte : toute édition
// directe du fichier — ou tout oubli de régénération après édition du
// générateur — échoue ici. C'est le verrou qui manquait : l'artefact avait
// déjà dérivé une fois (slot_id des moves de cues, ajouté hors générateur).
describe('artefact reproductible — pas de drift générateur ↔ fichier', () => {
  it(
    'npm run generate:example régénère le fichier byte-à-byte à l\'identique',
    () => {
      // vitest tourne avec cwd = racine frontend — examples/ est deux étages au-dessus.
      const frontendRoot = process.cwd();
      const showPath = join(frontendRoot, '..', '..', 'examples', 'full-feature-show.hfg');
      const before = readFileSync(showPath, 'utf8');
      execSync('npx vite-node scripts/generate-example-show.ts', {
        cwd: frontendRoot,
        stdio: 'pipe',
        timeout: 55000,
      });
      const after = readFileSync(showPath, 'utf8');
      expect(
        after === before,
        'le .hfg a dérivé du générateur — éditer scripts/generate-example-show.ts puis régénérer, jamais le fichier à la main',
      ).toBe(true);
    },
    60000,
  );
});
