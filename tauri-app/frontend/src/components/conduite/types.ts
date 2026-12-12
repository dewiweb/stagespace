/// Contrat de la station de conduite — partagé par les deux adapters :
/// - ConduiteSurface (surface interne) → lit les stores Zustand directement
/// - ConduitePage (fenêtre détachée) → reçoit `conduite:state`, émet `conduite:cmd`

export type ConduiteCue = {
  id: string;
  label: string;
  /// Méta compacte (TRK · pre-wait/follow · TC) — visible sans
  /// interaction, l'opérateur sait ce qu'il tire. La fade n'y figure
  /// PAS : elle est rendue en chip éditable inline (UX-015).
  meta: string;
  /// Fade du recall en secondes — éditable inline dans la rangée.
  fade: number | null;
  current: boolean;
  next: boolean;
};

export type ConduiteViewState = {
  cues: ConduiteCue[];
  pending: { kind: string; remainingSec: number } | null;
  isRecalling: boolean;
  playingCount: number;
  /// Noms des moves live (slots avec movementId) — NOW les affiche quand
  /// aucune cue n'est courante : la scène jouée en busking n'est pas « — »,
  /// c'est la vérité de ce qui sonne.
  playingNames: string[];
  /// Mouvements backend vivants sans slot — émettent des positions mais
  /// n'ont ni pad ni transport. Doit être >0 que ponctuellement (recall
  /// ambigu, deactivate raté) : affiché en ⚠ dans le compteur.
  orphanCount: number;
  tcChaseEnabled: boolean;
  tcActive: boolean;
  tcStr: string;
  showLog: { ts: number; label: string; n: number }[];
  armed: boolean;
  parked: number[];
  consoleAge: number | null;
  /// Prochain move de la setlist (nom) — pour le bouton SETLIST GO.
  nextSetlistName: string | null;
  /// Slots à rejouer après un solo — >0 = bouton UNSOLO visible.
  soloRestoreCount: number;
  /// Cue armée — source unique : useCuelistStore.armedCueId (le même
  /// store que le fil OSC /stagespace/cue/arm et le menu CUE GO). La
  /// vue ne porte plus d'arm local : tous les chemins de contrôle
  /// (clic, OSC, menu, fenêtre détachée) visent la même cible.
  armedCueId: string | null;
  /// Audition de la cue armée — fantômes (positions + origines, scope-
  /// filtrés) vs positions émises, précomputé par les adaptateurs (la
  /// vue reste pure). null = pas d'arm ou cue sans contenu spatial.
  audition: {
    ghosts: { x: number; y: number; kind: 'pos' | 'origin' }[];
    emitted: [number, number, number][];
  } | null;
};

export type ConduiteHandlers = {
  /// GO = tirer la cue armée, ou la cue suivante si rien d'armé (modèle
  /// console — Prev/Next ne tirent pas, ils naviguent le marqueur).
  onGo: (armedCueId: string | null) => void;
  onPanic: () => void;
  onArmToggle: () => void;
  onRecallCue: (id: string) => void;
  /// Arm/désarm une cue (null = désarmer) — écrit dans le store partagé
  /// (directement en surface interne, via `conduite:cmd` en détaché).
  onArmCue: (id: string | null) => void;
  /// Toggle TC chase — la fenêtre détachée n'a pas de menu Show : le
  /// chip TC du header est son seul contrôle timecode.
  onTcChaseToggle: () => void;
  /// SETLIST GO — crossfade vers le prochain move (≠ onGo = cue recall).
  onGoSetlist: () => void;
  /// Dégèle un objet parké (obj_index backend).
  /// Rejoue les slots stoppés par le dernier solo.
  onUnpark: (obj: number) => void;
  onUnsolo: () => void;
  /// UX-015 — fade éditée inline dans la rangée (0-30s, même borne
  /// que le CueInspector).
  onSetCueFade: (id: string, seconds: number) => void;
  /// UX-016 — réordonnement par drag : insertion à l'index cible.
  onMoveCue: (id: string, targetIndex: number) => void;
  /// MEN-07 — duplication de la cue (clic-droit row) : la copie porte
  /// le nom suffixed selon duplicateCue, insérée après l'original.
  onDuplicateCue: (id: string) => void;
  /// MEN-07 — suppression de la cue après confirmation dans la vue.
  onDeleteCue: (id: string) => void;
  /// Présent uniquement dans la fenêtre principale — la conduite déjà
  /// détachée ne peut pas se détacher elle-même (bouton ⧉ du header).
  onDetach?: () => void;
};
