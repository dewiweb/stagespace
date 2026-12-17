/// Adoption — la sémantique qui rend le write-through musical en boucle :
/// « un même slot ne pilote jamais deux fois le même objet — la nouvelle
/// instance adopte ». Sans elle, une instance clip et une instance
/// manuelle du même slot se battent pour les mêmes objets (doublage,
/// flam, bouillie croissante à chaque passage de boucle).
///
/// Deux directions symétriques, une seule règle :
///  - la nouvelle instance CLIP supplante l'instance manuelle vivante —
///    c'est le handover du write-through : le clip fraîchement écrit
///    spawn avec offset phase-aligné (scheduler `Ev::Fire` à cheval),
///    la passation est seamless pour un moteur déterministe ;
///  - le nouveau tir MANUEL supplante les instances clip — la console
///    est l'override (doctrine du design) ; la boucle reprendra le
///    move au passage suivant, le document n'a pas changé.
///
/// v1 frontend, réactive (cadence du refresh movements) — une adoption
/// atomique au spawn serait backend, promotion ultérieure. Fonctions
/// pures injectées : le test n'a pas besoin des stores.
import type { MovementInfo } from '../types/generated/MovementInfo';

/// Fade de passation — assez long pour masquer la divergence des moteurs
/// non déterministes, assez court pour rester une prise de relais.
const ADOPTION_FADE_S = 0.4;

interface SlotLike {
  id: string;
  movementId: string | null;
}
interface ClipLike {
  id: string;
  ref: { type: string; slotId?: string };
}

/// Moves clip déjà adoptés — pas de double tir entre deux polls (le fade
/// est en vol, le move manuel n'a pas encore disparu de la liste).
const adoptedManuals = new Set<string>();

export function resetAdoptionTracking(): void {
  adoptedManuals.clear();
}

/// Résout le clipId d'un move score — `sc-<clip>` / `sc~<clip>` avec
/// suffixe `-<cycle>` possible (repeat / itération). Le matching par
/// préfixe sur les clips du document est sûr : les ids sont des uids.
function resolveClipId(moveId: string, clips: ClipLike[]): string | null {
  const body = moveId.startsWith('sc-') ? moveId.slice(3)
    : moveId.startsWith('sc~') ? moveId.slice(3)
    : null;
  if (body === null) return null;
  for (const c of clips) {
    if (body === c.id || body.startsWith(`${c.id}-`)) return c.id;
  }
  return null;
}

export const isClipInstanceMove = (moveId: string): boolean =>
  moveId.startsWith('sc-') || moveId.startsWith('sc~');

/// Direction forward — à chaque reconciliation des movements : toute
/// instance clip dont le slot a une instance manuelle vivante la fade out.
/// `fadingMoveIds` discrimine les voix mourantes : une instance clip en
/// fade-out reste dans list_active_moves jusqu'à la fin de son fade —
/// sans la discrimination elle adopterait le tir manuel qui vient de la
/// supplanter (course mort-née mesurée en acte 14 : l'override console
/// ne survivait que par artefact de timing d'activation). Une voix
/// mourante n'a pas d'autorité — seule une instance clip fraîche adopte.
export function clipInstancesAdoptManuals(deps: {
  movements: MovementInfo[];
  clips: ClipLike[];
  moveSlots: SlotLike[];
  stopMovementWithFade: (movementId: string, fade: number) => Promise<void>;
  fadingMoveIds?: ReadonlySet<string>;
}): void {
  const { movements, clips, moveSlots, stopMovementWithFade, fadingMoveIds } = deps;
  // Purge du tracking — les ids disparus de la liste ne doivent pas
  // bloquer une adoption future du même slot rejoué plus tard.
  const activeIds = new Set(movements.map((m) => m.id));
  for (const id of [...adoptedManuals]) {
    if (!activeIds.has(id)) adoptedManuals.delete(id);
  }
  for (const m of movements) {
    if (!isClipInstanceMove(m.id)) continue;
    if (fadingMoveIds?.has(m.id)) continue;
    const clipId = resolveClipId(m.id, clips);
    if (!clipId) continue;
    const clip = clips.find((c) => c.id === clipId);
    if (!clip || clip.ref.type !== 'slot' || !clip.ref.slotId) continue;
    const slot = moveSlots.find((s) => s.id === clip.ref.slotId);
    if (!slot?.movementId) continue;
    if (adoptedManuals.has(slot.movementId)) continue;
    adoptedManuals.add(slot.movementId);
    void stopMovementWithFade(slot.movementId, ADOPTION_FADE_S).catch(() => {});
  }
}

/// Direction reverse — les ids des instances clip d'un slot donné,
/// pour que le tir manuel les supplante.
export function clipInstancesOfSlot(
  slotId: string,
  movements: MovementInfo[],
  clips: ClipLike[],
): string[] {
  const out: string[] = [];
  for (const m of movements) {
    if (!isClipInstanceMove(m.id)) continue;
    const clipId = resolveClipId(m.id, clips);
    if (!clipId) continue;
    const clip = clips.find((c) => c.id === clipId);
    if (clip?.ref.type === 'slot' && clip.ref.slotId === slotId) out.push(m.id);
  }
  return out;
}

/// Quels slots le score joue EN CE MOMENT — la lecture pad (E7) :
/// une instance clip active (sc-/sc~) signifie que la partition pilote
/// le contenu du slot, même si le slot n'a plus d'instance manuelle.
/// Sans cette dérivation le pad s'éteint à l'adoption — alors que la
/// musique continue, passée du geste à la partition. La présence du
/// move dans la liste suffit : un fade-out en cours joue encore.
export function scoreDrivenSlotIds(
  movements: MovementInfo[],
  clips: ClipLike[],
): Set<string> {
  const out = new Set<string>();
  for (const m of movements) {
    if (!isClipInstanceMove(m.id)) continue;
    const clipId = resolveClipId(m.id, clips);
    if (!clipId) continue;
    const clip = clips.find((c) => c.id === clipId);
    if (clip?.ref.type === 'slot' && clip.ref.slotId) out.add(clip.ref.slotId);
  }
  return out;
}

/// Le tir manuel supplante les instances clip du slot — appelé depuis le
/// chemin opérateur unifié (doSlotById) au moment du spawn.
export function manualSpawnAdoptsClipInstances(deps: {
  slotId: string;
  movements: MovementInfo[];
  clips: ClipLike[];
  stopMovementWithFade: (movementId: string, fade: number) => Promise<void>;
  /// Marquage des victimes — elles restent visibles du runtime pendant
  /// leur fade ; sans identité « mourante » la direction forward ne
  /// peut pas les discriminer des instances fraîches.
  markFading?: (movementId: string, fade: number) => void;
}): void {
  const { slotId, movements, clips, stopMovementWithFade, markFading } = deps;
  for (const moveId of clipInstancesOfSlot(slotId, movements, clips)) {
    markFading?.(moveId, ADOPTION_FADE_S);
    void stopMovementWithFade(moveId, ADOPTION_FADE_S).catch(() => {});
  }
}
