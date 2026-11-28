import { create } from 'zustand';

export type ModulationNavRequest = {
  kind: 'modulate' | 'reveal';
  slotId: string;
  target: string;
  nonce: number;
};

interface ModulationNavState {
  request: ModulationNavRequest | null;
  requestModulation: (kind: ModulationNavRequest['kind'], slotId: string, target: string) => void;
  clear: () => void;
}

let nonce = 0;

export const useModulationNavStore = create<ModulationNavState>((set) => ({
  request: null,
  requestModulation: (kind, slotId, target) =>
    set({ request: { kind, slotId, target, nonce: ++nonce } }),
  clear: () => set({ request: null }),
}));
