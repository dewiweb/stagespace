/// Positions & spatial — positions manuelles OSC, soundcheck, throw,
/// compression spatiale, attention, gestes, positions d'origine,
/// park/unpark. Extrait de liveActions.ts.
import { useGraphStore } from '../store/useGraphStore';
import { usePoseStore } from '../store/usePoseStore';
import { toast } from './toast-helpers';
import { safeInvoke as invoke, silentCatch } from './tauri';
import { logAction, rec } from './liveActionsShared';
import type { ChannelModulation } from '../types/generated/ChannelModulation';

/** /stagespace/position <obj> <x> <y> <z> — position manuelle par OSC
 *  (reprise opérateur sans drag 3D). */
export function doSetPosition(obj: number, x: number, y: number, z: number) {
  logAction('doSetPosition');
  // Ref capturée en track_id — identité persistante de l'objet, pas
  // l'index éphémère du patch courant.
  const tid = useGraphStore.getState().manualOscIds[obj];
  rec('doSetPosition', [obj, x, y, z], tid !== undefined ? { positions: { [tid]: [x, y, z] } } : undefined);
  invoke('set_manual_position', { objectIndex: obj, position: [x, y, z] })
    .catch((e) => toast.error('Set position failed: ' + e));
}

/** Chemin STREAMING du geste position — le drag 3D continu. Même capture
 *  que doSetPosition (même nom d'entrée → même write-through/courbes)
 *  mais SANS log : un drag émet à 30Hz, le show log est pour les actions
 *  discrètes. Le throttle IPC reste à la charge de l'appelant (le spine
 *  le fait déjà — keyed par objet). L'état frontend du store est mis à
 *  jour ici aussi — l'appelant ne garde que le feedback mesh immédiat. */
export function doPositionStream(obj: number, x: number, y: number, z: number) {
  const gs = useGraphStore.getState();
  const tid = gs.manualOscIds[obj];
  rec('doSetPosition', [obj, x, y, z], tid !== undefined ? { positions: { [tid]: [x, y, z] } } : undefined);
  gs.setManualPosition(obj, [x, y, z]);
  invoke('set_manual_position', { objectIndex: obj, position: [x, y, z] })
    .catch((e) => console.error('Position stream failed:', e));
}

/** /stagespace/position/clear <obj> — retire la position manuelle. */
export function doClearPosition(obj: number) {
  logAction('doClearPosition');
  const tid = useGraphStore.getState().manualOscIds[obj];
  rec('doClearPosition', [obj], { trackId: tid ?? null });
  invoke('clear_manual_position', { objectIndex: obj }).catch(silentCatch);
}

/// Formes canoniques `from_str` du playback (score/curves.rs) — la clé
/// écrite dans la courbe doit parser côté Rust à la relecture.
const MOD_SRC_KEY: Record<ChannelModulation['source'], string> = {
  Speed: 'speed',
  Acceleration: 'accel',
  Jerk: 'jerk',
  AngularSpeed: 'angvel',
};

/// Clé de courbe d'une règle de modulation — `mod:<src>><ch>[@<obj>][#<n>]`
/// — sémantique et stable à travers les réinstallations de table
/// (contrairement à l'index positionnel) ; `#n` départage les règles
/// qui partagent le même triplet (occurrence dans l'ordre de la table
/// COURANTE — la même à l'écriture et à la relecture tant que la table
/// est stable, limite documentée du format playback).
export function modulationCurveKey(m: ChannelModulation): string {
  let key = `mod:${MOD_SRC_KEY[m.source]}>${m.channel.toLowerCase()}`;
  if (m.object !== null) key += `@${m.object}`;
  const table = useGraphStore.getState().modulations;
  let seen = 0;
  for (const r of table) {
    if (r.id === m.id) break;
    if (r.source === m.source && r.channel === m.channel && r.object === m.object) seen++;
  }
  if (seen > 0) key += `#${seen}`;
  return key;
}

