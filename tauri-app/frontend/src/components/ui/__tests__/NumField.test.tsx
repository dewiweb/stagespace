/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NumField } from '../NumField';

/// NumField — le scrub est le geste fondamental du design Blender :
/// drag horizontal = valeur, clic simple = édition, bornes respectées.
/// jsdom ne fait pas de layout ni de pointer capture réel — on polyfill
/// setPointerCapture et on simule les events à la main.
function scrub(el: HTMLElement, dx: number, mods: { shift?: boolean; ctrl?: boolean } = {}) {
  fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: 100 + dx, pointerId: 1, shiftKey: mods.shift ?? false, ctrlKey: mods.ctrl ?? false });
  fireEvent.pointerUp(el, { clientX: 100 + dx, pointerId: 1 });
}

beforeAll(() => {
  // jsdom n'implémente ni setPointerCapture ni PointerEvent — sans le
  // polyfill de la classe, testing-library retombe sur un Event nu et
  // clientX/pointerId arrivent null dans les handlers (le scrub est
  // alors intestable). MouseEvent porte déjà clientX/shiftKey/ctrlKey,
  // on n'ajoute que pointerId.
  Element.prototype.setPointerCapture = vi.fn() as never;
  Element.prototype.releasePointerCapture = vi.fn() as never;
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent =
    PointerEventPolyfill as never;
});

describe('NumField — design Blender', () => {
  it('horizontal drag scrubs the value — 1px per step', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    scrub(screen.getByRole('spinbutton'), 10);
    expect(onChange).toHaveBeenCalled();
    // 10px × step 0.1 = +1.0 depuis 1.0 → 2.0 (snappé au step)
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(2.0, 5));
  });

  it('shift-drag is fine control — 10× slower', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    scrub(screen.getByRole('spinbutton'), 10, { shift: true });
    // 10px × 0.1 × 0.1 = +0.1 depuis 1.0 → 1.1
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(1.1, 5));
  });

  it('wheel up increments by step — Blender hover-scroll', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100 });
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(1.1, 5));
  });

  it('wheel down decrements by step', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: 100 });
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(0.9, 5));
  });

  it('shift-wheel is fine control — 10× smaller', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100, shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(1.01, 5));
  });

  it('ctrl-wheel is coarse — 10× step', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100, ctrlKey: true });
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(2.0, 5));
  });

  it('wheel clamps to max', () => {
    const onChange = vi.fn();
    render(<NumField value={9.95} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100 });
    expect(onChange).toHaveBeenLastCalledWith(10);
  });

  it('wheel preventDefaults — the page behind must not scroll', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    // fireEvent retourne false quand l'event est defaultPrevented
    const notPrevented = fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100 });
    expect(notPrevented).toBe(false);
  });

  it('wheel does nothing when disabled', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} max={10} step={0.1} disabled aria-label="test" />);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -100 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clamps to min — no value below the bound', () => {
    const onChange = vi.fn();
    render(<NumField value={0.5} onChange={onChange} min={0} max={10} step={0.1} aria-label="test" />);
    scrub(screen.getByRole('spinbutton'), -200);
    expect(onChange).toHaveBeenLastCalledWith(0);
  });

  it('simple click enters edit mode — no scrub below the 3px threshold', () => {
    const onChange = vi.fn();
    render(<NumField value={2.5} onChange={onChange} min={0} step={0.1} unit="s" aria-label="test" />);
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 101, pointerId: 1 });
    // Le champ d'édition apparaît, pré-rempli de la valeur courante
    const input = screen.getByDisplayValue('2.5');
    expect(input).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('typing + Enter commits the parsed value', () => {
    const onChange = vi.fn();
    render(<NumField value={2.5} onChange={onChange} min={0} step={0.1} aria-label="test" />);
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    const input = screen.getByDisplayValue('2.5');
    fireEvent.change(input, { target: { value: '7.25' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(7.25);
  });

  it('Escape cancels the edit without committing', () => {
    const onChange = vi.fn();
    render(<NumField value={2.5} onChange={onChange} min={0} step={0.1} aria-label="test" />);
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    const input = screen.getByDisplayValue('2.5');
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('nullable: null displays — and empty edit commits null', () => {
    const onChange = vi.fn();
    render(<NumField value={null} onChange={onChange} min={0} step={0.1} nullable aria-label="test" />);
    expect(screen.getByText('—')).toBeInTheDocument();
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    const input = el.querySelector('input')!;
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('arrow keys step the value without entering edit mode', () => {
    const onChange = vi.fn();
    render(<NumField value={1.0} onChange={onChange} min={0} step={0.5} aria-label="test" />);
    const el = screen.getByRole('spinbutton');
    fireEvent.keyDown(el, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(1.5);
    fireEvent.keyDown(el, { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith(0.5);
  });
});
