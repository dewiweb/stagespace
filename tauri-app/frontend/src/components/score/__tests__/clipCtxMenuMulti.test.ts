/// <reference types="vitest/globals" />
/// Verrou du menu contextuel clip multi-aware — trou 2 de l'audit CRUD :
/// le clic droit sur un clip REMPLAÇAIT toujours la sélection par le clip
/// cliqué — impossible de gluer/dupliquer/supprimer un groupe au clic
/// droit alors que le menu principal et le clavier le permettent (MEN-02
/// parlait déjà multi). Convention DAW/NLE transversale : clic droit sur
/// un membre de la multi-sélection = le groupe est conservé et les
/// verbes collectifs apparaissent ; clic droit ailleurs = sélection
/// remplacée (comportement inchangé).
import { describe, expect, it, beforeEach } from 'vitest';
import { ctxClipTargets, clipCtxMenuEntries } from '../scoreClipMenu';
import { useScoreStore, type ScoreClipDoc } from '../../../store/useScoreStore';
import { resetStore } from '../../../store/__tests__/testHelpers';

const mkClip = (id: string, startMs = 0, trackIds = [1]): ScoreClipDoc => ({
  id,
  ref: { type: 'slot', slotId: 's1' },
  startMs,
  durationMs: 10000,
  trackIds,
} as ScoreClipDoc);

function setupClips(ids: string[] = ['c1', 'c2', 'c3']) {
  useScoreStore.setState({
    clips: ids.map((id, i) => mkClip(id, i * 12000)),
    durationMs: 120000,
    selClipIds: [],
    selectedClipId: null,
  } as never);
}

/// Extrait les labels non-séparateur d'une liste d'items.
function labelsOf(items: ReturnType<typeof clipCtxMenuEntries>): string[] {
  return items.filter((it) => !('separator' in it && it.separator)).map((it) => ('label' in it ? it.label : ''));
}

describe('ctxClipTargets — la résolution de sélection au clic droit', () => {
  it('clic droit sur un clip hors sélection → cible le seul clip cliqué', () => {
    expect(ctxClipTargets(['c1', 'c2'], 'c3')).toEqual(['c3']);
  });

  it('clic droit sur un membre d une multi-sélection → cible tout le groupe', () => {
    expect(ctxClipTargets(['c1', 'c2', 'c3'], 'c2')).toEqual(['c1', 'c2', 'c3']);
  });

  it('sélection simple (len 1) → pas de groupe, même si le clip en est membre', () => {
    expect(ctxClipTargets(['c1'], 'c1')).toEqual(['c1']);
  });

  it('sélection vide → le clip cliqué seul', () => {
    expect(ctxClipTargets([], 'c1')).toEqual(['c1']);
  });
});

describe('clipCtxMenuEntries — les verbes collectifs du menu clip', () => {
  beforeEach(() => {
    resetStore();
    setupClips();
  });

  it('mono-cible : les verbes restent singuliers — pas d entrée glue', () => {
    const clip = useScoreStore.getState().clips[0];
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: [] });
    const labels = labelsOf(items);
    expect(labels).toContain('Duplicate clip');
    expect(labels).toContain('Delete');
    expect(labels.some((l) => l.startsWith('Glue'))).toBe(false);
    expect(labels.some((l) => l.includes('3 clips'))).toBe(false);
  });

  it('multi-cible : Duplicate/Delete portent le compte du groupe, Glue apparaît', () => {
    const clip = useScoreStore.getState().clips[0];
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: ['c1', 'c2', 'c3'] });
    const labels = labelsOf(items);
    expect(labels).toContain('Duplicate 3 clips');
    expect(labels).toContain('Delete 3 clips');
    expect(labels.some((l) => l.startsWith('Glue 3 clips'))).toBe(true);
    // Les verbes singuliers n'apparaissent plus — pas de double porte
    // ambiguë sur la portée du geste.
    expect(labels).not.toContain('Duplicate clip');
  });

  it('« Delete N clips » supprime tout le groupe du document', () => {
    const clip = useScoreStore.getState().clips[0];
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: ['c1', 'c2'] });
    const del = items.find((it) => 'label' in it && it.label === 'Delete 2 clips');
    expect(del).toBeDefined();
    (del as { onClick: () => void }).onClick();
    const rest = useScoreStore.getState().clips.map((c) => c.id);
    expect(rest).toEqual(['c3']);
  });

  it('« Duplicate N clips » duplique chaque membre — le document grandit de N', () => {
    const clip = useScoreStore.getState().clips[0];
    const before = useScoreStore.getState().clips.length;
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: ['c1', 'c2'] });
    const dup = items.find((it) => 'label' in it && it.label === 'Duplicate 2 clips');
    (dup as { onClick: () => void }).onClick();
    expect(useScoreStore.getState().clips.length).toBe(before + 2);
  });

  it('« Glue N clips » fusionne le groupe en un seul clip', () => {
    const clip = useScoreStore.getState().clips[0];
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: ['c1', 'c2'] });
    const glue = items.find((it) => 'label' in it && typeof it.label === 'string' && it.label.startsWith('Glue'));
    expect(glue).toBeDefined();
    (glue as { onClick: () => void }).onClick();
    const rest = useScoreStore.getState().clips;
    // c1+c2 fusionnés — il reste le fusionné + c3.
    expect(rest.length).toBe(2);
    expect(rest.some((c) => c.id === 'c3')).toBe(true);
  });

  it('clic droit membre du groupe : les verbes d entité (make unique, detach) visent le clip cliqué seul — portée honnête', () => {
    const clip = useScoreStore.getState().clips[0];
    const items = clipCtxMenuEntries({ clip: clip as never, selClipIds: ['c1', 'c2', 'c3'] });
    const labels = labelsOf(items);
    // Make unique reste singulier — il porte sur l'entité du clip
    // cliqué, pas sur le groupe (chaque clip peut référencer une
    // entité différente : collectiviser serait une fausse promesse).
    expect(labels.some((l) => l.startsWith('Make unique'))).toBe(true);
  });
});