/** Capture d'une édition live de modulation (ModulationInspector — le
 *  runtime push reste affaire de l'inspector, le geste performance est
 *  capté ICI). Diff des champs automatisables — scale/offset/min/max
 *  sont les seuls que le playback `update_modulation` sache rejouer ;
 *  l'identité (name/source/channel/object) est de la lutherie — elle
 *  re-clé la règle, elle n'a pas de sens comme automation. min/max
 *  null = borne retirée, inexprimable dans une courbe {t,v} — non capté
 *  (limite documentée). */
export function doModulationEdit(before: ChannelModulation, after: ChannelModulation): void {
  const key = modulationCurveKey(after);
  for (const f of ['scale', 'offset', 'min', 'max'] as const) {
    const av = after[f];
    if (av === before[f]) continue;
    if (av === null || !Number.isFinite(av)) continue;
    rec('doModulationEdit', [av], { modKey: `${key}:${f}` });
  }
}

/** /stagespace/position/clearall — retire toutes les positions manuelles. */
export function doClearAllPositions() {
  logAction('doClearAllPositions');
  invoke('clear_all_manual_positions').catch(silentCatch);
}

/** /stagespace/soundcheck [start|stop|next|prev] — ping séquentiel par
 *  track : position repère (front-center) 1.5 s puis retour à la base.
 *  Identification spatiale en repère — state machine côté frontend,
 *  le canal `position` existant fait le reste. */
const SOUNDCHECK_PING_MS = 1500;
const soundcheckState: { running: boolean; idx: number; pinged: number | null; timer: ReturnType<typeof setTimeout> | null } = {
  running: false,
  idx: 0,
  pinged: null,
  timer: null,
};
/// État observable publié — la machine reste module-locale mais l'UI
/// (menu Show, toggle) doit pouvoir refléter running/pinged (audit U2).
export const useSoundcheckStore = create<{ running: boolean; pinged: number | null }>(() => ({ running: false, pinged: null }));
function publishSoundcheck() {
  useSoundcheckStore.setState({ running: soundcheckState.running, pinged: soundcheckState.pinged });
}

function soundcheckPing(tracks: number[]) {
  const s = soundcheckState;
  if (s.idx < 0 || s.idx >= tracks.length) {
    doSoundcheck('stop');
    return;
  }
  const obj = tracks[s.idx];
  s.pinged = obj;
  publishSoundcheck();
  // Sauvegarde la position manuelle existante — le ping ne doit jamais
  // détruire une reprise opérateur (C2, vérité backend).
  invoke<[number, number, number] | null>('get_manual_position', { obj }).then((prev) => {
    doSetPosition(obj, 0, -2, 0); // repère front-center
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (prev) doSetPosition(obj, prev[0], prev[1], prev[2]);
      else doClearPosition(obj);
      s.pinged = null;
      publishSoundcheck();
      s.idx += 1;
      if (s.running && s.idx < tracks.length) soundcheckPing(tracks);
      else doSoundcheck('stop');
    }, SOUNDCHECK_PING_MS);
  }).catch(() => {
    // Fallback : comportement historique si le getter échoue.
    doSetPosition(obj, 0, -2, 0);
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      doClearPosition(obj);
      s.pinged = null;
      publishSoundcheck();
      s.idx += 1;
      if (s.running && s.idx < tracks.length) soundcheckPing(tracks);
      else doSoundcheck('stop');
    }, SOUNDCHECK_PING_MS);
  });
}

export function doSoundcheck(action?: string) {
  logAction('doSoundcheck');
  const s = soundcheckState;
  // doSetPosition attend obj_index (position dans osc_ids), pas le
  // track_id — on itère les indices de la liste, pas les ids.
  const tracks = useGraphStore.getState().manualOscIds.map((_, i) => i);
  if (action === 'stop') {
    s.running = false;
    publishSoundcheck();
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    // Ne nettoie que le ping courant — jamais les positions manuelles
    // de l'opérateur.
    if (s.pinged != null) doClearPosition(s.pinged);
    s.pinged = null;
    return;
  }
  if (action === 'next' || action === 'prev') {
    s.running = true;
  publishSoundcheck();
    publishSoundcheck();
    s.idx = Math.max(0, Math.min(tracks.length - 1, s.idx + (action === 'next' ? 1 : -1)));
    soundcheckPing(tracks);
    return;
  }
  // start (défaut)
  s.running = true;
  publishSoundcheck();
  s.idx = 0;
  soundcheckPing(tracks);
}

