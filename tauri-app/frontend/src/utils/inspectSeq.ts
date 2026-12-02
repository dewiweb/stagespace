/// Récence des gestes d'inspection — la doctrine de superposition de
/// l'inspector : le DERNIER geste délibéré de l'opérateur (clic zone dans
/// FX, clic move dans Moves, cue armée dans Cues) gagne l'inspector ;
/// fermer le contexte supérieur fait refaire surface l'inférieur, sans
/// jamais détruire l'état d'édition sous-jacent.
///
/// Un compteur monotone partagé entre les stores (cuelist et graph sont
/// deux zustand distincts) : chaque geste prend un numéro unique, la
/// comparaison cross-store est un simple tri numérique.
let seq = 0;
export function nextInspectSeq(): number {
  seq += 1;
  return seq;
}

export type InspectContextKind = 'zone' | 'modulation' | 'channel' | 'cue' | 'pose' | 'slot';

/// Choix du contexte de l'inspector parmi les contextes ACTIFS, par
/// récence de geste. À numéro nul égal (état restauré, aucun geste cette
/// session), la priorité fixe zone > cue > slot préserve les surfaces
/// d'édition. Le slot en dessous de tout ne gagne que s'il est le seul
/// actif — le move editor reste le sol de l'inspector.
export function pickInspectorContext(input: {
  editingZoneId: string | null;
  editingModulationId: string | null;
  editingChannelObj: number | null;
  armedCueId: string | null;
  editingSlotId: string | null;
  selectedPoseName: string | null;
  zoneSeq: number;
  modulationSeq: number;
  channelSeq: number;
  cueSeq: number;
  poseSeq: number;
  slotSeq: number;
}): InspectContextKind | null {
  const active: Array<{ k: InspectContextKind; seq: number; pri: number }> = [];
  if (input.editingZoneId) active.push({ k: 'zone', seq: input.zoneSeq, pri: 5 });
  if (input.editingModulationId) active.push({ k: 'modulation', seq: input.modulationSeq, pri: 4 });
  if (input.editingChannelObj !== null) active.push({ k: 'channel', seq: input.channelSeq, pri: 4 });
  if (input.armedCueId) active.push({ k: 'cue', seq: input.cueSeq, pri: 3 });
  if (input.selectedPoseName) active.push({ k: 'pose', seq: input.poseSeq, pri: 2 });
  if (input.editingSlotId) active.push({ k: 'slot', seq: input.slotSeq, pri: 1 });
  if (active.length === 0) return null;
  active.sort((a, b) => b.seq - a.seq || b.pri - a.pri);
  return active[0].k;
}
