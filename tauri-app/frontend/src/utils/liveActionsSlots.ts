/// Slots busking — play/stop/solo/unsolo par slot, macros globales,
/// timecode chase/fps, arm OSC. Extrait de liveActions.ts.
import { useGraphStore } from '../store/useGraphStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { useScoreStore } from '../store/useScoreStore';
import { manualSpawnAdoptsClipInstances } from './scoreClipAdoption';
import { markFading } from '../store/slices/moveSlotsTypes';
import { toast } from './toast-helpers';
import { safeInvoke as invoke } from './tauri';
import {
  logAction, rec, disarmPending, routeDetached, nack, recallBusy,
} from './liveActionsShared';

/// Alias OSC → clés macros du store (tolérant aux variantes consoles).
const MACRO_KEYS: Record<string, string> = {
  speed: 'speed', scale: 'scale',
  shiftx: 'shiftX', shifty: 'shiftY', shiftz: 'shiftZ',
  shift_x: 'shiftX', shift_y: 'shiftY', shift_z: 'shiftZ',
  yaw: 'yaw', pitch: 'pitch', roll: 'roll',
  radius: 'radius_scale', radius_scale: 'radius_scale',
  height: 'height_offset', height_offset: 'height_offset',
};

/// Toggle play/stop du slot sélectionné (editingSlotId) — la sémantique
/// du raccourci Space, partagée par le menu Show de JEU. `from` trace la
/// source (keyboard/menu) pour le log d'actions.
export function doToggleSelectedSlot(from?: string): void {
  const gs = useGraphStore.getState();
  const slotId = gs.editingSlotId as string | null;
  if (!slotId) {
    toast.info('No move selected — click a move first');
    return;
  }
  const slot = gs.moveSlots?.find((s) => s.id === slotId);
  if (!slot) return;
  // Délégation aux chemins capturés — Space/menu écrivent dans la prise
  // comme tout autre geste opérateur. Stop avec fade (uniforme pads/OSC :
  // pas de clic spatial sur une coupure sèche).
  if (slot.movementId) {
    doSlotStopById(slotId, from);
  } else {
    doSlotById(slotId, from);
  }
}

/** /stagespace/macro <name> <v> — macro globale depuis le fil (fader console). */
export async function doMacro(name: string, v: number, from?: string) {
  if (routeDetached(`macro:${name}:${v}`)) return;
  logAction('doMacro', from);
  const key = MACRO_KEYS[name.toLowerCase()];
  if (!key) {
    nack(from, `unknown-macro: ${name}`);
    return;
  }
  const st = useGraphStore.getState();
  rec('doMacro', [v], { macro: key });
  st.setMacros({ [key]: v } as Record<string, number>);
  await st.pushMacrosToRuntime();
}

/** PARAMS-GESTES — le balayage d'un param de node dans la surface Jeu
 *  est un geste de performance : capté en courbe `param:<node>:<key>`
 *  dans le clip ouvert du slot édité (write-through), exécuté par le
 *  chemin lutherie existant (updateNodeData — la base garde la valeur
 *  finale, convention latch du design). La frontière est dessinée par
 *  l'appelant : seule la surface Jeu passe ici — l'Inspector Edit de
 *  l'atelier reste de la lutherie pure, jamais captée.
 *  Les valeurs non numériques (enums, chaînes) ne sont pas capturables
 *  dans une courbe {t,v} — exécutées mais pas écrites. */
export function doParamGesture(
  nodeId: string,
  key: string,
  value: string | number | boolean | number[] | undefined,
  params: Record<string, string | number | boolean | number[] | undefined>,
): void {
  const gs = useGraphStore.getState();
  const slotId = gs.editingSlotId as string | null;
  if (typeof value === 'number' && Number.isFinite(value) && slotId) {
    rec('doParamStream', [value], { slotId, paramKey: `param:${nodeId}:${key}` });
  }
  gs.updateNodeData(nodeId, { params: { ...params, [key]: value } });
}

