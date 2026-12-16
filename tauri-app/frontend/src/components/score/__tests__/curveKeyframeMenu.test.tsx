/// <reference types="vitest/globals" />
/// Verrou du menu contextuel des keyframes — trou mesuré à l'audit
/// CRUD : le clic droit sur un keyframe SUPPRIMAIT immédiatement, sans
/// menu, sans confirmation — la seule surface de l'app où le clic droit
/// détruit au lieu de proposer. La convention transversale (clips,
/// cues, pads, markers) : clic droit = menu, la destruction est un
/// acte intentionnel labellé. Le menu expose aussi les interps — le
/// menu enseigne, même philosophie que la MenuBar.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { CurveEditor } from '../CurveEditor';
import type { ScoreKeyframe } from '../../../store/useScoreStore';

const PARAM = { id: 'envelope', min: 0, max: 1, def: 1 };

const KFS: ScoreKeyframe[] = [
  { t: 0, v: 1, interp: 'linear' },
  { t: 500, v: 0.5, interp: 'linear' },
  { t: 1000, v: 1, interp: 'linear' },
];

function renderEditor(kfs: ScoreKeyframe[] | undefined = KFS.map((k) => ({ ...k })), onCurve = vi.fn()) {
  const utils = render(<CurveEditor kfs={kfs} endMs={1000} param={PARAM} onCurve={onCurve} />);
  return { ...utils, onCurve };
}

/// Les keyframes sont les circles r=5 (les poignées de tangente sont r=4).
function keyframeCircles(container: HTMLElement) {
  return [...container.querySelectorAll('circle')].filter((c) => c.getAttribute('r') === '5');
}

/// jsdom n'a pas PointerEvent — fireEvent.pointerDown perd button/shiftKey
/// (fallback plain Event, le handler sort au test `button !== 0`). Un
/// MouseEvent typé 'pointerdown' porte les deux : React délègue au type.
function pointerDown(el: Element, init: MouseEventInit = { button: 0 }) {
  fireEvent(el, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, ...init }));
}

describe('menu contextuel des keyframes — le clic droit propose, ne détruit pas', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    // jsdom n'implémente pas pointer capture — sans ce polyfill le
    // handler de drag des keyframes jette avant setSelection, et la
    // multi-sélection au shift+clic devient intestable. No-op suffit :
    // les tests ne vérifient pas la capture, juste la sélection.
    if (typeof Element.prototype.setPointerCapture !== 'function') {
      Element.prototype.setPointerCapture = () => {};
      Element.prototype.releasePointerCapture = () => {};
    }
  });
  afterEach(cleanup);

  it('clic droit sur un keyframe : aucune suppression immédiate — onCurve n est pas appelé', () => {
    const { container, onCurve } = renderEditor();
    const circles = keyframeCircles(container);
    expect(circles.length).toBe(3);
    fireEvent.contextMenu(circles[1]);
    // Le verrou du trou : avant la réparation, ce clic droit appelait
    // onCurve avec le keyframe filtré — destruction instantanée.
    expect(onCurve).not.toHaveBeenCalled();
  });

  it('clic droit ouvre un menu proposant « Delete keyframe » — la destruction devient intentionnelle', () => {
    const { container } = renderEditor();
    fireEvent.contextMenu(keyframeCircles(container)[1]);
    expect(screen.getByText('Delete keyframe')).toBeTruthy();
  });

  it('« Delete keyframe » dans le menu supprime le keyframe ciblé — même résultat qu avant, par acte choisi', () => {
    const { container, onCurve } = renderEditor();
    fireEvent.contextMenu(keyframeCircles(container)[1]);
    fireEvent.click(screen.getByText('Delete keyframe'));
    expect(onCurve).toHaveBeenCalledTimes(1);
    const next = onCurve.mock.calls[0][0] as ScoreKeyframe[];
    expect(next.length).toBe(2);
    expect(next.some((k) => k.t === 500)).toBe(false);
  });

  it('supprimer l avant-dernier keyframe laisse une courbe à un point — un seul point reste une courbe', () => {
    const two: ScoreKeyframe[] = [
      { t: 0, v: 1, interp: 'linear' },
      { t: 1000, v: 0.5, interp: 'linear' },
    ];
    const { container, onCurve } = renderEditor(two);
    fireEvent.contextMenu(keyframeCircles(container)[0]);
    fireEvent.click(screen.getByText('Delete keyframe'));
    const next = onCurve.mock.calls[0][0] as ScoreKeyframe[];
    expect(next.length).toBe(1);
  });

  it('clic droit sur un keyframe non sélectionné le sélectionne — la toolbar interp apparaît', () => {
    const { container } = renderEditor();
    // Pas de sélection initiale : pas de sélecteur d'interp.
    expect(screen.queryByText('lin')).toBeNull();
    fireEvent.contextMenu(keyframeCircles(container)[1]);
    // La sélection du point survit à l'ouverture du menu : la toolbar
    // interp est révélée — cohérent avec le clic gauche.
    expect(screen.getByText('lin')).toBeTruthy();
  });

  it('multi-sélection : le menu propose « Delete N keyframes » et supprime tout le groupe', () => {
    const { container, onCurve } = renderEditor();
    const circles = keyframeCircles(container);
    // Sélectionne les deux premiers (clic puis shift+clic).
    pointerDown(circles[0], { button: 0 });
    pointerDown(circles[1], { button: 0, shiftKey: true });
    // Clic droit sur un membre de la sélection — le groupe est conservé.
    fireEvent.contextMenu(circles[1]);
    expect(screen.getByText('Delete 2 keyframes')).toBeTruthy();
    fireEvent.click(screen.getByText('Delete 2 keyframes'));
    const next = onCurve.mock.calls[onCurve.mock.calls.length - 1][0] as ScoreKeyframe[] | undefined;
    // Un seul survivant : le keyframe à t=1000.
    expect(next).toBeDefined();
    expect((next as ScoreKeyframe[]).length).toBe(1);
    expect((next as ScoreKeyframe[])[0].t).toBe(1000);
  });

  it('clic droit hors sélection multi : la sélection est remplacée — delete vise le seul point cliqué', () => {
    const { container } = renderEditor();
    const circles = keyframeCircles(container);
    pointerDown(circles[0], { button: 0 });
    pointerDown(circles[1], { button: 0, shiftKey: true });
    // Clic droit sur le 3e, hors sélection — convention DAW : remplace.
    fireEvent.contextMenu(circles[2]);
    expect(screen.getByText('Delete keyframe')).toBeTruthy();
    expect(screen.queryByText('Delete 2 keyframes')).toBeNull();
  });

  it('le menu expose les interps — cliquer « smooth » convertit la sélection', () => {
    const { container, onCurve } = renderEditor();
    fireEvent.contextMenu(keyframeCircles(container)[1]);
    fireEvent.click(screen.getByText('smooth'));
    expect(onCurve).toHaveBeenCalledTimes(1);
    const next = onCurve.mock.calls[0][0] as ScoreKeyframe[];
    expect(next.find((k) => k.t === 500)?.interp).toBe('smooth');
    // Les autres keyframes sont inchangés.
    expect(next.find((k) => k.t === 0)?.interp).toBe('linear');
  });
});
