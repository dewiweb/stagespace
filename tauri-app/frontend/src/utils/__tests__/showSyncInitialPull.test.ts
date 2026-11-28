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

  it('ne laisse pas un push local écraser le snapshot hôte avant la fin du bootstrap', async () => {
    vi.resetModules();
    localStorage.clear();
    clearInvokeCalls();
    let resolveSnapshot: (v: null) => void = () => {};
    const pendingSnapshot = new Promise<null>((resolve) => { resolveSnapshot = resolve; });
    setInvokeResponse('get_show_snapshot', pendingSnapshot);

    const { initShowSync } = await import('../showSync');
    await initShowSync();
    const { useGraphStore } = await import('../../store/useGraphStore');

    useGraphStore.setState({ oscPort: 9871 });
    await new Promise((r) => setTimeout(r, 1000));
    expect(getInvokeCalls().some((c) => c.cmd === 'set_show_snapshot')).toBe(false);

    resolveSnapshot(null);
    await vi.waitFor(() => {
      expect(getInvokeCalls().some((c) => c.cmd === 'get_show_snapshot')).toBe(true);
    });
    await new Promise((r) => setTimeout(r, 50));

    useGraphStore.setState({ oscPort: 9872 });
    await vi.waitFor(() => {
      expect(getInvokeCalls().some((c) => c.cmd === 'set_show_snapshot')).toBe(true);
    }, { timeout: 1800 });
  });

});
