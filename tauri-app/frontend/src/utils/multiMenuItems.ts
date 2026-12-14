/// Items du menu contextuel MULTI-SÉLECTION (marquee viewer 3D) — les
/// verbes à étendue du neutre (drag/rotate/scale) manipulent déjà le
/// groupe en mouvement ; ce menu couvre les verbes d'ÉTAT du groupe :
/// figer la formation en pose (auto-nommée, renommable ensuite dans
/// l'inspecteur de pose), écrire les origines en une passe, park/release
/// groupés. Même logique de construction que objectMenuItems — les deux
/// surfaces (radar 2D, scène 3D) partagent ce builder.
///
/// Doctrine namespace : la sélection est en obj_index (espace wire),
/// les poses/trackpos parlent track_id (espace opérateur) — conversion
/// obligatoire par manualOscIds à chaque verbe.
import type { ContextMenuItem } from '../components/ui/ContextMenu';
import {
  doClearPosition, doPark, doUnpark, doAttention, doSetTrackPosition, doPoseCapture,
} from './liveActionsSpatial';
import { useGraphStore } from '../store/useGraphStore';
import { usePoseStore } from '../store/usePoseStore';
import { toast } from './toast-helpers';

/// Premier nom `capture-N` libre — l'utilisateur renomme ensuite dans
/// l'inspecteur de pose (renamePose y est déjà). Le nom ne doit pas
/// bloquer le geste live : capturer vite, nommer à tête reposée.
function nextCaptureName(): string {
  const taken = new Set(usePoseStore.getState().poses.map((p) => p.name));
  for (let n = 1; ; n++) {
    if (!taken.has(`capture-${n}`)) return `capture-${n}`;
  }
}

/// Release applicable selon la source de contrôle — miroir de la table
/// mono-objet (OVERRIDE_RELEASE) étendue au groupe : chaque membre
/// reçoit la libération que son état commande.
function releaseOf(src: string): 'clear' | 'unpark' | 'attention' | null {
  switch (src) {
    case 'manual':
    case 'hold':
      return 'clear';
    case 'park':
      return 'unpark';
    case 'freeze':
      return 'attention';
    default:
      return null;
  }
}

export function buildMultiMenuItems(objs: number[]): ContextMenuItem[] {
  const st = useGraphStore.getState();
  const n = objs.length;
  const states = objs.map((o) => st.objectStates[o] ?? 'track');
  const positions = objs.map((o) => st.emittedPositions[o]);
  const tracks = objs.map((o) => st.manualOscIds[o]);

  // ── Capture pose — les tracks mappées seules (une track non patchée
  //    n'a rien à y faire ; la conversion filtre les obj_index sans
  //    identité opérateur).
  const captureTracks = tracks.filter((t): t is number => t != null);

  // ── Origins — membres avec une position live connue. Les skips sont
  //    rapportés dans le toast et le titre : jamais d'origine inventée.
  const originMembers = objs
    .map((o, i) => ({ obj: o, track: tracks[i], pos: positions[i] }))
    .filter((m): m is { obj: number; track: number; pos: [number, number, number] } =>
      m.track != null && m.pos != null,
    );

  // ── Park — tous parkés → verbe inverse ; sinon park des non-parkés.
  const allParked = states.every((s) => s === 'park');
  const unparkedCount = states.filter((s) => s !== 'park').length;

  // ── Release — membres dont la source a une libération.
  const releasable = objs
    .map((o, i) => ({ obj: o, kind: releaseOf(states[i]) }))
    .filter((m) => m.kind !== null);

  return [
    {
      label: `Capture pose — ${captureTracks.length} track${captureTracks.length > 1 ? 's' : ''}`,
      disabled: captureTracks.length === 0,
      title:
        captureTracks.length === 0
          ? 'No patched track in this selection'
          : 'Capture the live positions of the selection into a new auto-named pose — rename it later in the pose inspector',
      onClick: () => {
        doPoseCapture(nextCaptureName(), captureTracks, 'multi-menu');
      },
    },
    {
      label: `Set origins here — ${n} track${n > 1 ? 's' : ''}`,
      disabled: originMembers.length === 0,
      title:
        originMembers.length === 0
          ? 'No emitted position yet for any member — origins cannot be invented'
          : originMembers.length < n
            ? `${n - originMembers.length} member(s) have no emitted position yet — they will be skipped, not invented`
            : 'Make the current positions the track origins — where panic and revert return these objects',
      onClick: () => {
        for (const m of originMembers) {
          doSetTrackPosition(m.track, m.pos[0], m.pos[1], m.pos[2]);
        }
        if (originMembers.length < n) {
          toast.warning(
            `Origins set for ${originMembers.length}/${n} tracks — ${n - originMembers.length} had no live position`,
          );
        } else {
          toast.success(`Origins set — ${originMembers.length} track${originMembers.length > 1 ? 's' : ''}`);
        }
      },
    },
    { separator: true },
    {
      label: allParked
        ? `Unpark — ${n} object${n > 1 ? 's' : ''}`
        : `Park — ${n} object${n > 1 ? 's' : ''}`,
      title: allParked
        ? 'Unfreeze every member of the selection'
        : unparkedCount < n
          ? `Freeze the ${unparkedCount} unparked member(s) — parked members stay parked`
          : 'Freeze every member — they survive cue recalls, panic and arm',
      onClick: () => {
        objs.forEach((o, i) => {
          if (allParked) doUnpark(o, 'multi-menu');
          else if (states[i] !== 'park') doPark(o, 'multi-menu');
        });
      },
    },
    {
      label: `Release — ${n} object${n > 1 ? 's' : ''}`,
      disabled: releasable.length === 0,
      title:
        releasable.length === 0
          ? 'Nothing to release — no member is overridden'
          : `Release ${releasable.length} overridden member(s) per their control source — manual/hold cleared, park unparked, attention lifted`,
      onClick: () => {
        let attentionLifted = false;
        for (const m of releasable) {
          if (m.kind === 'clear') doClearPosition(m.obj);
          else if (m.kind === 'unpark') doUnpark(m.obj, 'multi-menu');
          else if (m.kind === 'attention' && !attentionLifted) {
            attentionLifted = true;
            doAttention(null, 'multi-menu');
          }
        }
      },
    },
  ];
}

/// Arbitrage clic-droit — le geste vise un objet : si cet objet est
/// membre d'une multi-sélection (≥ 2), le menu est celui du groupe ;
/// sinon le menu mono-objet historique. La sélection n'est JAMAIS
/// modifiée par le clic-droit ici (le neutre a ses propres gestes).
export function menuScopeFor(obj: number, manipSelection: Set<number>): 'multi' | 'single' {
  return manipSelection.size >= 2 && manipSelection.has(obj) ? 'multi' : 'single';
}