/** /stagespace/throw <obj> <vx> <vy> <vz> — grab & throw : lance l'objet
 *  avec une vélocité initiale, amortissement balistique au repos. */
export function doThrow(obj: number, vx: number, vy: number, vz: number, from?: string) {
  logAction('doThrow', from);
  const tid = useGraphStore.getState().manualOscIds[obj];
  rec('doThrow', [obj, vx, vy, vz], { trackId: tid ?? null, vel: [vx, vy, vz] });
  invoke('throw_object', { obj, vel: [vx, vy, vz] })
    .catch((e) => toast.error('Throw failed: ' + e));
}

/** /stagespace/spatial <k> — dynamique spatiale : compresseur spatial
 *  global (k<1 resserre le champ, k>1 l'étend). Geste live busking. */
/// k spatial courant — toutes les sources (slider strip, menu, OSC
/// /stagespace/spatial) passent par doSpatial : le tracker ici couvre
/// tous les chemins sans backend getter (audit U15 — le slider mentait
/// après tout changement OSC externe).
import { create } from 'zustand';
export const useSpatialKStore = create<{ k: number }>(() => ({ k: 1 }));
export function doSpatial(k: number, from?: string) {
  logAction('doSpatial', from);
  rec('doSpatial', [k], { macro: 'spatial' });
  useSpatialKStore.setState({ k });
  invoke('set_spatial_compression', { k })
    .catch((e) => toast.error('Spatial compression failed: ' + e));
}

/** /stagespace/attention <obj>|clear — fige les autres objets (change
 *  blindness : un seul bouge) / libère la stase. */
export function doAttention(obj: number | null, from?: string) {
  logAction('doAttention', from);
  const tid = obj === null ? null : (useGraphStore.getState().manualOscIds[obj] ?? null);
  rec('doAttention', [obj ?? -1], { trackId: tid });
  invoke('set_attention', { obj })
    .catch((e) => toast.error('Attention failed: ' + e));
}

/** /stagespace/gesture <name> [strength] — explode/converge/orbit/front
 *  en une commande : vélocité calculée par objet (balistique thrown). */
export function doGesture(name: string, strength: number, from?: string) {
  logAction('doGesture', from);
  rec('doGesture', [strength], { macro: name, strength });
  invoke('set_gesture', { name, strength })
    .catch((e) => toast.error('Gesture failed: ' + e));
}

/** /stagespace/trackpos <track> <x> <y> <z> — position d'origine d'une
 *  track (là où panic renvoie, base Barycenter — .hol par OSC).
 *  Setter unitaire : un set par track ne doit pas effacer les autres
 *  origines (set_track_positions remplace toute la map). */
export function doSetTrackPosition(track: number, x: number, y: number, z: number) {
  logAction('doSetTrackPosition');
  rec('doSetTrackPosition', [track, x, y, z]);
  invoke('set_track_position', { track, position: [x, y, z] })
    .then(() => {
      // La pose virtuelle `origins` se reconstruit live côté backend —
      // mais le store ne la re-query pas de lui-même : sans ce refresh
      // ciblé, la row du panneau poses (visible simultanément au canvas
      // dans l'atelier) reste stale jusqu'au remontage (mesuré acte 20 :
      // « 4/5 tracks » affiché pour 6 réelles). Même pattern que
      // refreshParkFeedback — import dynamique anti-cycle.
      void import('../store/usePoseStore').then((m) => m.usePoseStore.getState().refreshPoses());
    })
    .catch((e) => toast.error('Set track position failed: ' + e));
}