/** Chemin STREAMING du geste macro — sliders des surfaces (Global
 *  Transform, toolbar viewer 3D). Même capture que doMacro mais sans
 *  log (un drag émet à 30-60Hz) ; le push runtime est débouncé ICI —
 *  la couche action possède le pacing, l'UI n'a plus à le porter.
 *  (Répare le bypass : les panneaux appelaient setMacros directement —
 *  même classe de trou que le GO-souris.) */
const macroPushTimer: { current: ReturnType<typeof setTimeout> | null } = { current: null };
export function doMacroStream(name: string, v: number) {
  const key = MACRO_KEYS[name.toLowerCase()];
  if (!key) return;
  const st = useGraphStore.getState();
  rec('doMacro', [v], { macro: key });
  st.setMacros({ [key]: v } as Record<string, number>);
  if (macroPushTimer.current) clearTimeout(macroPushTimer.current);
  macroPushTimer.current = setTimeout(() => {
    void useGraphStore.getState().pushMacrosToRuntime();
  }, 100);
}

/** /stagespace/timecode/chase <0|1> — chase TC on/off. */
export function doTcChase(on: boolean, from?: string) {
  if (routeDetached(`tcchase:${on ? 1 : 0}`)) return;
  logAction('doTcChase', from);
  useCuelistStore.getState().setTcChaseEnabled(on);
}

/** /stagespace/timecode/fps <n> — fps du format HH:MM:SS:FF. */
export async function doTcFps(fps: number, from?: string) {
  if (routeDetached(`tcfps:${fps}`)) return;
  logAction('doTcFps', from);
  await invoke('set_timecode_fps', { fps }).catch((e) => toast.error('TC fps failed: ' + e));
}

/** Arm/disarm OSC — dry-run pilotable depuis la console (set_osc_armed). */
export function doArm(armed: boolean, from?: string) {
  logAction('doArm', from);
  invoke('set_osc_armed', { armed }).catch((e) => toast.error('OSC arm failed: ' + e));
}

/** Play par ID — LE chemin opérateur unifié : pads souris, transport
 *  Jeu, Space, tables de l'atelier, délégation OSC. Toute l'intention
 *  « jouer ce slot » transite ici : gardes (fenêtre détachée, recall en
 *  cours), désarmement des pendus, capture rehearsal, log. Avant, les
 *  surfaces appelaient `playSlot` nu — le recorder était sourd à la
 *  souris et un tir pendant un recall produisait un move orphelin.
 *  (Les chemins SYSTÈME — lecture score, cues, recall — continuent
 *  d'appeler le store directement : ils ne sont pas le geste opérateur
 *  et ne doivent jamais écrire dans la prise.) */
export function doSlotById(slotId: string, from?: string) {
  if (routeDetached(`slotid:${slotId}`)) return;
  logAction('doSlot', from);
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) {
    nack(from, `not-found: slot id '${slotId}'`);
    return void toast.warning('Slot not found');
  }
  // Un slot tiré pendant un recall serait tué par la désactivation du
  // recall — rejet explicite plutôt qu'un tir orphelin.
  if (recallBusy(from)) return;
  disarmPending();
  // rec après les gardes — une action nackée n'écrit pas dans la prise.
  // Slot preview : audition sans sortie OSC — rien n'a sonné dans le
  // show, la prise ne doit pas raconter un move qui n'a jamais existé.
  if (!slot.isPreview) rec('doSlot', [slot.oscIndex], { slotId: slot.id });
  void gs.playSlot(slot.id);
  // Adoption réciproque — le tir manuel supplante les instances clip du
  // même slot en jeu (console = override) ; la boucle les reprendra au
  // passage suivant, le document est inchangé. Les instances sont déjà
  // listées dans movements — pas besoin d'attendre le spawn.
  if (!slot.isPreview) {
    manualSpawnAdoptsClipInstances({
      slotId: slot.id,
      movements: gs.movements,
      clips: useScoreStore.getState().clips,
      stopMovementWithFade: gs.stopMovementWithFade,
      markFading,
    });
  }
}

/** Stop par id — miroir de doSlotById, fade du slot. `hard` = coupure
 *  sèche (feedback instantané des auditions d'atelier) — la capture est
 *  identique, seule l'exécution diffère. */
