/// Score timeline (S2/S3 — docs/score-sequencer.md) — le document du
/// séquenceur : lanes par OBJET + clips (références vers slots/cues/
/// markers). Document state → enveloppe .hfg + dirty tracking ;
/// transport state (playing/cursorMs) → runtime, poussé par les
/// events `score-timeline` du backend.
///
/// LES LANES SONT LES OBJETS : une lane par `track_id` patché +
/// quatre lanes globales épinglées (conductor/globalfx/spatialfx/
/// modulation). Elles sont dérivées de la config (pas des
/// entités persistées) — le doc ne stocke que leurs overrides
/// (`laneStates`) et la couverture de chaque clip (`trackIds`).
import { create } from 'zustand';
import { toast } from '../utils/toast-helpers';
import { useSessionStore } from './useSessionStore';
import { useRecorderStore } from './useRecorderStore';
import { safeInvoke as invoke, silentCatch } from '../utils/tauri';
import { markScoreKnown } from '../utils/showSyncState';
import { safeParseStoredJson, safeSetItem } from '../utils/safeStorage';
import type { Zone } from '../types/generated/Zone';
import type { ChannelModulation } from '../types/generated/ChannelModulation';

/// Identifiants de lanes — `obj-<trackId>` par objet patché + deux
/// pseudo-lanes globales reprenant la taxonomie des graphes de
/// l'Atelier : `globalfx` (macros globales du merge — la couche
/// transform du graphe global + markers stop/panic) et `modulation`
/// (valeurs nommées injectées dans la map OSC — source `SignalOsc`
/// des graphs de modulation, le score agit comme un contrôleur).
export const GLOBALFX_LANE = 'globalfx';
export const MODULATION_LANE = 'modulation';
/// Lane de surcouche « spatial FX » — périmètre de l'onglet FX de
/// l'Atelier porté en timeline : clips `postGraph`/`zones`/`chanMods`
/// (la structure : pipeline post-process, tables de contraintes et de
/// règles cinématiques manuelles) + courbes scalaires (`ksmooth`,
/// `zone:<i>:<field>`, `mod:<key>:<field>`) qui réécrivent la
/// DÉFINITION des contraintes — l'influence reste évaluée par le merge.
export const SPATIALFX_LANE = 'spatialfx';
/// Lane du chef d'orchestre — événements-barrières (cue recall,
/// stopAll, panic) : transitions d'état globales, pas du contenu
/// composable (design §Cues on the timeline). Même id côté backend.

/// Toute valeur ms destinée au wire backend est un `u64` serde — un
/// float JSON (`4533.33`) fait échouer la désérialisation de TOUTE la
/// commande (R4 — « invalid type: floating point, expected u64 »). Le
/// document du score ne manipule donc que des ms entières : arrondi à
/// chaque mutation (positions pixel→ms fractionnaires par nature) +
/// arrondi défensif à la résolution wire pour les docs legacy.
export const wireMs = (v: number): number => Math.max(0, Math.round(v));

/// Keyframes arrondis — défense wire pour les docs legacy (le curve
/// editor arrondit déjà à l'édition interactive).
const roundCurveKfs = (curves: Record<string, { t: number; v: number }[]> | undefined) =>
  Object.fromEntries(Object.entries(curves ?? {}).map(([p, kfs]) => [p, kfs.map((k) => ({ ...k, t: wireMs(k.t) }))]));

/// Wire des automations OSC — même conversion de temps que les autres
/// scopes (ms entiers), typage et cible passés tels quels.
const oscCurvesWire = (curves: ScoreDoc['oscCurves']) =>
  Object.fromEntries(
    Object.entries(curves ?? {}).map(([addr, lane]) => [
      addr,
      {
        ...(lane.target ? { target: lane.target } : {}),
        // snake_case comme tout le wire imbriqué (scoreResolve) — serde
        // ignore silencieusement les clés inconnues : un camelCase ici
        // retombait au typage float par défaut sans jamais protester.
        value_type: lane.valueType,
        keyframes: lane.keyframes.map((k) => ({ ...k, t: wireMs(k.t) })),
      },
    ]),
  );

export const CONDUCTOR_LANE = 'conductor';
/// Lane OSC-OUT — le score orchestre le show entier : clips portant
/// un message OSC arbitraire (lumières, vidéo, consoles externes)
/// émis au tir — cible explicite ou la sortie OSC du show.
export const OSC_LANE = 'osc';
/// Lanes globales épinglées en tête de timeline (ordre d'affichage).
export const GLOBAL_LANES = [CONDUCTOR_LANE, OSC_LANE, GLOBALFX_LANE, SPATIALFX_LANE, MODULATION_LANE] as const;
export const laneIdOf = (trackId: number) => `obj-${trackId}`;

/// Comportement d'une lane en chevauchement de clips (docs/score-
/// sequencer.md §Surface) : `exclusive` = last-wins console (un move
/// score à la fois par lane), `stacked` = les clips simultanés
/// jouent ensemble, leurs sorties se composent dans le merge.
export type ScoreLaneMode = 'exclusive' | 'stacked';

/// Overrides persistés d'une lane — clé `obj-<trackId>` ou id de lane
/// globale (`conductor`/`globalfx`/`spatialfx`/`modulation`).
/// Une lane n'a une entrée que si mutée ou en mode non-défaut.
export interface ScoreLaneState {
  muted?: boolean;
  /// `exclusive` par défaut quand absent.
  mode?: ScoreLaneMode;
}

/// Référence d'un clip — JAMAIS un snapshot : le document pointe vers
/// le slot/cue vivant (édité → le clip rejoue la version courante).
/// `positions`, `modGraph` et `postGraph` sont les exceptions
/// matérialisées (issues du flatten de cue — pas d'entité vivante
/// correspondante) : le clip PORTE sa donnée (positions en track_id,
/// graphe signal / graphe global post-process sérialisés).
export type ScoreClipRef =
  | { type: 'slot'; slotId: string }
  | { type: 'cue'; cueId: string }
  | { type: 'stopAll' }
  | { type: 'panic' }
  | { type: 'positions'; positions: Record<number, [number, number, number]> }
  | { type: 'modGraph'; graph: { nodes: unknown[]; edges: unknown[] } }
  | { type: 'postGraph'; graph: { nodes: unknown[]; edges: unknown[] } }
  /// Tables MANUELLES du spatial FX (clip-porteur sur la lane
  /// spatialfx — la moitié déclarative des nodes Zone/Velocity vit
  /// dans `postGraph`) : règles cinématiques et zones, installées
  /// clear+set au tir — même sémantique que le recall de cue.
  | { type: 'chanMods'; modulations: ChannelModulation[] }
  | { type: 'zones'; zones: Zone[] }
  | ScoreEventRef;

/// Événements gestuels/contrôle — lane CONDUCTOR, one-shot comme
  /// stopAll/panic (mêmes chemins que les commandes OSC
  /// `/stagespace/*`). Les cibles (park/unpark/throw/manualClear/
  /// attention) = la COUVERTURE du clip (`trackIds`) : `undefined` =
  /// tous les objets patchés (suivi live), liste explicite = ces
  /// objets. `gesture` est global (tous les objets émis).
  /// - `gesture` : impulsion balistique globale (explode/converge/
  ///   orbit/front), `strength` = vélocité initiale (défaut OSC : 3).
  /// - `park` / `unpark` : fige / relâche (couverture vide → clear).
  /// - `throw` : lance balistique `vel` (m/s) sur les objets couverts.
  /// - `manualClear` : relâche les positions manuelles (vide = tout).
  /// - `attention` : stase — tout fige SAUF le 1er objet couvert ;
  ///   couverture vide = release.
export type ScoreEventRef =
  | { type: 'gesture'; name: 'explode' | 'converge' | 'orbit' | 'front'; strength: number }
  | { type: 'throw'; vel: [number, number, number] }
  | { type: 'park' }
  | { type: 'unpark' }
  | { type: 'manualClear' }
  | { type: 'attention' }
  /// OSC-out — message arbitraire émis au tir (lane `osc` : lumières,
  /// vidéo, consoles externes). `addr` = adresse OSC ; `target` =
  /// "host:port" explicite, vide/absent = la sortie OSC du show ;
  /// `args` = mini-langage : `42` int, `1.5` float, `"texte"`/bare =
  /// string, `true`/`false` = bool.
  | { type: 'osc'; addr: string; target?: string; args: string }
  /// Actions live — le score « appuie sur le bouton » de l'opérateur :
  /// dispatchées au frontend via l'event `score-live-action` vers les
  /// mêmes do* que le show-control OSC (pas de chemin backend direct).
  /// `soundcheck` : sonde cyclique par objet.
  | { type: 'soundcheck'; action: 'start' | 'stop' | 'next' | 'prev' }
  /// `solo`/`unsolo` : busking — solo coupe les autres slots jouants
  /// puis joue le slot `n` (oscIndex), unsolo rejoue les sauvegardés.
  | { type: 'solo'; n: number }
  | { type: 'unsolo' }
  /// `view` : bascule la surface opérateur.
  | { type: 'view'; surface: 'atelier' | 'conduite' | 'jeu' | 'score' }
  /// `cueArm`/`cueGo` : modèle console — arme sans tirer / GO sur
  /// l'armée (ou la suivante). `cueArm` référence `cueId` comme un clip
  /// `cue`, résolu en `cue_number` à la résolution.
  | { type: 'cueArm'; cueId: string }
  | { type: 'cueGo' }
  /// Pose — rappel d'un preset de positions nommé (design poses §6.7) :
  /// `snap` instantané (écritures manuelles), `goto` rampe animée vers
  /// la pose, `morph` rampe `fromPose` → `name`. Référentiel : la pose
  /// est résolue au fire avec son contenu courant. `duration` en
  /// secondes (goto/morph), `easing` linear/ease_in/ease_out/smooth.
  | { type: 'pose'; name: string; mode: 'snap' | 'goto' | 'morph'; fromPose?: string; duration?: number; easing?: string };

