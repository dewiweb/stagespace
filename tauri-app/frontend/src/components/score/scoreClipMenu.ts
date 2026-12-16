/// Construction du menu contextuel clip — extraite de ScoreView pour
/// être testable (ScoreView ne rend pas en jsdom : enfants lazy). Le
/// composant ne fait plus que résoudre la cible et passer la sélection.
///
/// Multi-aware (trou 2 de l'audit CRUD) — convention DAW/NLE : clic
/// droit sur un membre de la multi-sélection = le groupe est conservé
/// et les verbes collectifs (Duplicate/Delete/Glue N clips) remplacent
/// les singuliers ; clic droit ailleurs = sélection remplacée, menu
/// mono-clip inchangé. Les verbes d'entité (Make unique, Detach,
/// Explode) restent mono-cible même en groupe — chaque clip peut
/// référencer une entité différente, collectiviser serait une fausse
/// promesse ; la portée honnête est le clip cliqué.
import type { ContextMenuItem } from '../ui/ContextMenu';
import { useScoreStore, type ScoreClipDoc } from '../../store/useScoreStore';
import { effectiveTrackIds } from '../../utils/scoreResolve';
import { detachLaneFromClip, makeClipUnique, sharedClipCount } from '../../utils/scoreDetach';
import { flattenCueClip, reportFlatten } from '../../utils/scoreFlatten';
import { toast } from '../../store/useToastStore';

/// Résolution de la cible au clic droit — pure : le clip cliqué est-il
/// membre d'une multi-sélection ? Alors les verbes visent le groupe,
/// sinon le seul clip cliqué (la sélection sera remplacée par lui —
/// comportement historique, convention explorateur/DAW).
export function ctxClipTargets(selClipIds: string[], clickedId: string): string[] {
  return selClipIds.length > 1 && selClipIds.includes(clickedId) ? selClipIds : [clickedId];
}

/// Les entrées du menu contextuel d'un clip. `selClipIds` = la
/// multi-sélection courante (au moment du clic droit — le composant
/// l'a déjà validée contre le clip cliqué via ctxClipTargets).
export function clipCtxMenuEntries(opts: {
  clip: ScoreClipDoc;
  trackId?: number;
  selClipIds: string[];
}): ContextMenuItem[] {
  const { clip: c, trackId, selClipIds } = opts;
  const eff = effectiveTrackIds(c);
  const isSlot = c.ref.type === 'slot';
  const isCue = c.ref.type === 'cue';
  const canDetach = isSlot && trackId !== undefined && eff.length > 1;
  const n = sharedClipCount(c.ref);
  const targets = ctxClipTargets(selClipIds, c.id);
  const multi = targets.length > 1;

  const items: ContextMenuItem[] = [
    // Le déliage de couverture n'existe que sur un clip slot —
    // afficher « Détacher Tundefined » désactivé sur les autres
    // types (cue, markers, graph) n'apporte que du bruit.
    ...(isSlot
      ? [
          {
            label: `Detach T${trackId}`,
            disabled: !canDetach,
            title: canDetach
              ? 'Split coverage: this track becomes an independent clip (same move, free placement)'
              : 'Detachable only on a multi-object clip (slot)',
            onClick: () => {
              if (detachLaneFromClip(c.id, trackId!, false)) toast.success(`T${trackId} detached as independent clip`);
            },
          },
          {
            label: `Detach T${trackId} as new move`,
            disabled: !canDetach,
            title: canDetach
              ? 'The track becomes a clip following a NEW move in the bank (content can diverge)'
              : 'Detachable only on a multi-object clip (slot)',
            onClick: () => {
              if (detachLaneFromClip(c.id, trackId!, true)) toast.success(`New move created for T${trackId}`);
            },
          },
        ]
      : []),
    {
      label: `Make unique${n > 1 ? ` (linked ×${n})` : ''}`,
      disabled: !isSlot && !isCue,
      title: isSlot
        ? `Clone the move in the bank — this clip follows the copy, ${n > 1 ? `the other ${n - 1} clip(s) keep the original` : 'edit without affecting the original'}`
        : isCue
          ? 'Duplicate the cue in the cuelist — this clip follows the copy, other references keep the original'
          : 'No entity to duplicate on a marker',
      onClick: () => {
        const id = makeClipUnique(c.id);
        if (id) toast.success(isCue ? 'Cue duplicated in cuelist — clip follows the copy' : 'Move duplicated — clip follows the copy');
      },
    },
    {
      label: 'Explode cue → clips',
      disabled: !isCue,
      title: isCue
        ? 'Materialize the snapshot as an editable arrangement (moves → clips, macros → GLOBALFX) — the original cue stays intact'
        : 'Explode: cue clips only',
      onClick: () => {
        const r = flattenCueClip(c.id);
        if (r) { const rep = reportFlatten(r); toast[rep.kind](rep.message); }
      },
    },
    { separator: true },
    // Verbes collectifs — même sémantique que la MenuBar (MEN-02) :
    // duplicate duplique chaque membre, glue fusionne (le refus est
    // toasté par l'action elle-même, même garde), delete vide le groupe.
    ...(multi
      ? [
          {
            label: `Glue ${targets.length} clips`,
            onClick: () => {
              const reason = useScoreStore.getState().glueClips(targets);
              if (reason) toast.warning(`Glue impossible — ${reason}`);
            },
          },
          {
            label: `Duplicate ${targets.length} clips`,
            onClick: () => {
              const st = useScoreStore.getState();
              for (const id of targets) st.duplicateClip(id);
            },
          },
          {
            label: `Delete ${targets.length} clips`,
            danger: true,
            onClick: () => {
              const st = useScoreStore.getState();
              for (const id of targets) st.removeClip(id);
              st.clearScoreSelection();
            },
          } as ContextMenuItem,
        ]
      : [
          { label: 'Duplicate clip', onClick: () => useScoreStore.getState().duplicateClip(c.id) },
          {
            label: 'Delete',
            danger: true,
            onClick: () => {
              const st = useScoreStore.getState();
              st.removeClip(c.id);
              if (st.selectedClipId === c.id) st.clearScoreSelection();
            },
          } as ContextMenuItem,
        ]),
  ];
  if (isSlot || isCue) {
    items.push(
      { separator: true },
      c.trackIds === undefined
        ? {
            label: 'Freeze coverage',
            title: 'Current coverage becomes an explicit override (stops following the entity)',
            onClick: () => useScoreStore.getState().setClipTrackIds(c.id, eff),
          }
        : {
            label: 'Return to live follow',
            title: 'Coverage derives from the referenced entity again (operator reassignments reflected)',
            onClick: () => useScoreStore.getState().setClipTrackIds(c.id, undefined),
          },
    );
  }
  return items;
}
