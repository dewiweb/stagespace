/// <reference types="vitest/globals" />
///
/// Frictions résiduelles acte 14 (ROADTRIP) —
/// 1. la vue doit suivre les seeks à l'arrêt : un curseur qui saute
///    hors du champ sans réaction de la fenêtre = « j'ai appuyé et
///    rien ne s'est passé ». Le toggle follow est scopé lecture
///    (« Suivi du playhead en lecture ») — la navigation explicite
///    amène TOUJOURS le curseur dans le champ.
/// 2. la navigation par événements doit chaîner immédiatement : deux
///    clics rapides ne doivent pas calculer le second saut depuis le
///    curseur stale du premier.
import { describe, it, expect, beforeEach } from 'vitest';
import { followScrollTarget } from '../scoreUtils';
import { useScoreStore } from '../../../store/useScoreStore';
import { doScoreJumpEvent } from '../../../utils/liveActionsRehearsal';
import { clearInvokeCalls, setInvokeResponse } from '../../../test/setup';

describe('followScrollTarget — la vue suit les seeks', () => {
  const vw = { scrollLeft: 1000, clientWidth: 800 };

  it('en lecture avec follow : page-flip quand le curseur sort des marges', () => {
    // Curseur au-delà du bord droit (marge 60) → ré-ancre à 20%.
    const target = followScrollTarget({ x: 1000 + 800 + 10, ...vw, playing: true, follow: true });
    expect(target).not.toBeNull();
    // Dans le champ → pas de scroll.
    expect(followScrollTarget({ x: 1200, ...vw, playing: true, follow: true })).toBeNull();
  });

  it('en lecture sans follow : jamais de scroll', () => {
    expect(followScrollTarget({ x: 99999, ...vw, playing: true, follow: false })).toBeNull();
  });

  it('à l arrêt : un curseur sauté hors du champ ramène la vue — même sans follow', () => {
    // Le cas de la friction : seek loin hors du champ, la vue doit suivre.
    const target = followScrollTarget({ x: 5000, ...vw, playing: false, follow: true });
    expect(target).not.toBeNull();
    // Le toggle est scopé lecture — la navigation explicite prime toujours.
    const target2 = followScrollTarget({ x: 5000, ...vw, playing: false, follow: false });
    expect(target2).not.toBeNull();
  });

  it('à l arrêt : un curseur dans le champ ne bouge pas la vue', () => {
    expect(followScrollTarget({ x: 1200, ...vw, playing: false, follow: true })).toBeNull();
  });

  it('le ré-ancrage place le curseur à ~20% du bord gauche', () => {
    const target = followScrollTarget({ x: 5000, ...vw, playing: false, follow: true });
    expect(target).toBe(Math.max(0, 5000 - 800 * 0.2));
  });
});

describe('doScoreJumpEvent — chaînage immédiat des sauts', () => {
  beforeEach(() => {
    clearInvokeCalls();
    setInvokeResponse('score_timeline_seek', undefined);
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ playing: false, cursorMs: 1000 });
  });

  it('deux sauts rapides enchaînent — le second part de la cible du premier', async () => {
    // Deux clips : bornes à 500/2000 et 3000/4000 → depuis 1000, le
    // prochain repère est 2000, puis 3000. Sans chaînage optimiste, le
    // second appel lit cursorMs=1000 (stale) et recible 2000 — no-op.
    useScoreStore.setState({
      clips: [
        { id: 'a', startMs: 500, durationMs: 1500, ref: { type: 'slot', slotId: 's' } },
        { id: 'b', startMs: 3000, durationMs: 1000, ref: { type: 'slot', slotId: 's' } },
      ] as never,
    });

    doScoreJumpEvent(1, 'test');
    doScoreJumpEvent(1, 'test'); // clic rapide — avant tout roundtrip IPC
    await new Promise((r) => setTimeout(r, 30));

    expect(useScoreStore.getState().cursorMs).toBe(3000);
  });

  it('un seek arrière depuis une cible optimiste enchaîne aussi', async () => {
    useScoreStore.setState({
      clips: [
        { id: 'a', startMs: 500, durationMs: 1500, ref: { type: 'slot', slotId: 's' } },
        { id: 'b', startMs: 3000, durationMs: 1000, ref: { type: 'slot', slotId: 's' } },
      ] as never,
    });

    doScoreJumpEvent(1, 'test'); // → 2000
    doScoreJumpEvent(1, 'test'); // → 3000
    doScoreJumpEvent(-1, 'test'); // retour ← 2000 (borne strictement avant 3000)
    await new Promise((r) => setTimeout(r, 30));

    expect(useScoreStore.getState().cursorMs).toBe(2000);
  });
});