export interface ScoreClipDoc {
  id: string;
  /// Couverture — les track-objets pilotés par ce clip (= les lanes
  /// sur lesquelles il se rend en copie liée). Slot : `undefined` =
  /// suit `slot.trackIds` en live (réassignation Atelier reflétée) ;
  /// une liste = assignation explicite gelée (sous-ensemble ou
  /// extension du slot, comme dans l'Atelier). Cue : blast radius
  /// dérivé du snapshot (info visuelle — le recall reste global ;
  /// undefined = suivi en live aussi). Marker : vide.
  trackIds?: number[];
  startMs: number;
  /// Slots : fin auto (désactivation). Absent = le move tourne jusqu'au
  /// stop suivant/panic (clip "ouvert").
  durationMs?: number;
  /// Tuile du clip — copies liées du move : le clip tire à
  /// start + k·repeatEveryMs jusqu'à la fin de sa fenêtre (durationMs
  /// requise). COMPORTEMENT PAR DÉFAUT du score pour les moves
  /// `loop_mode='loop'` : insérés avec repeat = la période du cycle,
  /// étendre le clip ajoute des copies. Chaque copie est un nouveau
  /// spawn (ré-articulation — distinct du loop interne qui jouerait
  /// sa trajectoire en continu sur un seul spawn).
  repeatEveryMs?: number;
  /// Fades clip-local (modèle DAW — le clip instance possède ses
  /// articulations). `undefined` = hérite les fades du slot
  /// (animation.fade_in/fade_out). fade_out joue EN TAIL après la fin
  /// du clip (EndMove à end_ms, le move s'éteint pendant son fade).
  fadeInMs?: number;
  fadeOutMs?: number;
  /// Courbes clip-scoped (S3 — docs/score-sequencer.md) :
  /// `paramId` → keyframes `{t, v}` avec `t` = ms relatif au début du
  /// clip. Écrites en live sur les macros PER-MOVE du worker spawné
  /// (scope PerMove — valeur absolue, base = seed du slot). Params :
  /// speed, scale, yaw/pitch/roll, offset_x/y/z (= shift_*).
  curves?: Record<string, ScoreKeyframe[]>;
  ref: ScoreClipRef;
}

/// Interpolation d'un segment de courbe — définie sur le keyframe
/// (segment [ce point → suivant)). 'linear' = défaut (rétrocompatible),
/// 'step' maintient la valeur, 'smooth' = smoothstep ease in/out.
/// Miroir de `ScoreInterp` côté backend (commands/score/types.rs).
export type ScoreInterp = 'linear' | 'step' | 'smooth' | 'bezier';

/// Un point d'une courbe : `t` en ms (relatif au début du clip pour
/// les courbes clip-scoped, absolu partition pour les courbes de
/// lanes) + valeur du paramètre.
export interface ScoreKeyframe {
  t: number;
  v: number;
  interp?: ScoreInterp;
  /// Poignées bezier [dt_ms, dv] — offsets relatifs au point.
  /// tin : entrante (dt ≤ 0), tout : sortante (dt ≥ 0).
  tin?: [number, number];
  tout?: [number, number];
}

/// Cible d'une courbe — clip ou lane, pour la pile undo.
export type CurveTarget =
  | { kind: 'clip'; clipId: string; paramId: string }
  | { kind: 'lane'; laneId: string; paramId: string };

/// Lanes occupées par un clip — slot : ses objets ; cue/stopAll/panic
/// (barrières d'état globales) : la lane conductor — leur couverture
/// `trackIds` reste sur le clip pour le blast radius visuel. Un clip
/// objet à couverture vide se rend sur la lane globalfx : le contenu
/// global/non-assigné reste visible.
/// Lanes occupées par un clip — slot : ses objets ; cue/stopAll/panic
/// (barrières d'état globales) : la lane conductor — leur couverture
/// `trackIds` reste sur le clip pour le blast radius visuel. Un clip
/// objet à couverture vide se rend sur la lane globalfx : le contenu
/// global/non-assigné reste visible. `eff` = couverture effective
/// (résolue — les clips en mode "suit l'entité" n'ont pas de trackIds
/// gelés ; voir effectiveTrackIds dans scoreResolve).
export const clipLaneIds = (c: ScoreClipDoc, eff: number[] = c.trackIds ?? []): string[] => {
  switch (c.ref.type) {
    case 'slot':
    case 'positions':
      return eff.length ? eff.map(laneIdOf) : [GLOBALFX_LANE];
    case 'modGraph':
      return [MODULATION_LANE];
    case 'postGraph':
    case 'chanMods':
    case 'zones':
      // Pipeline post-process + tables de contraintes/règles — la
      // surcouche « spatial FX » (périmètre de l'onglet FX d'Atelier).
      return [SPATIALFX_LANE];
    case 'osc':
      return [OSC_LANE];
    default:
      return [CONDUCTOR_LANE];
  }
};

/// Sous-piste d'automation OSC — une adresse keyframée + son typage
/// d'émission + sa cible éventuelle (défaut : destination OSC du show).
export interface OscAutoLaneDoc {
  target?: string;
  valueType: 'float' | 'int' | 'bool';
  /// Plage d'édition de la courbe — purement éditoriale (l'émission
  /// n'est jamais clampée, le clamp vit dans l'éditeur). Absent =
  /// défaut par type : float/bool 0–1, int 0–255. Cas d'usage : un
  /// volume en dB -60–+12, une fréquence 20–20000.
  min?: number;
  max?: number;
  keyframes: ScoreKeyframe[];
}

export interface ScoreDoc {
  /// Overrides des lanes dérivées (`obj-<trackId>`/lanes globales → état).
  laneStates?: Record<string, ScoreLaneState>;
  clips: ScoreClipDoc[];
  durationMs: number;
  /// Courbes GLOBALFX (S3) — keyframes en temps ABSOLU de partition,
  /// écrites sur les macros GLOBALES du merge (mêmes chemins que
  /// /stagespace/macro). Affectent l'ensemble du core.
  globalFxCurves?: Record<string, ScoreKeyframe[]>;
  /// Courbes MODULATION (S3) — temps absolu, injectées comme valeurs
  /// nommées dans la map des valeurs OSC : lues par les `SignalOsc`
  /// des graphs de modulation (globale + per-move — même espace
  /// d'adresses). Clé = le nom/adresse (ex. `/score/energy`).
  modulationCurves?: Record<string, ScoreKeyframe[]>;
  /// Courbes des lanes OBJET — temps absolu, `laneId (obj-<trackId>) →
  /// param → keyframes` : `depth` + les canaux SpatialChannel (gain,
  /// spread, distance, presence, yaw, aperture, lfe). Écrites en live
  /// sur les tables runtime du merge (`set_track_depth` /
  /// `set_object_channel`) — la lane mutée est skippée à la résolution.
  objectCurves?: Record<string, Record<string, ScoreKeyframe[]>>;
  /// Courbes SPATIALFX — temps absolu : `ksmooth` (lissage
  /// cinématique global), `zone:<i>:<field>` (falloff/strength/enabled
  /// — index positionnel dans la table courante), `mod:<src>><ch>[@<obj>]
  /// [#<n>]:<field>` (scale/offset/min/max de la n-ième règle matchant
  /// la clé). Les courbes réécrivent la définition des contraintes —
  /// jamais l'influence positionnelle (calculée par le merge).
  spatialFxCurves?: Record<string, ScoreKeyframe[]>;
  /// Automations de la lane OSC — temps absolu, `adresse → sous-piste`.
  /// Chaque sous-piste est une courbe keyframée émise en continu au
  /// tick du scheduler (~20 Hz), delta-filtrée (le plateau ne coûte
  /// qu'un heartbeat) — les événements ponctuels de la lane restent
  /// des clips. `valueType` (par sous-piste) détermine le formatage
  /// wire : float = f32 continu canonique, int = i32 arrondi à
  /// l'émission (protocoles stricts — grandMA/Resolume), bool = seuil
  /// 0.5. String/blob/timetag non automatisables par nature. Clé
  /// mono-arg aujourd'hui, format extensible `/addr#idx` le jour du
  /// multi-arg. End-mode clé `osc:<adresse>`.
  oscCurves?: Record<string, OscAutoLaneDoc>;
  /// End-modes des courbes de lanes — `<laneId>:<param>` → hold/release.
  /// Absent = hold (legacy). Release : passé le dernier keyframe la
  /// courbe se tait — le paramètre est relâché à la main opérateur.
  curveEndModes?: Record<string, 'hold' | 'release'>;
  /// Region de boucle transport [start, end) — rebouclage hard-wrap
  /// de la partition entière (distinct du clip repeat). Les deux
  /// ensemble ou aucun.
  loopStartMs?: number;
  loopEndMs?: number;
  /// Marqueurs de règle — repères nommés de la conduite (sections,
  /// points d'ancrage). Annotation de navigation, jamais évaluée par
  /// le backend : posés/déplacés/renommés librement, la lecture ne
  /// s'y arrête pas.
  markers?: ScoreMarker[];
  /// Arrangement de curseurs (S4 poly-temporel) — les lectures
  /// parallèles de la partition font PARTIE de la composition : le
  /// canon 1×/2× sauvegardé revient au chargement. Positions NON
  /// persistées (état de transport éphémère — l'entrée en tête de
  /// partition est la sémantique à la restauration comme à l'ajout).
  cursors?: { id: string; clockRate: number }[];
}

/// Repère nommé sur la règle temps — navigation + structure de la
/// partition (intro/refrain/section…).
export interface ScoreMarker {
  id: string;
  ms: number;
  name: string;
}

/// État wire d'un curseur de lecture (S4 poly-temporel) — poussé par
/// les events `score-timeline`. Le maître est `cursors[0]` côté backend ;
/// `scoreCursors` ne porte que les curseurs ADDITIONNELS (le maître a
/// déjà son propre canal transport). La position animée s'intègre
/// localement : ancre au dernier event + écoulement mural × clockRate.
export interface ScoreCursorState {
  id: string;
  cursorMs: number;
  clockRate: number;
  loopStartMs?: number;
  loopEndMs?: number;
}