/** Rafraîchissement ciblé post park/unpark — sinon inspect bar, badges P
 *  et compteur PARKED montrent l'état périmé jusqu'au prochain poll 1.5Hz
 *  (contradiction visible action↔affichage en live, MEN-05). Le backend a
 *  déjà appliqué la mutation quand l'invoke resolve : ce refresh ramène la
 *  vérité en ~ms au lieu d'attendre le tick — pas de patch spéculatif. */
function refreshParkFeedback() {
  void useGraphStore.getState().refreshObjectStates();
  invoke<number[]>('get_parked_objects')
    .then((parked) => {
      if (parked != null) {
        void import('../store/useShowStatusStore').then((m) =>
          m.useShowStatusStore.setState({ parked }),
        );
      }
    })
    .catch(() => {});
}

/** Park un objet : ses canaux échappent aux recalls de cues. */
export function doPark(obj: number, from?: string) {
  logAction('doPark', from);
  const tid = useGraphStore.getState().manualOscIds[obj];
  rec('doPark', [obj], { trackId: tid ?? null });
  invoke('park_object', { obj })
    .then(() => refreshParkFeedback())
    .catch((e) => toast.error('Park failed: ' + e));
}

export function doUnpark(obj: number, from?: string) {
  logAction('doUnpark', from);
  const tid = useGraphStore.getState().manualOscIds[obj];
  rec('doUnpark', [obj], { trackId: tid ?? null });
  invoke('unpark_object', { obj })
    .then(() => refreshParkFeedback())
    .catch((e) => toast.error('Unpark failed: ' + e));
}

/** /stagespace/pose/capture <name> [track…] — capture les positions live
 *  dans la pose nommée (upsert). tracks vide/absent = toutes connues. */
export async function doPoseCapture(name: string, tracks?: number[], from?: string) {
  logAction('doPoseCapture', from);
  return usePoseStore.getState().capturePose(name, tracks);
}

/** /stagespace/pose/snap <name> — rappel instantané : positions manuelles
 *  pour les tracks de la pose (partiel — les autres ne bougent pas). */
export async function doPoseSnap(name: string, from?: string) {
  logAction('doPoseSnap', from);
  // Ref d'enregistrement : la tape rehearsal capture les positions
  // résolues (track_id-keyed, même shape que les clips `positions`) —
  // le replay ne dépend pas de l'existence future de la pose.
  const pose = usePoseStore.getState().poses.find((p) => p.name === name);
  if (pose) rec('doPoseSnap', [], { positions: pose.positions });
  return usePoseStore.getState().snapPose(name);
}

/// Courbes d'easing du poseramp backend — vocabulaire standard Penner.
/// `smooth` (défaut) = smoothstep vélocité nulle aux deux bouts ;
/// `overshoot` dépasse la cible en cours de rampe (arrivée élastique).
export const POSE_EASINGS = [
  'smooth',
  'linear',
  'ease_in',
  'ease_out',
  'ease_in_out',
  'expo_in',
  'expo_out',
  'overshoot',
] as const;
export type PoseEasing = (typeof POSE_EASINGS)[number];

/** /stagespace/pose/goto <name> [duration] — rampe animée vers la pose
 *  (oneshot + hold : la cible est tenue exactement, enchaînable). */
export async function doPoseGoto(name: string, duration?: number, easing?: string, from?: string) {
  logAction('doPoseGoto', from);
  return usePoseStore.getState().gotoPose(name, duration, easing);
}

/** /stagespace/pose/morph <from> <to> [duration] — morph animé A → B :
 *  départ depuis la pose A (fallback live hors de A), distribution = B. */
export function doPoseMorph(fromPose: string, toPose: string, duration?: number, easing?: string, from?: string) {
  logAction('doPoseMorph', from);
  void usePoseStore.getState().morphPose(fromPose, toPose, duration, easing);
}
