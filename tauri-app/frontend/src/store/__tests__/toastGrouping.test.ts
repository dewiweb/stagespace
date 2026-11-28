/// <reference types="vitest/globals" />

import { describe, it, expect, vi } from 'vitest';

describe('toast dedup/grouping', () => {
  it('incrémente le compteur au lieu d’empiler ou de perdre les répétitions', async () => {
    const { useToastStore } = await vi.importActual<typeof import('../useToastStore')>('../useToastStore');
    const push = useToastStore.getState().push;
    push('error', 'OSC destination unreachable', 0);
    push('error', 'OSC destination unreachable', 0);
    push('error', 'OSC destination unreachable', 0);
    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].count).toBe(3);
  });
});