const uid = () => `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const emptyScoreDoc = (): ScoreDoc => ({
  
  laneStates: {},
  clips: [],
  durationMs: 120_000,
  // Les maps de courbes sont listées explicitement : `set` fusionne
  // en surface — un champ absent persisterait (clearScore = tout
  // vider, courbes comprises).
  globalFxCurves: {},
  modulationCurves: {},
  objectCurves: {},
  spatialFxCurves: {},
  oscCurves: {},
  curveEndModes: {},
  markers: [],
});

const emptyDoc = emptyScoreDoc;

interface ScoreState extends ScoreDoc {
  // Transport — runtime (pas dans l'enveloppe)
  playing: boolean;
  /// Slot ids édités depuis la dernière résolution.
  pendingSlotIds: string[];
  cursorMs: number;
  /// Révision transport — incrémentée à CHAQUE event `score-timeline`,
  /// même quand `cursorMs` ne change pas (rebouclage : l'event porte
  /// le même curseur mais la projection locale doit se re-ancrer,
  /// sinon le playhead fuit au-delà de la boucle).
  transportRev: number;
  // Document actions
  /// Mute d'une lane (`obj-<trackId>` ou lane globale).
  toggleLaneMute: (laneId: string) => void;
  /// Mode de chevauchement d'une lane.
  setLaneMode: (laneId: string, mode: ScoreLaneMode) => void;
  /// Insère un clip. `trackIds` = couverture (objets pilotés) — pour
  /// un slot : son assignation ; pour une cue : union dérivée de son
  /// snapshot ; markers : ignoré (lane conductor). Retourne le clip.
  /// Undo/redo domaine score (UX-001) — pile de snapshots des champs
  /// document, capture AVANT mutation avec coalescence des rafales
  /// (un drag = un pas). Même pattern que l'undo graphe ; le périmètre
  /// est volontairement celui du document score (pas le transport,
  /// pas la sélection — runtime/éphémère).
  _undo: Partial<ScoreDoc>[];
  _redo: Partial<ScoreDoc>[];
  undoScore: () => void;
  redoScore: () => void;
  /// Transaction undo (write-through recording) — une prise = UNE unité
  /// d'undo : begin pousse le snapshot pré-prise comme un seul pas puis
  /// suspend la capture ; les écritures de la prise (clips, courbes
  /// streamées — des centaines de mutations) ne gonflent pas la pile.
  /// Ctrl+Z après la prise la retire entièrement, geste universel.
  _beginUndoTransaction: () => void;
  _endUndoTransaction: () => void;
  addClip: (ref: ScoreClipRef, startMs: number, opts?: { durationMs?: number; trackIds?: number[]; repeatEveryMs?: number }) => ScoreClipDoc;
  /// Réassigne la couverture d'un clip (ajoute/retire des objets —
  /// même effet qu'une réassignation de tracks dans l'Atelier).
  /// `undefined` = repasse le clip en mode "suit l'entité vivante".
  setClipTrackIds: (id: string, trackIds: number[] | undefined) => void;
  /// Repointe la référence du clip vers une autre entité (ex. après
  /// un "make unique" — le clip suit désormais le move cloné).
  retargetClip: (id: string, ref: ScoreClipRef) => void;
  moveClip: (id: string, startMs: number) => void;
  /// Ripple edit — toggle façon DAW : quand actif, déplacer un clip
  /// décale du même delta tous les clips qui COMMENCENT à sa position
  /// d'origine ou après (les voisins suivent, le trou ne se crée pas).
  /// Resize et déplacement groupé ne ripplent pas (v1 — à affiner à
  /// l'usage).
  rippleMode: boolean;
  setRippleMode: (on: boolean) => void;
  resizeClip: (id: string, durationMs: number | undefined) => void;
  setClipRepeat: (id: string, repeatEveryMs: number | undefined) => void;
  /// Fades du clip — `undefined` = retour à l'héritage du slot.
  setClipFades: (id: string, fadeInMs: number | undefined, fadeOutMs: number | undefined) => void;
  /// Pose/remplace la courbe d'un paramètre (`undefined` = supprime).
  /// Les keyframes sont triées par t ; un param sans courbe garde sa
  /// valeur fixe (héritée du slot/macros au play).
  setClipCurve: (id: string, paramId: string, keyframes: ScoreKeyframe[] | undefined) => void;
  /// Courbe d'une lane globale (`globalfx` → macros du merge,
  /// `modulation` → valeur nommée dans la map OSC) — `t` absolu
  /// partition, évaluée backend au play.
  setLaneCurve: (laneId: string, paramId: string, keyframes: ScoreKeyframe[] | undefined) => void;
  /// Undo des éditions de courbes — pile unique score-scoped : chaque
  /// setClipCurve/setLaneCurve pousse l'état AVANT. Ctrl+Z du séquenceur
  /// reste au graphe de clips ; les courbes ont la leur (bouton éditeur).
  curveUndo: (target: CurveTarget) => void;
  curveUndoDepth: (target: CurveTarget) => number;
  /// End-mode d'une courbe de lane (hold/release) — voir CurveEnd côté
  /// backend. Clé `<laneId>:<param>` en namespace FRONTEND (obj-<trackId>).
  setCurveEndMode: (laneId: string, paramId: string, mode: 'hold' | 'release') => void;
  /// Cycle de vie des sous-pistes d'automation OSC — la création porte
  /// le typage (float/int/bool — formatage wire à l'émission) et la
  /// cible éventuelle. L'édition des keyframes passe par setLaneCurve
  /// (laneId OSC, paramId = adresse) comme toutes les lanes.
  addOscAutomation: (addr: string, valueType: 'float' | 'int' | 'bool', target?: string) => void;
  removeOscAutomation: (addr: string) => void;
  setOscAutomationType: (addr: string, valueType: 'float' | 'int' | 'bool') => void;
  setOscAutomationTarget: (addr: string, target: string | undefined) => void;
  /// Plage d'édition de la sous-piste (clamp de l'éditeur de courbe —
  /// l'émission n'est jamais clampée). `undefined` = retour au défaut
  /// du type.
  setOscAutomationRange: (addr: string, min: number | undefined, max: number | undefined) => void;
  removeClip: (id: string) => void;
  /// Copie matérielle du clip (distinct du repeat : un vrai clip
  /// indépendant, éditable séparément — sa couverture peut ensuite
  /// diverger) — décalé de sa propre durée.
  duplicateClip: (id: string) => void;
  /// Coupe le clip en deux à `ms` (temps score absolu) — les bords
  /// externes gardent leurs fades, le bord interne n'en a pas ; les
  /// courbes sont re-découpées (t relatif clip). Slots seulement —
  /// cues/markers sont des événements instantanés insécables.
  splitClip: (id: string, ms: number) => void;
  /// Fusionne les clips désignés en une fenêtre continue — inverse du
  /// split (UX-008). Sans perte par construction : un clip est une
  /// fenêtre sur un contenu, donc la fusion n'existe que pour des
  /// fenêtres du MÊME contenu (même ref slot, même tuile repeat, même
  /// couverture). Les cas hétérogènes sont refusés avec une raison
  /// textuelle (retour non-null) — à toaster par l'appelant.
  glueClips: (ids: string[]) => string | null;
  /// Copie les clips demandés dans le clipboard interne (structure
  /// complète : ref, fades, courbes, lanes relatives). Multi-clip : les
  /// positions relatives entre eux sont préservées.
  copyClips: (ids: string[]) => void;
  /// Colle le clipboard — le premier clip copié atterrit à `atMs`
  /// (playhead au moment du geste), les autres gardent leur décalage
  /// relatif. Coller duplique — les copies sont de vrais clips
  /// indépendants (comme duplicateClip, pas des aliases).
  pasteClips: (atMs: number) => void;
  clipboardCount: () => number;
  setLoop: (startMs: number | undefined, endMs: number | undefined) => void;
  setDurationMs: (ms: number) => void;
  /// Marqueurs de règle — repères nommés (navigation, sections).
  addMarker: (ms: number, name?: string) => void;
  moveMarker: (id: string, ms: number) => void;
  renameMarker: (id: string, name: string) => void;
  removeMarker: (id: string) => void;
  /// Pas de snap magnétique (ms) — 0 = libre. Préférence UI persistée
  /// localStorage, pas le doc : c'est le geste de l'opérateur, pas la
  /// partition.
  snapMs: number;
  setSnapMs: (ms: number) => void;
  setScoreDoc: (doc: ScoreDoc | undefined) => void;
  clearScore: () => void;
  /// Marque des slots comme modifiés depuis la dernière résolution
  /// (édition Atelier/Jeu pendant la lecture — le hot-swap ne
  /// regarde pas le store graphe, donc la spec jouée reste l'ancienne).
  markSlotsPending: (ids: string[]) => void;
  // Transport actions
  playScore: (opts?: { rolling?: boolean }) => Promise<void>;
  /// Démarrage en vol (résolution + IPC chaînés) — UX-005 : sans ce
  /// flag, un second appui impatient relançait tout ou annulait par
  /// double-toggle. Le transport l'affiche (feedback immédiat) et la
  /// réentrance est no-op.
  playPending: boolean;
  /// Hot-swap de la partition pendant la lecture — édition live sans
  /// coupure : les clips inchangés gardent leurs moves (backend).
  _hotSwap: () => Promise<void>;
  stopScore: () => void;
  seekScore: (ms: number) => void;
  /// Chase timecode — le transport suit le TC entrant
  /// (`/stagespace/timecode` + `/stagespace/score/chase <0|1>`). Flag
  /// runtime persisté localStorage, jamais dans le doc.
  tcChase: boolean;
  setTcChase: (on: boolean) => void;
  /// Entrée TC en secondes — dispatch show-control (un paquet = un
  /// appel, le chase filtre par deadband).
  chaseTimecode: (tc: number) => void;
  /// Curseurs additionnels vivants — alimenté par les events transport.
  scoreCursors: ScoreCursorState[];
  /// Ajoute un curseur de lecture (entrée canonique : tête de partition,
  /// même en cours de lecture). Retourne l'id backend (`c2`, `c3`…).
  addScoreCursor: (rate: number, wantId?: string) => Promise<string | undefined>;
  /// Retire un curseur — ses moves namespacés s'éteignent avec leur fade.
  removeScoreCursor: (id: string) => void;
  /// Taux varispeed d'un curseur — continu, aucun move tué.
  setScoreCursorRate: (id: string, rate: number) => void;
  /// Seek d'un curseur — les autres lectures (dont le maître) ne sont
  /// pas interrompues.
  seekScoreCursor: (id: string, ms: number) => void;
  /// Remplace l'arrangement complet — restauration d'un show (atomique
  /// backend). Les curseurs conservés ne sont pas coupés.
  restoreScoreCursors: (arrangement: { id: string; clockRate: number }[]) => Promise<void>;
  _setTransport: (playing: boolean, cursorMs: number, loopStartMs?: number, loopEndMs?: number, cursors?: ScoreCursorState[]) => void;
  /// Sélection d'édition — dans le store (pas ScoreView) pour que la
  /// toolbar et le MenuBar global agissent sur la même cible.
  selectedClipId: string | null;
  selGlobalLane: string | null;
  /// Les deux sélections sont exclusives (un clip OU une lane globale).
  selectClip: (id: string | null) => void;
  selectGlobalLane: (laneId: string | null) => void;
  clearScoreSelection: () => void;
  /// Multi-sélection de clips — additive au primary selectedClipId (le
  /// primary reste celui du paneau params). shift+clic toggle.
  selClipIds: string[];
  toggleClipMulti: (id: string) => void;
  /// Sélection en bloc (marquee UX-002) — `additive` = union avec
  /// l'existant (shift+drag), sinon remplacement. Le primary devient le
  /// premier id de la sélection (paneau params) — un lasso vide désélectionne.
  setClipSelection: (ids: string[], additive?: boolean) => void;
  /// Déplacement groupé — même delta absolu sur tous les clips listés.
  /// Le snap est résolu par l'appelant sur le clip mené.
  moveClipsBy: (ids: string[], deltaMs: number) => void;
}

/// Dernière partition résolue envoyée au backend (clip.id → JSON) —
/// base du diff hot-swap : un clip inchangé garde son move actif.
let lastResolvedClips = new Map<string, string>();

/// Persistance du flag TC chase (transport, pas le doc — même modèle
/// que `TC_CHASE_KEY` côté cuelist).
const SCORE_TC_CHASE_KEY = 'stagespace.score.tc_chase';
/// Dernière valeur TC vue par le chase (rolling = le TC avance) +
/// garde contre les play concurrents pendant un démarrage chase.
let lastChaseTc: number | null = null;
let chasePlayPending = false;
/// Deadband du chase — sous ~2 frames à 25 fps la dérive est ignorée
/// (un seek = rebase du transport, inutile en dessous du bruit TC).
const CHASE_DEADBAND_MS = 80;
/// Rebase deux étages (S4) — en dessous de SOFT_MAX la dérive se résorbe
/// par varispeed (`score_timeline_set_rate` — aucun move tué, le curseur
/// ne saute jamais) ; au-delà c'est un locate franc, le scrub violent
/// est la bonne réponse. 2 s : un spike de gigue réseau n'atteint
/// jamais cette amplitude, un vrai locate si.
const CHASE_SOFT_MAX_MS = 2000;
/// Slew max ±15 % — la correction est spatiale, pas audio : aucune
/// perception de pitch, et 15 % de varispeed sur une trajectoire est
/// imperceptible. Loi proportionnelle : rate − 1 = drift/1000 (ms),
/// bornée — constante de temps 1 s dans la zone linéaire, convergence
/// exponentielle sans discontinuité de position JAMAIS.
const CHASE_SLEW_MAX = 0.15;
/// Dernier rate poussé au backend — évite le spam IPC : on ne pousse
/// que les changements significatifs (>0.5 %) et le retour à 1.
let lastChaseRate = 1.0;
/// Ancre du curseur live — rafraîchie dans `_setTransport` (le funnel
/// unique des events backend) et au démarrage chase. Le snapshot store
/// est figé entre transitions ; l'estimation de position pour la dérive
/// est `anchorMs + écoulement mural × rate`, exacte entre les ré-ancrages
/// (le backend ré-ancre à position exacte à chaque set_rate/seek/wrap,
/// et chacun émet un event transport qui rafraîchit l'ancre).
let cursorAnchorMs = 0;
let cursorAnchorWall = 0;
/// Ancres des curseurs additionnels — ré-ancrées dans `_setTransport`.
const cursorAnchors = new Map<string, { ms: number; wall: number; rate: number }>();
/// Préférence de snap (ms) — persistée comme tcChase (geste UI).
const SCORE_SNAP_KEY = 'stagespace.score.snap_ms';

/// Clipboard clips — module-level : copier/coller n'est pas une donnée
/// de partition, ne doit ni persister ni trigger de re-render.
let clipClipboard: ScoreClipDoc[] = [];

/// ── Undo score-scoped des courbes ───────────────────────────────
/// Pile par cible (clip+param / lane+param) — module-level, pas dans le
/// state : la pile n'est pas une donnée de partition, elle ne doit ni
/// persister ni trigger de re-render. Cap à 100 entrées par cible.
type CurveKfs = ScoreKeyframe[] | undefined;
const curveUndoStacks = new Map<string, CurveKfs[]>();

function targetKey(t: CurveTarget): string {
  return t.kind === 'clip' ? `clip:${t.clipId}:${t.paramId}` : `lane:${t.laneId}:${t.paramId}`;
}

function readCurveAt(s: { clips: ScoreClipDoc[]; globalFxCurves?: Record<string, ScoreKeyframe[]>; modulationCurves?: Record<string, ScoreKeyframe[]>; spatialFxCurves?: Record<string, ScoreKeyframe[]>; objectCurves?: Record<string, Record<string, ScoreKeyframe[]>>; oscCurves?: Record<string, OscAutoLaneDoc> }, t: CurveTarget): CurveKfs {
  if (t.kind === 'clip') {
    return s.clips.find((c) => c.id === t.clipId)?.curves?.[t.paramId];
  }
  if (t.laneId.startsWith('obj-')) return s.objectCurves?.[t.laneId]?.[t.paramId];
  if (t.laneId === OSC_LANE) {
    return (s as { oscCurves?: Record<string, OscAutoLaneDoc> }).oscCurves?.[t.paramId]?.keyframes;
  }
  const field =
    t.laneId === GLOBALFX_LANE ? s.globalFxCurves
    : t.laneId === MODULATION_LANE ? s.modulationCurves
    : t.laneId === SPATIALFX_LANE ? s.spatialFxCurves
    : undefined;
  return field?.[t.paramId];
}

/// Profondeur de transaction undo — >0 suspend la capture document ET
/// courbes (une prise write-through = une seule unité d'undo, le snapshot
/// pré-prise a déjà été poussé au begin). Module-level comme les piles.
let undoTxDepth = 0;

function pushCurveUndo(s: Parameters<typeof readCurveAt>[0], t: CurveTarget) {
  if (undoTxDepth > 0) return;
  const key = targetKey(t);
  const stack = curveUndoStacks.get(key) ?? [];
  stack.push(readCurveAt(s, t));
  if (stack.length > 100) stack.shift();
  curveUndoStacks.set(key, stack);
}

function popCurveUndo(t: CurveTarget): CurveKfs | null {
  const stack = curveUndoStacks.get(targetKey(t));
  if (!stack || stack.length === 0) return null;
  return stack.pop() as CurveKfs;
}

function curveUndoCount(t: CurveTarget): number {
  return curveUndoStacks.get(targetKey(t))?.length ?? 0;
}

/// Écriture lane brute pour l'undo — même routing que setLaneCurve,
/// sans repousser sur la pile.
function writeLaneCurveRaw(
  s: ReturnType<typeof useScoreStore.getState>,
  laneId: string,
  paramId: string,
  keyframes: CurveKfs,
) {
  if (laneId === OSC_LANE) {
    const curves = { ...(s.oscCurves ?? {}) };
    if (keyframes === undefined) delete curves[paramId];
    else {
      const prev = curves[paramId];
      curves[paramId] = { ...prev, valueType: prev?.valueType ?? 'float', keyframes };
    }
    useScoreStore.setState({ oscCurves: curves });
    return;
  }
  if (laneId.startsWith('obj-')) {
    const lane = { ...(s.objectCurves?.[laneId] ?? {}) };
    if (keyframes === undefined) delete lane[paramId];
    else lane[paramId] = keyframes;
    useScoreStore.setState({ objectCurves: { ...(s.objectCurves ?? {}), [laneId]: lane } });
    return;
  }
  const field =
    laneId === GLOBALFX_LANE ? 'globalFxCurves'
    : laneId === MODULATION_LANE ? 'modulationCurves'
    : laneId === SPATIALFX_LANE ? 'spatialFxCurves'
    : null;
  if (!field) return;
  const curves = { ...((s as unknown as Record<string, Record<string, ScoreKeyframe[]> | undefined>)[field] ?? {}) };
  if (keyframes === undefined) delete curves[paramId];
  else curves[paramId] = keyframes;
  useScoreStore.setState({ [field]: curves });
}

/// End-modes wire — conversion namespace : les lanes objet frontend
/// (`obj-<trackId>`) deviennent `obj-<obj_index>` côté backend (même
/// règle que objectCurves dans scoreResolve). Les lanes globales
/// passent telles quelles. Track non patchée → entrée skippée.
function curveEndModesWire(
  modes: Record<string, 'hold' | 'release'> | undefined,
  manualOscIds: number[],
): Record<string, 'hold' | 'release'> {
  const out: Record<string, 'hold' | 'release'> = {};
  for (const [key, mode] of Object.entries(modes ?? {})) {
    const sep = key.indexOf(':');
    const lane = key.slice(0, sep);
    const param = key.slice(sep + 1);
    if (lane.startsWith('obj-')) {
      const trackId = Number(lane.replace(/^obj-/, ''));
      const obj = manualOscIds.indexOf(trackId);
      if (obj < 0) continue;
      out[`obj-${obj}:${param}`] = mode;
    } else {
      out[key] = mode;
    }
  }
  return out;
}

/// Champs constitutifs du document — seuls leurs mutations alimentent
/// la pile undo (le transport, la sélection et le presse-papier sont
/// du runtime/éphémère : ils ne capturent jamais).
const UNDO_DOC_KEYS = new Set([
  'clips', 'laneStates', 'markers', 'durationMs',
  'globalFxCurves', 'modulationCurves', 'spatialFxCurves', 'objectCurves',
  'oscCurves', 'curveEndModes', 'loopStartMs', 'loopEndMs', 'cursors',
]);

/// Fenêtre de coalescence — un drag émet une mutation par frame
/// (~16ms) ; 150ms les couvre largement tout en restant sous le rythme
/// de deux actions humaines distinctes.
const UNDO_BURST_MS = 150;
/// Profondeur bornée — un show long ne doit pas gonfler la mémoire.
const UNDO_CAP = 100;

export const useScoreStore = create<ScoreState>()((rawSet, get) => {
  /// Intercepteur unique — toutes les mutations du store passent par
  /// ce `set`. Capture le document AVANT la mutation si le patch porte
  /// des champs-document, hors rafale et hors restauration. Les
  /// mutations étant immutables partout (spread), la capture par
  /// référence suffit — pas de clone.
  let restoring = false;
  let lastMutationAt = 0;
  let lastSignature = '';
  const snapshotDoc = (): Partial<ScoreDoc> => {
    const s = get() as unknown as Record<string, unknown>;
    const snap: Record<string, unknown> = {};
    for (const k of UNDO_DOC_KEYS) snap[k] = s[k];
    return snap as Partial<ScoreDoc>;
  };
  const set: typeof rawSet = (partial, replace) => {
    if (!restoring) {
      const keys = typeof partial === 'function' ? null : Object.keys(partial as object);
      // Les patches fonctionnels ne révèlent pas leurs clés — on
      // évalue le patch sur l'état courant pour les connaître (pur
      // par convention zustand).
      const probe = keys ?? (typeof partial === 'function'
        ? Object.keys((partial as (s: ScoreState) => Partial<ScoreState>)(get()))
        : []);
      if (probe.some((k) => UNDO_DOC_KEYS.has(k))) {
        // Coalescence par signature + rythme : ne fusionne que les
        // mutations de MÊME signature en rafale (le drag). Deux ops
        // distinctes — même proches — gardent leurs pas séparés dès
        // lors que leurs champs diffèrent (addClip {clips} après
        // clearScore {tout} ne fusionnent jamais).
        const signature = probe.filter((k) => UNDO_DOC_KEYS.has(k)).sort().join(',');
        const now = Date.now();
        const coalesce = signature === lastSignature && now - lastMutationAt <= UNDO_BURST_MS;
        if (!coalesce && undoTxDepth === 0) {
          const undo = [...get()._undo, snapshotDoc()].slice(-UNDO_CAP);
          rawSet({ _undo: undo, _redo: [] } as Partial<ScoreState>);
        }
        lastMutationAt = now;
        lastSignature = signature;
      }
    }
    rawSet(partial as never, replace as never);
  };
  const restoreDoc = (snap: Partial<ScoreDoc>) => {
    restoring = true;
    try {
      rawSet(snap as Partial<ScoreState>);
    } finally {
      restoring = false;
    }
  };
  return {

  _undo: [],
  _redo: [],
  undoScore: () => {
    const s = get();
    const prev = s._undo[s._undo.length - 1];
    if (!prev) return;
    const redo = [...s._redo, snapshotDoc()].slice(-UNDO_CAP);
    rawSet({ _undo: s._undo.slice(0, -1), _redo: redo } as Partial<ScoreState>);
    restoreDoc(prev);
  },
  _beginUndoTransaction: () => {
    if (undoTxDepth === 0) {
      // Le snapshot pré-prise est l'unique pas d'undo de la transaction —
      // poussé AVANT la première écriture, capture par référence (les
      // mutations sont immutables partout). Le redo est invalidé comme
      // pour toute nouvelle branche d'historique.
      const undo = [...get()._undo, snapshotDoc()].slice(-UNDO_CAP);
      rawSet({ _undo: undo, _redo: [] } as Partial<ScoreState>);
    }
    undoTxDepth += 1;
  },
  _endUndoTransaction: () => {
    undoTxDepth = Math.max(0, undoTxDepth - 1);
    // La coalescence ne doit pas fusionner la première mutation d'après
    // transaction avec un état de rafale d'avant — reset de la fenêtre.
    lastMutationAt = 0;
    lastSignature = '';
  },
  redoScore: () => {
    const s = get();
    const next = s._redo[s._redo.length - 1];
    if (!next) return;
    const undo = [...s._undo, snapshotDoc()].slice(-UNDO_CAP);
    rawSet({ _undo: undo, _redo: s._redo.slice(0, -1) } as Partial<ScoreState>);
    restoreDoc(next);
  },
  ...emptyDoc(),
  selectedClipId: null,
  selClipIds: [],
  rippleMode: false,
  selGlobalLane: null,
  selectClip: (id) => set({ selectedClipId: id, selGlobalLane: null }),
  selectGlobalLane: (laneId) => set({ selGlobalLane: laneId, selectedClipId: null }),
  clearScoreSelection: () => set({ selectedClipId: null, selGlobalLane: null, selClipIds: [] }),
  setClipSelection: (ids, additive = false) =>
    set((s) => {
      const merged = additive ? [...new Set([...s.selClipIds, ...ids])] : ids;
      return {
        selClipIds: merged,
        selectedClipId: merged[0] ?? null,
        selGlobalLane: null,
      };
    }),
  setRippleMode: (on) => set({ rippleMode: on }),
  toggleClipMulti: (id) =>
    set((s) => {
      const has = s.selClipIds.includes(id);
      if (has) {
        return {
          selClipIds: s.selClipIds.filter((x) => x !== id),
          // Le dernier cliqué devient le primary (paneau params).
          selectedClipId: s.selectedClipId === id ? (s.selClipIds.find((x) => x !== id) ?? null) : s.selectedClipId,
        };
      }
      // Geste universel (S7-a) — clic simple puis shift+clic : l'ancre
      // plain-cliquée entre dans le groupe au premier toggle. Sans ça le
      // drag groupé abandonnait silencieusement le premier clip, contre
      // la convention de tous les éditeurs (DAW, explorateur, Photoshop).
      const seed =
        s.selClipIds.length === 0 && s.selectedClipId && s.selectedClipId !== id
          ? [s.selectedClipId]
          : [];
      return {
        selClipIds: [...seed, ...s.selClipIds, id],
        selectedClipId: id,
      };
    }),
  moveClipsBy: (ids, deltaMs) =>
    set((s) => ({
      clips: s.clips.map((c) =>
        ids.includes(c.id)
          ? { ...c, startMs: Math.max(0, Math.min(s.durationMs, c.startMs + deltaMs)) }
          : c,
      ),
    })),
  playing: false,
  playPending: false,
  /// Slots édités depuis la dernière résolution (play/hot-swap) —
  /// un clip qui les référence affiche ses params « en attente ».
  pendingSlotIds: [],
  cursorMs: 0,
  transportRev: 0,

  toggleLaneMute: (laneId) =>
    set((s) => ({
      laneStates: {
        ...s.laneStates,
        [laneId]: { ...s.laneStates?.[laneId], muted: !s.laneStates?.[laneId]?.muted },
      },
    })),
  setLaneMode: (laneId, mode) =>
    set((s) => ({
      laneStates: { ...s.laneStates, [laneId]: { ...s.laneStates?.[laneId], mode } },
    })),

  addClip: (ref, startMs, opts) => {
    const clip: ScoreClipDoc = {
      id: uid(),
      // Pas de trackIds par défaut → le clip suit l'entité vivante
      // (couverture dérivée live) ; opts.trackIds = override gelé.
      ...(opts?.trackIds !== undefined ? { trackIds: [...opts.trackIds] } : {}),
      startMs: wireMs(startMs),
      durationMs: opts?.durationMs === undefined ? undefined : wireMs(opts.durationMs),
      repeatEveryMs: opts?.repeatEveryMs === undefined ? undefined : wireMs(opts.repeatEveryMs),
      ref,
    };
    set((s) => ({ clips: [...s.clips, clip] }));
    return clip;
  },
  // `trackIds` = override explicite ; `undefined` = repasse en mode
  // "suit l'entité vivante".
  setClipTrackIds: (id, trackIds) =>
    set((s) => ({
      clips: s.clips.map((c) =>
        c.id === id
          ? { ...c, trackIds: trackIds === undefined ? undefined : [...new Set(trackIds)].sort((a, b) => a - b) }
          : c,
      ),
    })),
  retargetClip: (id, ref) =>
    set((s) => ({
      clips: s.clips.map((c) => (c.id === id ? { ...c, ref } : c)),
    })),
  moveClip: (id, startMs) =>
    set((s) => {
      const before = s.clips.find((c) => c.id === id);
      const snappedStart = Math.min(s.durationMs, wireMs(startMs));
      if (!before || !s.rippleMode) {
        return { clips: s.clips.map((c) => (c.id === id ? { ...c, startMs: snappedStart } : c)) };
      }
      // Ripple : le delta net décale tous les clips commençant à la
      // position d'origine ou après (sauf le déplacé — déjà écrit).
      const delta = snappedStart - before.startMs;
      if (delta === 0) return {};
      const origin = before.startMs;
      return {
        clips: s.clips.map((c) => {
          if (c.id === id) return { ...c, startMs: snappedStart };
          if (c.startMs >= origin) {
            return { ...c, startMs: Math.max(0, Math.min(s.durationMs, c.startMs + delta)) };
          }
          return c;
        }),
      };
    }),
  resizeClip: (id, durationMs) =>
    set((s) => ({
      clips: s.clips.map((c) => (c.id === id ? { ...c, durationMs: durationMs === undefined ? undefined : wireMs(durationMs) } : c)),
    })),
  setClipRepeat: (id, repeatEveryMs) =>
    set((s) => ({
      clips: s.clips.map((c) => (c.id === id ? { ...c, repeatEveryMs: repeatEveryMs === undefined ? undefined : wireMs(repeatEveryMs) } : c)),
    })),
  setClipFades: (id, fadeInMs, fadeOutMs) =>
    set((s) => ({
      clips: s.clips.map((c) => (c.id === id ? { ...c, fadeInMs, fadeOutMs } : c)),
    })),
  setClipCurve: (id, paramId, keyframes) =>
    set((s) => {
      pushCurveUndo(s, { kind: 'clip', clipId: id, paramId });
      return {
        clips: s.clips.map((c) => {
          if (c.id !== id) return c;
          const curves = { ...(c.curves ?? {}) };
          if (keyframes === undefined) delete curves[paramId];
          else curves[paramId] = [...keyframes].map((k) => ({ ...k, t: wireMs(k.t) })).sort((a, b) => a.t - b.t);
          return { ...c, curves };
        }),
      };
    }),
  setLaneCurve: (laneId, paramId, keyframes) =>
    set((s) => {
      pushCurveUndo(s, { kind: 'lane', laneId, paramId });
      if (laneId === OSC_LANE) {
        // Automation — la courbe EST la sous-piste : l'effacement la
        // supprime entièrement, l'écriture préserve typage et cible.
        const curves = { ...(s.oscCurves ?? {}) };
        if (keyframes === undefined) delete curves[paramId];
        else {
          const prev = curves[paramId];
          const sorted = [...keyframes].map((k) => ({ ...k, t: wireMs(k.t) })).sort((a, b) => a.t - b.t);
          curves[paramId] = { ...prev, valueType: prev?.valueType ?? 'float', keyframes: sorted };
        }
        return { oscCurves: curves };
      }
      if (laneId.startsWith('obj-')) {
        // Lane objet — map imbriquée laneId → param → keyframes.
        const lane = { ...(s.objectCurves?.[laneId] ?? {}) };
        if (keyframes === undefined) delete lane[paramId];
        else lane[paramId] = [...keyframes].map((k) => ({ ...k, t: wireMs(k.t) })).sort((a, b) => a.t - b.t);
        return { objectCurves: { ...(s.objectCurves ?? {}), [laneId]: lane } };
      }
      // Routing explicite — un laneId inconnu retomberait en GLOBALFX
      // et écrirait silencieusement sur la mauvaise lane : no-op.
      const field =
        laneId === GLOBALFX_LANE
          ? 'globalFxCurves'
          : laneId === MODULATION_LANE
            ? 'modulationCurves'
            : laneId === SPATIALFX_LANE
              ? 'spatialFxCurves'
              : null;
      if (!field) return {};
      const curves = { ...(s[field] ?? {}) };
      if (keyframes === undefined) delete curves[paramId];
      else curves[paramId] = [...keyframes].map((k) => ({ ...k, t: wireMs(k.t) })).sort((a, b) => a.t - b.t);
      return { [field]: curves };
    }),
  curveUndo: (target) => {
    const entry = popCurveUndo(target);
    if (!entry) return;
    // Réécrit l'état AVANT par le même chemin que l'édition — mais sans
    // repousser sur la pile (d'où le write direct ici, pas le setter).
    const s = useScoreStore.getState();
    if (target.kind === 'clip') {
      const { clipId, paramId } = target;
      useScoreStore.setState({
        clips: s.clips.map((c) => {
          if (c.id !== clipId) return c;
          const curves = { ...(c.curves ?? {}) };
          if (entry === undefined) delete curves[paramId];
          else curves[paramId] = entry;
          return { ...c, curves };
        }),
      });
    } else {
      writeLaneCurveRaw(s, target.laneId, target.paramId, entry);
    }
  },
  curveUndoDepth: (target) => curveUndoCount(target),
  setCurveEndMode: (laneId, paramId, mode) =>
    set((s) => {
      const modes = { ...(s.curveEndModes ?? {}) };
      const key = `${laneId}:${paramId}`;
      if (mode === 'hold') delete modes[key]; // hold = défaut, pas d'entrée
      else modes[key] = mode;
      return { curveEndModes: modes };
    }),
  addOscAutomation: (addr, valueType, target) =>
    set((s) => {
      const a = addr.trim();
      // Garde d'adresse — une sous-piste sans forme OSC n'émettrait
      // jamais ; le doublon est un no-op (le typage existant prime).
      if (!a.startsWith('/') || s.oscCurves?.[a]) return {};
      const lane: OscAutoLaneDoc = { valueType, keyframes: [] };
      if (target?.trim()) lane.target = target.trim();
      return { oscCurves: { ...(s.oscCurves ?? {}), [a]: lane } };
    }),
  removeOscAutomation: (addr) =>
    set((s) => {
      if (!s.oscCurves?.[addr]) return {};
      const curves = { ...s.oscCurves };
      delete curves[addr];
      return { oscCurves: curves };
    }),
  setOscAutomationType: (addr, valueType) =>
    set((s) => {
      const lane = s.oscCurves?.[addr];
      if (!lane || lane.valueType === valueType) return {};
      return { oscCurves: { ...(s.oscCurves ?? {}), [addr]: { ...lane, valueType } } };
    }),
  setOscAutomationTarget: (addr, target) =>
    set((s) => {
      const lane = s.oscCurves?.[addr];
      if (!lane) return {};
      const t = target?.trim() || undefined;
      if (lane.target === t) return {};
      const next = { ...lane };
      if (t) next.target = t;
      else delete next.target;
      return { oscCurves: { ...(s.oscCurves ?? {}), [addr]: next } };
    }),
  setOscAutomationRange: (addr, min, max) =>
    set((s) => {
      const lane = s.oscCurves?.[addr];
      if (!lane) return {};
      const next = { ...lane };
      if (min === undefined) delete next.min;
      else next.min = min;
      if (max === undefined) delete next.max;
      else next.max = max;
      return { oscCurves: { ...(s.oscCurves ?? {}), [addr]: next } };
    }),
  removeClip: (id) => set((s) => ({ clips: s.clips.filter((c) => c.id !== id) })),
  duplicateClip: (id) =>
    set((s) => {
      const src = s.clips.find((c) => c.id === id);
      if (!src) return {};
      const copy: ScoreClipDoc = {
        ...src,
        ...(src.trackIds !== undefined ? { trackIds: [...src.trackIds] } : {}),
        id: uid(),
        startMs: Math.min(s.durationMs, src.startMs + (src.durationMs ?? 1000)),
      };
      return { clips: [...s.clips, copy] };
    }),
  copyClips: (ids) => {
    const s = useScoreStore.getState();
    // Triés par startMs — le premier définit l'ancre temporelle du paste.
    clipClipboard = s.clips
      .filter((c) => ids.includes(c.id))
      .sort((a, b) => a.startMs - b.startMs)
      .map((c) => ({
        ...c,
        ...(c.trackIds !== undefined ? { trackIds: [...c.trackIds] } : {}),
        ...(c.curves !== undefined
          ? { curves: Object.fromEntries(Object.entries(c.curves).map(([k, v]) => [k, v.map((kk) => ({ ...kk }))])) }
          : {}),
      }));
  },
  pasteClips: (atMs) =>
    set((s) => {
      if (clipClipboard.length === 0) return {};
      const anchor = clipClipboard[0].startMs;
      const copies: ScoreClipDoc[] = clipClipboard.map((c) => ({
        ...c,
        ...(c.trackIds !== undefined ? { trackIds: [...c.trackIds] } : {}),
        ...(c.curves !== undefined
          ? { curves: Object.fromEntries(Object.entries(c.curves).map(([k, v]) => [k, v.map((kk) => ({ ...kk }))])) }
          : {}),
        id: uid(),
        startMs: Math.min(s.durationMs, Math.max(0, atMs + (c.startMs - anchor))),
      }));
      return { clips: [...s.clips, ...copies] };
    }),
  clipboardCount: () => clipClipboard.length,
  splitClip: (id, ms) =>
    set((s) => {
      const c = s.clips.find((x) => x.id === id);
      if (!c || c.ref.type !== 'slot' || ms <= c.startMs) return {};
      if (c.durationMs != null && ms >= c.startMs + c.durationMs) return {};
      const off = ms - c.startMs;
      // Courbes : t relatif au début du clip → la partie droite est
      // re-basée à 0 (les points avant la coupe restent à gauche).
      const cut = (ks: ScoreKeyframe[], side: 'l' | 'r') =>
        side === 'l' ? ks.filter((k) => k.t < off) : ks.filter((k) => k.t >= off).map((k) => ({ ...k, t: k.t - off }));
      const splitCurves = (side: 'l' | 'r') => {
        if (!c.curves) return undefined;
        const out = Object.fromEntries(
          Object.entries(c.curves)
            .map(([p, ks]) => [p, cut(ks, side)] as const)
            .filter(([, ks]) => ks.length > 0),
        );
        return Object.keys(out).length > 0 ? out : undefined;
      };
      const left: ScoreClipDoc = {
        ...c,
        durationMs: off,
        fadeOutMs: undefined,
        curves: splitCurves('l'),
      };
      const right: ScoreClipDoc = {
        ...c,
        id: uid(),
        startMs: ms,
        durationMs: c.durationMs != null ? c.durationMs - off : undefined,
        fadeInMs: undefined,
        trackIds: c.trackIds !== undefined ? [...c.trackIds] : undefined,
        curves: splitCurves('r'),
      };
      return { clips: s.clips.flatMap((x) => (x.id === id ? [left, right] : [x])) };
    }),
  glueClips: (ids) => {
    const s = get();
    const picked = ids.map((id) => s.clips.find((c) => c.id === id)).filter((c): c is ScoreClipDoc => !!c);
    if (picked.length < 2) return 'glue needs at least two clips';
    if (picked.some((c) => c.ref.type !== 'slot')) return 'only move clips glue — cues and events are instantaneous';
    const slotId = (picked[0].ref as { slotId: string }).slotId;
    if (picked.some((c) => (c.ref as { slotId: string }).slotId !== slotId)) return 'clips reference different moves — glue is lossless only within one move';
    const rep = picked[0].repeatEveryMs ?? null;
    if (picked.some((c) => (c.repeatEveryMs ?? null) !== rep)) return 'repeat tiles differ — merging would lose a firing pattern';
    const cov = (c: ScoreClipDoc) => (c.trackIds ? [...c.trackIds].sort((a, b) => a - b).join(',') : '');
    if (picked.some((c) => cov(c) !== cov(picked[0]))) return 'track coverage differs — glue would blur the assignment';
    const sorted = [...picked].sort((a, b) => a.startMs - b.startMs);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const endOf = (c: ScoreClipDoc) => c.startMs + (c.durationMs ?? 0);
    const mergedStart = first.startMs;
    const mergedEnd = Math.max(...sorted.map(endOf));
    // Courbes — t relatif clip : chaque clip est rebasé à son offset
    // absolu dans la fenêtre fusionnée, concaténation triée par param.
    const allParams = new Set(sorted.flatMap((c) => Object.keys(c.curves ?? {})));
    const curves = allParams.size
      ? Object.fromEntries(
          [...allParams].map((p) => [
            p,
            sorted
              .flatMap((c) => (c.curves?.[p] ?? []).map((k) => ({ ...k, t: k.t + c.startMs - mergedStart })))
              .sort((a, b) => a.t - b.t),
          ]),
        )
      : undefined;
    const merged: ScoreClipDoc = {
      ...first,
      durationMs: mergedEnd - mergedStart,
      fadeInMs: first.fadeInMs,
      fadeOutMs: last.fadeOutMs,
      repeatEveryMs: first.repeatEveryMs,
      curves,
    };
    const pickedIds = new Set(ids);
    set((st) => ({
      clips: [
        ...st.clips.filter((c) => !pickedIds.has(c.id)),
        merged,
      ],
      selClipIds: [merged.id],
      selectedClipId: merged.id,
    }));
    return null;
  },
  setLoop: (startMs, endMs) => {
    const s0 = startMs === undefined ? undefined : wireMs(startMs);
    const e0 = endMs === undefined ? undefined : wireMs(endMs);
    set({ loopStartMs: s0, loopEndMs: e0 });
    // Édition utilisateur de contenu sauvegardé — ce client devient une
    // source honnête pour la section score (S8 : le transit de l'écho
    // transport, lui, ne marque pas — voir showSync).
    markScoreKnown();
    // Resync backend immédiat (hors play) — l'état transport reflète
    // la loop armée même arrêtée.
    invoke('score_timeline_set_loop', { startMs: s0 ?? null, endMs: e0 ?? null }).catch(silentCatch);
  },
  setDurationMs: (ms) => set({ durationMs: Math.max(1000, wireMs(ms)) }),
  // Marqueurs de règle — repères nommés (M = poser au curseur, drag =
  // déplacer, menu = renommer/supprimer). Jamais lus par le backend.
  addMarker: (ms, name) =>
    set((s) => ({
      markers: [...(s.markers ?? []), {
        id: uid(),
        ms: wireMs(ms),
        name: name ?? `M${(s.markers?.length ?? 0) + 1}`,
      }],
    })),
  moveMarker: (id, ms) =>
    set((s) => ({ markers: s.markers?.map((m) => (m.id === id ? { ...m, ms: wireMs(ms) } : m)) })),
  renameMarker: (id, name) =>
    set((s) => ({ markers: s.markers?.map((m) => (m.id === id ? { ...m, name: name || m.name } : m)) })),
  removeMarker: (id) =>
    set((s) => ({ markers: (s.markers ?? []).filter((m) => m.id !== id) })),
  snapMs: Number(localStorage.getItem(SCORE_SNAP_KEY) ?? 50) || 0,
  setSnapMs: (ms) => {
    localStorage.setItem(SCORE_SNAP_KEY, String(ms));
    set({ snapMs: ms });
  },
  setScoreDoc: (doc) =>
    set(
      doc
        ? {
            ...doc,
            // `trackIds` absent = mode "suit l'entité" — préservé tel
            // quel (les vieux docs avec une liste restent des overrides).
          }
        : emptyDoc(),
    ),
  markSlotsPending: (ids) =>
    set((s) => ({ pendingSlotIds: [...new Set([...s.pendingSlotIds, ...ids])] })),
  clearScore: () => set({ ...emptyDoc(), playing: false, cursorMs: 0 }),

  playScore: async (opts) => {
    const s = get();
    if (s.playPending) return; // UX-005 — réentrance no-op pendant le vol
    // Rolling (recorder) : la partition vide ROULE — le transport est
    // l'horloge de la prise, pas un lecteur de contenu (le backend
    // lève son propre garde de la même façon).
    const rolling = opts?.rolling === true;
    if (s.clips.length === 0 && !rolling) { toast.warning('Empty score'); return; }
    set({ playPending: true });
    try {
      const { resolveScoreClips } = await import('../utils/scoreResolve');
      const { clips, errors, objectCurves } = await resolveScoreClips(s);
      errors.forEach((e) => toast.warning(e));
      if (clips.length === 0 && !rolling) { toast.error('Score: no resolvable clip'); return; }
      const endModesWire = curveEndModesWire(s.curveEndModes, (await import('./useGraphStore')).useGraphStore.getState().manualOscIds);
      lastResolvedClips = new Map(clips.map((c) => [c.id, JSON.stringify(c)]));
      // Seek courant = base du curseur (le backend spanne les clips à cheval).
      await invoke('score_timeline_load', {
        clips,
        durationMs: s.durationMs,
        // Lane globale mutée → ses courbes ne jouent pas.
        globalFxCurves: s.laneStates?.[GLOBALFX_LANE]?.muted ? {} : roundCurveKfs(s.globalFxCurves),
        modulationCurves: s.laneStates?.[MODULATION_LANE]?.muted ? {} : roundCurveKfs(s.modulationCurves),
        spatialFxCurves: s.laneStates?.[SPATIALFX_LANE]?.muted ? {} : roundCurveKfs(s.spatialFxCurves),
        // Lane OSC mutée → ponctuels filtrés à la résolution ET
        // automations silencieuses — même geste, même couverture.
        oscCurves: s.laneStates?.[OSC_LANE]?.muted ? {} : oscCurvesWire(s.oscCurves),
        objectCurves,
        curveEndModes: endModesWire,
      });
      // `load` remet le curseur backend à 0 — on re-pose le seek pour
      // que play démarre depuis le curseur courant (play-from-cursor).
      if (s.cursorMs > 0) {
        await invoke('score_timeline_seek', { ms: wireMs(s.cursorMs) });
      }
      await invoke('score_timeline_set_loop', { startMs: s.loopStartMs ?? null, endMs: s.loopEndMs ?? null });
      await invoke('score_timeline_play');
      // Résolution fraîche — les edits de slot en attente sont
      // maintenant la spec jouée.
      set({ playing: true, pendingSlotIds: [] });
    } catch (e) {
      toast.error('Score play failed: ' + e);
    } finally {
      set({ playPending: false });
    }
  },
  stopScore: () => {
    lastResolvedClips = new Map();
    invoke('score_timeline_stop').catch(silentCatch);
    set({ playing: false });
  },
  _hotSwap: async () => {
    const s = get();
    if (!s.playing) return;
    try {
      const { resolveScoreClips } = await import('../utils/scoreResolve');
      const { clips, errors, objectCurves } = await resolveScoreClips(s);
      errors.forEach((e) => toast.warning(e));
      const endModesWire = curveEndModesWire(s.curveEndModes, (await import('./useGraphStore')).useGraphStore.getState().manualOscIds);
      const next = new Map(clips.map((c) => [c.id, JSON.stringify(c)]));
      // dead = id disparu OU contenu modifié — le backend ne tue que
      // les moves de ces clips ; les inchangés survivent (hot-swap).
      const dead = [...lastResolvedClips.keys()].filter(
        (id) => next.get(id) !== lastResolvedClips.get(id),
      );
      await invoke('score_timeline_update', {
        clips,
        durationMs: s.durationMs,
        globalFxCurves: s.laneStates?.[GLOBALFX_LANE]?.muted ? {} : roundCurveKfs(s.globalFxCurves),
        modulationCurves: s.laneStates?.[MODULATION_LANE]?.muted ? {} : roundCurveKfs(s.modulationCurves),
        spatialFxCurves: s.laneStates?.[SPATIALFX_LANE]?.muted ? {} : roundCurveKfs(s.spatialFxCurves),
        oscCurves: s.laneStates?.[OSC_LANE]?.muted ? {} : oscCurvesWire(s.oscCurves),
        objectCurves,
        curveEndModes: endModesWire,
        deadClipIds: dead,
      });
      lastResolvedClips = next;
      // Le hot-swap a re-résolu toute la partition — les edits de
      // slot en attente sont appliqués.
      if (s.pendingSlotIds.length) set({ pendingSlotIds: [] });
    } catch (e) {
      toast.warning('Score update failed: ' + e);
    }
  },
  seekScore: (ms) => {
    const msInt = wireMs(ms);
    // Seek optimiste (friction acte 14 — « deux clics rapides et le
    // second ne fait rien ») : le curseur est posé IMMÉDIATEMENT, sans
    // attendre le roundtrip IPC — la navigation par événements enchaîne
    // sur la cible du saut précédent, et l'affichage réagit dans la
    // frame. En lecture, l'ancre d'estimation suit aussi — sinon la
    // position affichée reviendrait en arrière jusqu'au prochain event
    // transport. Le backend applique les commandes dans l'ordre : la
    // confirmation d'event arrive à quelques ms près identique. En cas
    // d'échec IPC réel (rare — backend mort), revert exact ; le flux
    // d'events re-synchronise de toute façon.
    const prevMs = get().cursorMs;
    const prevAnchorMs = cursorAnchorMs;
    const prevAnchorWall = cursorAnchorWall;
    cursorAnchorMs = msInt;
    cursorAnchorWall = performance.now();
    set({ cursorMs: msInt, transportRev: get().transportRev + 1 });
    invoke('score_timeline_seek', { ms: msInt }).catch((e) => {
      cursorAnchorMs = prevAnchorMs;
      cursorAnchorWall = prevAnchorWall;
      set({ cursorMs: prevMs, transportRev: get().transportRev + 1 });
      silentCatch(e);
    });
  },
  tcChase: safeParseStoredJson<boolean>(SCORE_TC_CHASE_KEY, false),
  setTcChase: (on) => {
    set({ tcChase: on });
    safeSetItem(SCORE_TC_CHASE_KEY, JSON.stringify(on));
    // Reset complet : premier paquet = locate (pas de faux rolling),
    // et un toggle pendant un play chase ne le laisse pas verrouillé.
    lastChaseTc = null;
    chasePlayPending = false;
  },
  chaseTimecode: (tc) => {
    if (!get().tcChase || !Number.isFinite(tc) || tc < 0) return;
    // Premier paquet après le toggle = locate seulement (un TC garé à
    // l'armement du chase ne doit pas démarrer la lecture tout seul).
    const rolling = lastChaseTc != null && tc > lastChaseTc;
    lastChaseTc = tc;
    const ms = tc * 1000;
    const s = get();
    if (!s.playing) {
      if (rolling) {
        // TC qui roule = démarrer le transport À la position TC —
        // chase, pas simple seek. cursorMs posé d'abord : playScore
        // re-seek le backend post-load depuis cette valeur.
        // Partition vide : pas de démarrage — sinon le toast "Score
        // vide" spammerait à chaque paquet TC.
        // Fin de contenu : un transport mort au dernier événement ne
        // doit PAS repartir tant que le TC reste au-delà — sinon chaque
        // paquet TC relance load/seek/play → collapse→restart en boucle
        // (moves tués et re-spawnés à chaque cycle, TC-out coupé).
        // Le curseur reste collé au TC ; un retour du TC dans le
        // contenu (rewind, prise suivante) ré-arme le démarrage. Une
        // boucle armée rend le contenu infini → garde levée.
        const contentEnd = scoreTransportEndMs(s);
        const loopArmed = s.loopStartMs != null && s.loopEndMs != null;
        // Le curseur suit le TC mais jamais au-delà de la durée — même
        // clamp que le seek backend (un TC de show peut être en heures).
        set({ cursorMs: Math.min(ms, s.durationMs) });
        if (!chasePlayPending && s.clips.length > 0 && (loopArmed || ms < contentEnd)) {
          chasePlayPending = true;
          cursorAnchorMs = ms;
          cursorAnchorWall = performance.now();
          void s.playScore().finally(() => { chasePlayPending = false; });
        }
      } else if (Math.abs(ms - s.cursorMs) > CHASE_DEADBAND_MS) {
        s.seekScore(ms); // TC garé = locate (le curseur suit, pas de play)
      }
      return;
    }
    // En lecture : rebase deux étages si la dérive dépasse le bruit.
    // La dérive se mesure contre l'estimation LIVE du curseur — pas le
    // snapshot figé du store (sinon le temps de lecture lui-même devient
    // de la dérive apparente, et tout rebase est un faux positif).
    const estCursor = cursorAnchorMs + (performance.now() - cursorAnchorWall) * lastChaseRate;
    const drift = ms - estCursor;
    const abs = Math.abs(drift);
    if (abs <= CHASE_DEADBAND_MS) {
      // Convergé — retour au temps réel si on slewait (un seul push).
      if (lastChaseRate !== 1.0) {
        lastChaseRate = 1.0;
        void invoke('score_timeline_set_rate', { rate: 1.0 }).catch(() => {});
      }
    } else if (abs <= CHASE_SOFT_MAX_MS) {
      // Soft — varispeed proportionnel : la dérive se résorbe en ~2 s
      // sans discontinuité. drift > 0 = le TC est en avance → accélérer.
      const rate = 1 + Math.max(-CHASE_SLEW_MAX, Math.min(CHASE_SLEW_MAX, drift / 1000));
      if (Math.abs(rate - lastChaseRate) > 0.005) {
        lastChaseRate = rate;
        void invoke('score_timeline_set_rate', { rate }).catch(() => {});
      }
    } else {
      // Locate franc — le scrub violent est correct : les moves en
      // cours sont du mauvais temps, pas de la gigue.
      lastChaseRate = 1.0;
      s.seekScore(ms);
    }
  },
  scoreCursors: [],
  addScoreCursor: async (rate, wantId) => {
    const id = await invoke<string>('score_cursor_add', { rate, id: wantId ?? null });
    if (id) useSessionStore.getState().markDirty();
    return id ?? undefined;
  },
  removeScoreCursor: (id) => {
    useSessionStore.getState().markDirty();
    void invoke('score_cursor_remove', { id });
  },
  setScoreCursorRate: (id, rate) => {
    if (!Number.isFinite(rate) || rate < 0.05 || rate > 20) return;
    useSessionStore.getState().markDirty();
    void invoke('score_cursor_set_rate', { id, rate });
  },
  seekScoreCursor: (id, ms) => {
    void invoke('score_cursor_seek', { id, ms: wireMs(ms) });
  },
  restoreScoreCursors: async (arrangement) => {
    // Validation légère côté frontend — le backend revalide de toute
    // façon (tout-ou-rien : un arrangement invalide ne mute rien).
    const clean = arrangement
      .filter((c) => /^[a-zA-Z0-9_]+$/.test(c.id) && c.id !== 'master')
      .filter((c) => Number.isFinite(c.clockRate) && c.clockRate >= 0.05 && c.clockRate <= 20)
      .map((c) => ({ id: c.id, rate: c.clockRate }));
    await invoke('score_cursors_replace', { cursors: clean });
  },
  _setTransport: (playing, cursorMs, loopStartMs, loopEndMs, cursors) => {
    // Canvas extensible du magnétophone : pendant une prise, la timeline
    // grandit devant le curseur — sinon il tomberait hors du canvas à
    // duration+200px, exactement là où la prise écrit (le ruler et les
    // lanes dérivent tous de durationMs). Marge de 2 s, bonds de 5 s —
    // les events transport à cadence lente suffisent largement.
    if (playing && useRecorderStore.getState().scoreRecording) {
      const st = get();
      if (cursorMs + 2000 > st.durationMs) st.setDurationMs(cursorMs + 5000);
    }
    cursorAnchorMs = cursorMs;
    cursorAnchorWall = performance.now();
    // Ancres des curseurs additionnels — même mécanique que le maître :
    // ré-ancrés à chaque event, intégration locale entre les deux.
    const now = performance.now();
    for (const c of cursors ?? []) {
      cursorAnchors.set(c.id, { ms: c.cursorMs, wall: now, rate: c.clockRate });
    }
    if (cursors) {
      for (const id of [...cursorAnchors.keys()]) {
        if (!cursors.some((c) => c.id === id)) cursorAnchors.delete(id);
      }
    }
    // Loop fields : écrits seulement si différents — l'écho backend
    // ne doit pas re-marquer le doc dirty à chaque event transport.
    set((s) =>
      s.loopStartMs === loopStartMs && s.loopEndMs === loopEndMs
        ? { playing, cursorMs, scoreCursors: cursors ?? s.scoreCursors, transportRev: s.transportRev + 1 }
        : { playing, cursorMs, loopStartMs, loopEndMs, scoreCursors: cursors ?? s.scoreCursors, transportRev: s.transportRev + 1 },
    );
  },
  };
});

/// Position live estimée d'un curseur additionnel — ancre du dernier
/// event + écoulement mural × taux (exacte entre les ré-ancrages, même
/// mécanique que l'estimation de dérive du chase maître).
export function liveScoreCursorMs(id: string): number | undefined {
  const a = cursorAnchors.get(id);
  if (!a) return undefined;
  return a.ms + (performance.now() - a.wall) * a.rate;
}

/// Position live du curseur MAÎTRE — arrêté : la valeur exacte du store ;
/// roulant : l'estimation par ancre + écoulement (le `cursorMs` du store
/// n'est rafraîchi qu'aux events, il est stale de plusieurs secondes en
/// lecture continue). Le punch-in du recorder s'ancre ici — ancrer sur
/// la valeur stale décalerait la prise d'autant en overdub.
export function liveMasterCursorMs(): number {
  const s = useScoreStore.getState();
  if (!s.playing) return s.cursorMs;
  const masterId = s.scoreCursors[0]?.id;
  if (masterId) {
    const live = liveScoreCursorMs(masterId);
    if (live !== undefined) return Math.max(0, live);
  }
  return cursorAnchorMs + (performance.now() - cursorAnchorWall);
}

/// Fin de contenu du transport — le dernier instant où le scheduler
/// backend peut encore tirer quelque chose : dernière itération de
/// clip, EndMove des slots bornés (`start + durationMs`), tir unique
/// des marqueurs/cues/clips ouverts, plus la queue des courbes de
/// lanes absolues (dernier keyframe). Au-delà, `play` meurt
/// immédiatement (scheduler.rs : après le dernier événement, attente
/// de `curves_end` puis arrêt) — le chase TC ne doit donc pas relancer
/// un transport mort à TC roulant : ce serait une boucle
/// collapse→restart à chaque paquet (moves tués et re-spawnés en
/// boucle). `durationMs` n'entre PAS en jeu : c'est l'étendue éditable
/// (clamp des seeks), pas une borne de lecture.
export function scoreTransportEndMs(doc: ScoreDoc): number {
  let end = 0;
  const tail = (kfs: ScoreKeyframe[] | undefined) =>
    kfs?.reduce((m, k) => Math.max(m, k.t), 0) ?? 0;
  for (const c of doc.clips) {
    if (c.repeatEveryMs != null && c.repeatEveryMs > 0 && c.durationMs != null) {
      // Repeat borné : le dernier EndMove d'un slot est start+duration ;
      // un payload non-slot n'a pas d'EndMove et son dernier tir est le
      // dernier start+k·every < start+duration — surestimation d'une
      // période max, inoffensive (un cycle de restart de trop au pire).
      end = Math.max(end, c.startMs + c.durationMs);
    } else if (c.ref.type === 'slot' && c.durationMs != null) {
      end = Math.max(end, c.startMs + c.durationMs); // EndMove
    } else {
      end = Math.max(end, c.startMs); // tir unique (marqueur/cue/ouvert)
    }
  }
  for (const curves of [doc.globalFxCurves, doc.modulationCurves, doc.spatialFxCurves]) {
    for (const kfs of Object.values(curves ?? {})) end = Math.max(end, tail(kfs));
  }
  for (const lane of Object.values(doc.objectCurves ?? {})) {
    for (const kfs of Object.values(lane)) end = Math.max(end, tail(kfs));
  }
  return end;
}
