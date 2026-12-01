/// <reference types="vitest/globals" />

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Slider from '../ui/Slider';
import Modal from '../ui/Modal';
import IconButton from '../ui/IconButton';
import { closeTopModal, isModalOpen } from '../../utils/modalGuard';

describe('ui/Slider — réimplémentation Blender (NumField)', () => {
  beforeAll(() => {
    // Même polyfill que les tests NumField — jsdom n'a pas PointerEvent.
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

  it('renders label + formatted value (row layout)', () => {
    const onChange = vi.fn();
    render(
      <Slider label="Speed" value={1.5} min={0} max={4} step={0.1} onChange={onChange} unit="x" />,
    );
    expect(screen.getByText('Speed')).toBeInTheDocument();
    expect(screen.getByText('1.5x')).toBeInTheDocument();
  });

  it('horizontal drag scrubs the value — continuous onChange comme le range historique', () => {
    const onChange = vi.fn();
    render(
      <Slider label="Speed" value={1.5} min={0} max={4} step={0.1} onChange={onChange} unit="x" />,
    );
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 110, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 110, pointerId: 1 });
    // 10px × 0.1 = +1.0 depuis 1.5 → 2.5
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(2.5, 5));
  });

  it('renders stack layout with live styling', () => {
    render(
      <Slider layout="stack" label="Yaw" value={90} min={-180} max={180} step={5}
        onChange={() => {}} unit="°" live decimals={0} />,
    );
    expect(screen.getByText('90°')).toBeInTheDocument();
  });

  it('bare layout renders the unified field — la valeur vit dedans (Blender), pas de chrome externe', () => {
    render(
      <Slider layout="bare" value={0.5} min={0} max={1} step={0.05} onChange={() => {}} />,
    );
    expect(screen.getByText('0.50')).toBeInTheDocument();
    // Plus aucun range HTML — le scrub est le contrôle
    expect(document.querySelector('input[type="range"]')).not.toBeInTheDocument();
  });

  it('click enters edit mode, Enter commits beyond max (soft-bound)', () => {
    const onChange = vi.fn();
    render(
      <Slider label="Duration" value={30} min={0.5} max={60} step={0.5} editable onChange={onChange} unit="s" />,
    );
    const el = screen.getByRole('spinbutton');
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    const field = screen.getByDisplayValue('30.0');
    fireEvent.change(field, { target: { value: '120' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    // La saisie n'est pas clampée au max du scrub (pas de plafond backend)
    expect(onChange).toHaveBeenCalledWith(120);
  });

  it('Esc cancels without committing, blur clamps to min', () => {
    const onChange = vi.fn();
    render(
      <Slider label="Duration" value={30} min={0.5} max={60} step={0.5} editable onChange={onChange} unit="s" />,
    );
    const open = () => {
      const el = screen.getByRole('spinbutton');
      fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
      fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    };
    open();
    fireEvent.keyDown(screen.getByDisplayValue('30.0'), { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    open();
    const field = screen.getByDisplayValue('30.0');
    fireEvent.change(field, { target: { value: '0.1' } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith(0.5);
  });
});

describe('ui/Modal', () => {
  it('registers in modalGuard stack and Esc-equivalent closes it', () => {
    const onClose = vi.fn();
    const { unmount } = render(<Modal title="Test" onClose={onClose}>content</Modal>);
    expect(isModalOpen()).toBe(true);
    expect(closeTopModal()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(isModalOpen()).toBe(false);
  });

  it('overlay click calls onClose', () => {
    const onClose = vi.fn();
    const { container } = render(<Modal onClose={onClose}>content</Modal>);
    fireEvent.click(container.firstChild as HTMLElement);
    expect(onClose).toHaveBeenCalled();
  });

  it('overlay click does not close when closeOnOverlay=false', () => {
    const onClose = vi.fn();
    const { container } = render(
      <Modal onClose={onClose} closeOnOverlay={false}>content</Modal>,
    );
    fireEvent.click(container.firstChild as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ui/IconButton', () => {
  it('renders and forwards click', () => {
    const onClick = vi.fn();
    render(<IconButton onClick={onClick} title="panic">⏹</IconButton>);
    fireEvent.click(screen.getByTitle('panic'));
    expect(onClick).toHaveBeenCalled();
  });
});
