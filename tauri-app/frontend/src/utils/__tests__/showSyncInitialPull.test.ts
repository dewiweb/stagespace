/// <reference types="vitest/globals" />

import { describe, it, expect, vi } from 'vitest';
import { getInvokeCalls, clearInvokeCalls, setInvokeResponse } from '../../test/setup';

describe('initShowSync — hydrate une page fraîchement connectée', () => {
  it('tire le snapshot du host au boot, sans attendre un push tiers', async () => {
    vi.resetModules();
    clearInvokeCalls();
    setInvokeResponse('get_show_snapshot', null);

    const { initShowSync } = await import('../showSync');
    await initShowSync();

    await vi.waitFor(() => {
      expect(getInvokeCalls().some((c) => c.cmd === 'get_show_snapshot')).toBe(true);
    });
  });
});
