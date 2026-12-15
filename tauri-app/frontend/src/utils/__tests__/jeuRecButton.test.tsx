/// <reference types="vitest/globals" />
/// REC dans la surface Jeu — le punch-in est une décision musicale prise
/// à l'instant, là où le busking se joue. Contrat arrêté après analyse
/// systémique (acte recorder 2026-12) :
///  - toggle persistant : ⏺ dimmé au repos (découvrable — on ne peut pas
///    frapper ce qu'on ne voit pas), rouge pulsant pendant la prise
///  - feedback de prise : elapsed + nombre d'actions captées — en Jeu il
///    n'y a pas de curseur qui déroule, l'aveuglement (T8) se paie cash
///  - punch-out DÉCOUPLÉ du transport ('stop-live') : en live on n'arrête
///    jamais la musique pour arrêter d'enregistrer — le couplage
///    magnétophone reste la sémantique de la surface Score (studio),
///    pas de la surface de jeu.
import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { doRehearsal, doSlot } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { useScoreStore } from '../../store/useScoreStore';
import { useRecorderStore } from '../../store/useRecorderStore';
import { useGraphStore, getInvokeCalls, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { RecIndicator } from '../../components/jeu/RecIndicator';

const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("stop-live — punch-out découplé du transport", () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false, takeEvents: 0 });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  it('clôt la prise et matérialise, mais NE stoppe PAS le transport', async () => {
    doRehearsal('record');
    doSlot(1);
    useScoreStore.setState({ playing: true });
    clearInvokeCalls();
    doRehearsal('stop-live');
    await settle(50);
    // Prise clôturée et matérialisée — rien de perdu.
    expect(rehearsalState.recording).toBe(false);
    expect(useScoreStore.getState().clips.length).toBe(1);
    // Le transport roule toujours — la musique ne s'arrête pas parce
    // qu'on arrête de capter.
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(false);
    // Mais le rolling de soutien de prise est désarmé — la partition
    // retrouve sa physique normale (fin de contenu = fin du transport).
    const rolling = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_rolling');
    expect(rolling.some((c) => c.args?.rolling === false)).toBe(true);
  });

  it('stop couplé (magnétophone Score) — inchangé : le transport s\'arrête', async () => {
    doRehearsal('record');
    doSlot(1);
    clearInvokeCalls();
    doRehearsal('stop');
    await settle(50);
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(true);
  });
});

describe('RecIndicator — toggle persistant dans la barre Jeu', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false, takeEvents: 0 });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  it('au repos : bouton dimmé VISIBLE (découvrable), pas un trou dans la barre', () => {
    render(<RecIndicator />);
    const btn = screen.getByRole('button');
    expect(btn).toBeTruthy();
    expect(btn.textContent).toContain('⏺');
  });

  it('clic au repos → punch-in (la prise s\'arme)', () => {
    render(<RecIndicator />);
    fireEvent.click(screen.getByRole('button'));
    expect(rehearsalState.recording).toBe(true);
    expect(useRecorderStore.getState().scoreRecording).toBe(true);
  });

  it('pendant la prise : elapsed + compteur d\'actions affichés', () => {
    useRecorderStore.setState({ scoreRecording: true, scoreSince: Date.now() - 5000, takeEvents: 7 });
    render(<RecIndicator />);
    const btn = screen.getByRole('button');
    // 7 actions captées — l'opérateur sait que la prise n'est pas vide.
    expect(btn.textContent).toContain('7');
    // elapsed — pas de curseur visible en Jeu, le temps doit être là.
    expect(btn.textContent).toMatch(/\d{1,2}:\d{2}/);
  });

  it('clic pendant la prise → punch-out DÉCOUPLÉ (stop-live), le transport survit', async () => {
    useRecorderStore.setState({ scoreRecording: true, scoreSince: Date.now() - 5000 });
    rehearsalState.recording = true;
    rehearsalState.t0 = Date.now() - 5000;
    rehearsalState.anchorMs = 0;
    useScoreStore.setState({ playing: true });
    render(<RecIndicator />);
    clearInvokeCalls();
    fireEvent.click(screen.getByRole('button'));
    await settle(50);
    expect(rehearsalState.recording).toBe(false);
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(false);
  });
});

describe('compteur d\'actions de la prise', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false, takeEvents: 0 });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  it('chaque action captée incrémente takeEvents — reset au punch-in', () => {
    doRehearsal('record');
    expect(useRecorderStore.getState().takeEvents).toBe(0);
    doSlot(1);
    expect(useRecorderStore.getState().takeEvents).toBe(1);
    doSlot(1);
    expect(useRecorderStore.getState().takeEvents).toBe(2);
  });

  it('hors prise, rien ne compte', () => {
    doSlot(1);
    expect(useRecorderStore.getState().takeEvents).toBe(0);
  });
});
