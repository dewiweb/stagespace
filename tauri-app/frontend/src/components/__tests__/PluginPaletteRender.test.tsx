/// <reference types="vitest/globals" />
/// D5 — tests de rendu palette/params pour les plugins WASM : la palette
/// affiche le plugin mocké (nom, version, badge, icône du bundle) et
/// NodeParamsPanel rend le schéma dynamique du manifeste.
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NodePalette } from '../editor/NodePalette';
import { NodeParamsPanel } from '../panels/NodeParamsPanel';
import { useGraphStore, resetStore } from '../../store/__tests__/testHelpers';
import type { PluginManifest } from '../../types/generated/PluginManifest';

const ICON = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>';

function makeManifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: 'lemniscate',
    name: 'Lemniscate',
    version: '1.2.0',
    author: 'STAGESPACE',
    abi_version: 1,
    kind: 'engine',
    category: 'Plugins',
    description: 'Figure-∞',
    params: [
      { key: 'scale', type: 'number', default: 1.0, min: 0.1, max: 10, step: 0.1, label: 'Scale', options: null, live: true },
      { key: 'speed', type: 'number', default: 1.0, min: -5, max: 5, step: 0.05, label: null, options: null, live: true },
    ],
    capabilities: [],
    icon_svg: null,
    ...overrides,
  };
}

function renderPalette(plugins: PluginManifest[]) {
  return render(
    <NodePalette
      collapsed={false}
      onToggleCollapsed={() => {}}
      onQuickAdd={() => {}}
      edgeSelected={false}
      activeTab="sub"
      collapsedCats={new Set()}
      onToggleCat={() => {}}
      hovered={null}
      onHover={() => {}}
      onAddNode={() => {}}
      onAddPluginNode={() => {}}
      onAddFrame={() => {}}
      plugins={plugins}
      pluginsLoaded
      pluginsDir="/plugins"
      pluginErrors={[]}
      importPlugin={() => Promise.resolve(null)}
      reloadPlugins={() => Promise.resolve(null)}
    />,
  );
}

beforeEach(() => {
  resetStore();
});

describe('NodePalette — rendu des plugins', () => {
  it('affiche le plugin mocké : nom et version', () => {
    renderPalette([makeManifest()]);
    expect(screen.getByText('Lemniscate')).toBeInTheDocument();
    expect(screen.getByText('v1.2.0')).toBeInTheDocument();
  });

  it('badge MOD pour un modifier, rien pour un engine', () => {
    renderPalette([
      makeManifest(),
      makeManifest({ id: 'wrapper', name: 'Wrapper', kind: 'modifier', abi_version: 2 }),
    ]);
    expect(screen.getByText('MOD')).toBeInTheDocument();
  });

  it('l icône du bundle est rendue en img data-uri — pas de script inline', () => {
    renderPalette([makeManifest({ icon_svg: ICON })]);
    const img = document.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.src).toContain('data:image/svg+xml');
    expect(img!.src).toContain(encodeURIComponent(ICON));
  });

  it('sans icône dans le bundle, aucune img — le nom seul suffit', () => {
    renderPalette([makeManifest()]);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('Lemniscate')).toBeInTheDocument();
  });
});

describe('NodeParamsPanel — schéma dynamique plugin', () => {
  const pluginNode = {
    id: 'n1',
    position: { x: 0, y: 0 },
    data: { type: 'Plugin', label: 'Plugin', params: { plugin_id: 'lemniscate', scale: 2.0, speed: 1.0 } },
    type: 'custom',
  } as never;

  it('rend les champs du manifeste résolu (scale, speed)', () => {
    useGraphStore.setState({ plugins: [makeManifest()], pluginsLoaded: true } as never);
    render(<NodeParamsPanel nodes={[pluginNode]} live={false} onParam={() => {}} />);
    expect(screen.getByText('Scale')).toBeInTheDocument();
    // speed sans label → fallback sur la clé
    expect(screen.getByText('speed')).toBeInTheDocument();
  });

  it('plugin désinstallé — warning persistant visible', () => {
    useGraphStore.setState({ plugins: [], pluginsLoaded: true } as never);
    render(<NodeParamsPanel nodes={[pluginNode]} live={false} onParam={() => {}} />);
    expect(screen.getByText(/not loaded/i)).toBeInTheDocument();
  });
});
