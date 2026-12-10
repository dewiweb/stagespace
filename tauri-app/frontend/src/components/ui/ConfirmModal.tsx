import React from 'react';
import { Modal } from './Modal';

/// Confirmation modal for destructive actions (delete cue/slot).
/// Focus lands on Cancel (first focusable) so a stray Enter cancels —
/// safe default for destructive ops. Esc/click-outside = cancel.
interface ConfirmModalProps {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  /// danger (défaut — opération destructive) ou accent (action constructive,
  /// ex. la porte draw qui crée un move) — le rouge ne doit pas effrayer
  /// quand rien n'est détruit.
  tone?: 'danger' | 'accent';
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  title,
  message,
  confirmLabel = 'Delete',
  tone = 'danger',
  onConfirm,
  onCancel,
}) => (
  <Modal title={title} onClose={onCancel} widthClass="max-w-sm">
    <div className="p-4">
      <div className="text-gray-300 text-xs leading-relaxed">{message}</div>
      <div className="flex gap-2 mt-4">
        <button
          onClick={onCancel}
          className="flex-1 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs rounded font-medium"
        >
          Cancel
        </button>
        <button
          onClick={onConfirm}
          className={`flex-1 py-1.5 hover:opacity-90 text-xs rounded font-bold ${
            tone === 'accent' ? 'bg-stagespace-accent text-gray-950' : 'bg-stagespace-danger text-white'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </Modal>
);

export default ConfirmModal;
