/// <reference types="vitest/globals" />
/// Verrou de la visualisation des clips OUVERTS (prise en cours) —
/// le P1 mesuré au roadtrip acte 14 : le clip ouvert a durationMs null,
/// le rendu le classait « ponctuel » et rien ne grandissait avec le
/// curseur — la prise était invisible pendant le jeu. Le rendu doit
/// montrer la région qui s'étire, avec un visage « en cours d'écriture »
/// (bord droit danger, pas de poignées, non interactif) — la tête
/// d'écriture n'est pas encore un objet éditable.
import { describe, expect, it, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { ScoreClipBlock } from '../ScoreClipBlock';
import type { ScoreClipDoc } from '../../../store/useScoreStore';
import { doRehearsal, doSlot } from '../../../utils/liveActions';
import { rehearsalState } from '../../../utils/liveActionsShared';
import { writeThroughAbort, writeThroughOpenClipIds } from '../../../utils/writeThroughTake';
import { useScoreStore } from '../../../store/useScoreStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../../store/__tests__/testHelpers';

const noop = () => {};
const ms2px = (ms: number) => ms / 10;

function slotClip(durationMs: number | undefined): ScoreClipDoc {
  return {
    id: 'c1',
    startMs: 1000,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ref: { type: 'slot', slotId: 's1' },
  } as ScoreClipDoc;
}

function renderBlock(clip: ScoreClipDoc, recording: boolean) {
  const { container } = render(
    <ScoreClipBlock
      clip={clip}
      label="Orbit Ensemble"
      orphan={false}
      selected={false}
      top={0}
      h={20}
      ms2px={ms2px}
      fades={{ inMs: 1000, outMs: 1500 }}
      recording={recording}
      onPointerDown={noop as never}
      onPointerMove={noop as never}
      onPointerUp={noop as never}
    />,
  );
  return container;
}

describe('ScoreClipBlock — visage « en cours d\'enregistrement »', () => {
  it('clip ouvert rendu avec durée vivante : bloc plein MAIS bord droit danger (tête d\'écriture)', () => {
    const container = renderBlock(slotClip(5000), true);
    const body = container.querySelector('.cursor-grab, [data-recording]') as HTMLElement;
    expect(body).not.toBeNull();
    // La tête d'écriture est marquée — bord danger visible.
    const html = container.innerHTML;
    expect(html).toContain('stagespace-danger');
  });

  it('pas de queue fade-out pendant l\'enregistrement — la fin n\'existe pas encore', () => {
    const container = renderBlock(slotClip(5000), true);
    // Le wedge fade-out (clipPath triangle) ne doit pas être rendu.
    const wedge = container.querySelector('[style*="clip-path"], [style*="clipPath"]');
    expect(wedge).toBeNull();
  });

  it('pas de poignée de resize pendant l\'enregistrement — le bord suit le curseur, pas la souris', () => {
    const container = renderBlock(slotClip(5000), true);
    const handle = container.querySelector('.cursor-ew-resize');
    expect(handle).toBeNull();
  });

  it('le bloc en cours d\'écriture est non interactif — pas un objet éditable tant que la prise roule', () => {
    const container = renderBlock(slotClip(5000), true);
    const body = container.querySelector('[data-recording]') as HTMLElement;
    expect(body).not.toBeNull();
    expect(body.className).toContain('pointer-events-none');
  });

  it('régression — clip fermé (recording absent) : poignée resize et queue fade-out présentes', () => {
    const { container } = render(
      <ScoreClipBlock
        clip={slotClip(5000)}
        label="Orbit Ensemble"
        orphan={false}
        selected={false}
        top={0}
        h={20}
        ms2px={ms2px}
        fades={{ inMs: 1000, outMs: 1500 }}
        onPointerDown={noop as never}
        onPointerMove={noop as never}
        onPointerUp={noop as never}
      />,
    );
    expect(container.querySelector('.cursor-ew-resize')).not.toBeNull();
  });
});

const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

describe('writeThroughOpenClipIds — exposition des clips ouverts au rendu', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    writeThroughAbort();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ durationMs: 90000 });
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1] } as never);
  });

  it('le clip écrit pendant la prise est exposé comme ouvert', () => {
    doRehearsal('record');
    expect(writeThroughOpenClipIds().size).toBe(0);
    doSlot(1);
    const clip = useScoreStore.getState().clips[0];
    expect(writeThroughOpenClipIds().has(clip.id)).toBe(true);
  });

  it('le punch-out vide l\'ensemble — le clip fermé n\'est plus ouvert', () => {
    doRehearsal('record');
    doSlot(1);
    const clip = useScoreStore.getState().clips[0];
    expect(writeThroughOpenClipIds().has(clip.id)).toBe(true);
    doRehearsal('stop-live');
    expect(writeThroughOpenClipIds().size).toBe(0);
    // …et le clip a reçu sa durée réelle à la clôture.
    expect(useScoreStore.getState().clips[0].durationMs).toBeGreaterThan(0);
  });

  it('hors prise, l\'ensemble est vide même avec des clips dans la partition', () => {
    useScoreStore.getState().addClip({ type: 'slot', slotId: 's1' }, 5000, { durationMs: 3000 });
    expect(writeThroughOpenClipIds().size).toBe(0);
  });
});