export function doSlotStopById(slotId: string, from?: string, opts?: { hard?: boolean }) {
  if (routeDetached(`slotstopid:${slotId}`)) return;
  logAction('doSlotStop', from);
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) {
    nack(from, `not-found: slot id '${slotId}'`);
    return void toast.warning('Slot not found');
  }
  // Un stop pendant un recall peut tuer un move que le recall vient de
  // respawner — même garde que doSlot.
  if (recallBusy(from)) return;
  rec('doSlotStop', [slot.oscIndex], { slotId: slot.id });
  if (slot.movementId) {
    disarmPending();
    if (opts?.hard) void gs.stopSlot(slot.id);
    else void gs.stopSlotWithFade(slot.id, slot.fadeOut ?? 1);
  }
}

/** /stagespace/slot <n> — joue le slot n (index 1-based, busking). */
export function doSlot(n: number, from?: string) {
  // La résolution oscIndex→id se fait ICI, dans la fenêtre principale —
  // la fenêtre détachée forward l'oscIndex brut (son store peut être
  // stale) ; le forwarding par id reste pour les surfaces déjà en id.
  if (routeDetached(`slot:${n}`)) return;
  const slot = useGraphStore.getState().moveSlots.find((s) => s.oscIndex === n);
  if (!slot) {
    nack(from, `not-found: slot '${n}'`);
    return void toast.warning(`Slot '${n}' not found`);
  }
  doSlotById(slot.id, from);
}

/** /stagespace/slot/stop <n> — coupe le slot n avec son fade_out. */
export function doSlotStop(n: number, from?: string) {
  if (routeDetached(`slotstop:${n}`)) return;
  const slot = useGraphStore.getState().moveSlots.find((s) => s.oscIndex === n);
  if (!slot) {
    nack(from, `not-found: slot '${n}'`);
    return void toast.warning(`Slot '${n}' not found`);
  }
  doSlotStopById(slot.id, from);
}

/** /stagespace/solo <n> — coupe les autres slots puis joue n. */
/// Ids des slots à restaurer après le dernier solo (vide = pas de solo actif).
/// Vit dans le slice (soloSavedIds) — pas un module-level caché.
export function getSoloRestoreIds(): string[] {
  return useGraphStore.getState().soloSavedIds;
}

export function doSolo(n: number, from?: string) {
  if (routeDetached(`solo:${n}`)) return;
  logAction('doSolo', from);
  const gs = useGraphStore.getState();
  // Un n hors oscIndex = not-found, jamais le slot n-1 (mauvais objet tiré).
  const target = gs.moveSlots.find((s) => s.oscIndex === n);
  if (!target) {
    nack(from, `not-found: slot '${n}'`);
    return void toast.warning(`Slot '${n}' not found`);
  }
  if (recallBusy(from)) return;
  disarmPending();
  // Sauvegarde des autres slots jouants — un solo n'est jamais une
  // fin en soi, l'opérateur voudra souvent revenir au mix d'avant.
  const saved = gs.moveSlots.filter((s) => s.id !== target.id && s.movementId).map((s) => s.id);
  rec('doSolo', [n], { slotId: target.id, slotIds: saved });
  useGraphStore.setState({ soloSavedIds: saved });
  for (const s of gs.moveSlots) {
    if (s.id !== target.id && s.movementId) void gs.stopSlotWithFade(s.id, s.fadeOut ?? 1);
  }
  void gs.playSlot(target.id);
}

/** /stagespace/unsolo — rejoue les slots stoppés par le dernier solo. */
export function doUnsolo(from?: string) {
  if (routeDetached('unsolo')) return;
  logAction('doUnsolo', from);
  // Un recall vient peut-être de tuer ces moves — rejouer maintenant
  // ressusciterait des slots que la cue voulait morts.
  if (recallBusy(from)) return;
  disarmPending();
  const gs = useGraphStore.getState();
  const ids = gs.soloSavedIds;
  rec('doUnsolo', [], { slotIds: ids });
  useGraphStore.setState({ soloSavedIds: [] });
  for (const id of ids) {
    const slot = gs.moveSlots.find((s) => s.id === id);
    if (slot && !slot.movementId) void gs.playSlot(id);
  }
}
