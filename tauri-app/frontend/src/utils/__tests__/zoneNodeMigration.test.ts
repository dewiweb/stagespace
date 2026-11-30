/// <reference types="vitest/globals" />
import { describe, expect, it } from 'vitest';
import {
  migrateGlobalGraphEffects,
  zoneParamsToStructural,
  modulationParamsToStructural,
} from '../zoneNodeMigration';
import type { GraphNode } from '../../components/nodeParamSchema';
import type { Edge } from '@xyflow/react';

// Verrouille la migration Z2 : nodes Zone/Velocity du graphe global →
// entités de la collection nommée. Fidélité au parsing rust (flex formats,
// conversion track → obj_index avec sentinel, swap min/max, effets).
const node = (id: string, type: string, params: Record<string, unknown> = {}, label?: string): GraphNode =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { type, label: label ?? type, params } }) as GraphNode;

const edge = (source: string, target: string): Edge =>
  ({ id: `${source}-${target}`, source, target }) as Edge;

// Mapping de test : obj_index 0→track 1, 1→track 2, 2→track 8, 3→track 30
const OSC_IDS = [1, 2, 8, 30];

describe('migrateGlobalGraphEffects', () => {
  it('returns the graph unchanged when no Zone/Velocity nodes', () => {
    const nodes = [node('m1', 'Merge'), node('o1', 'Output')];
    const edges = [edge('m1', 'o1')];
    const res = migrateGlobalGraphEffects(nodes, edges, OSC_IDS);
    expect(res.nodes).toHaveLength(2);
    expect(res.edges).toHaveLength(1);
    expect(res.zones).toHaveLength(0);
    expect(res.migratedDescriptions).toHaveLength(0);
  });

  it('converts a sphere zone node with channels, effect, falloff', () => {
    const nodes = [
      node('zone-global-1', 'Zone', {
        shape: 'sphere',
        center: '1,2,3',
        radius: '2.5',
        falloff: 0.5,
        channels: { gain: 0.8, spread: '1' },
        effect: 'repel',
        effect_strength: 1.5,
      }),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.nodes).toHaveLength(0);
    expect(res.zones).toHaveLength(1);
    const z = res.zones[0];
    expect(z.shape).toBe('sphere');
    expect(z.a).toEqual([1, 2, 3]);
    expect(z.radius).toBe(2.5);
    expect(z.falloff).toBe(0.5);
    expect(z.channels).toEqual({ gain: 0.8, spread: 1 });
    expect(z.effect).toEqual({ kind: 'repel', strength: 1.5 });
    expect(z.name).toBe('zone-global-1');
    expect(z.live_only).toBe(false);
  });

  it('converts a box zone node, min/max as flex vec3', () => {
    const nodes = [
      node('z1', 'Zone', {
        shape: 'box',
        min: [0, 0, 0],
        max: '4,2,3',
        channels: 'gain=0.5',
      }),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    const z = res.zones[0];
    expect(z.shape).toBe('box');
    expect(z.a).toEqual([0, 0, 0]);
    expect(z.b).toEqual([4, 2, 3]);
    expect(z.channels).toEqual({ gain: 0.5 });
  });

  it('rejects a zone without channels nor effect, with a visible warning', () => {
    const nodes = [node('z1', 'Zone', { shape: 'sphere', center: [0, 0, 0] })];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.zones).toHaveLength(0);
    expect(res.migratedDescriptions[0]).toMatch(/INVALID/);
    // Le node invalide est quand même retiré du graphe (l'extraction
    // backend l'aurait rejeté en erreur de compile).
    expect(res.nodes).toHaveLength(0);
  });

  it('remaps objects from track numbers to obj_index', () => {
    const nodes = [
      node('z1', 'Zone', {
        shape: 'sphere',
        center: [0, 0, 0],
        channels: { gain: 1 },
        objects: [1, 8], // tracks 1 et 8 → obj_index 0 et 2
      }),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.zones[0].objects).toEqual([0, 2]);
  });

  it('unresolved track filter becomes a no-match sentinel, never "all"', () => {
    const nodes = [
      node('z1', 'Zone', {
        shape: 'sphere',
        center: [0, 0, 0],
        channels: { gain: 1 },
        objects: [99], // track inexistante
      }),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.zones[0].objects).toEqual([Number.MAX_SAFE_INTEGER]);
  });

  it('converts a velocity node with min/max swap and object remap', () => {
    const nodes = [
      node('v1', 'Velocity', {
        source: 'speed',
        channel: 'spread',
        scale: '0.1',
        min: 2,
        max: -1, // inversé — doit être swappé comme le rust
        object: 30, // track 30 → obj_index 3
      }),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.modulations).toHaveLength(1);
    const m = res.modulations[0];
    expect(m.source).toBe('speed');
    expect(m.channel).toBe('spread');
    expect(m.scale).toBe(0.1);
    expect(m.min).toBe(-1);
    expect(m.max).toBe(2);
    expect(m.object_index).toBe(3);
  });

  it('velocity node without channel is invalid, not migrated silently', () => {
    const nodes = [node('v1', 'Velocity', { source: 'speed' })];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.modulations).toHaveLength(0);
    expect(res.migratedDescriptions[0]).toMatch(/INVALID/);
  });

  it('removes migrated nodes and all their edges from the graph', () => {
    const nodes = [
      node('m1', 'Merge'),
      node('off', 'Offset'),
      node('z1', 'Zone', { shape: 'sphere', center: [0, 0, 0], channels: { gain: 1 } }),
      node('o1', 'Output'),
    ];
    const edges = [edge('m1', 'off'), edge('off', 'o1'), edge('off', 'z1')];
    const res = migrateGlobalGraphEffects(nodes, edges, OSC_IDS);
    expect(res.nodes.map((n) => n.id)).toEqual(['m1', 'off', 'o1']);
    expect(res.edges).toHaveLength(2);
    expect(res.edges.some((e) => e.target === 'z1')).toBe(false);
  });

  it('uses a custom label as name when the user renamed the node', () => {
    const nodes = [
      node('zone-global-99', 'Zone', { shape: 'sphere', center: [0, 0, 0], channels: { gain: 1 } }, 'entrémente-scène'),
    ];
    const res = migrateGlobalGraphEffects(nodes, [], OSC_IDS);
    expect(res.zones[0].name).toBe('entrémente-scène');
  });
});

describe('zoneParamsToStructural', () => {
  it('produces the backend structural shape for the spatialFx replay', () => {
    const z = zoneParamsToStructural({
      shape: 'sphere',
      a: [1, 2, 3],
      radius: 2,
      falloff: 0.5,
      channels: { gain: 1 },
      objects: null,
      effect: null,
      name: 'test',
    });
    expect(z.shape).toEqual({ shape: 'sphere', center: [1, 2, 3], radius: 2 });
    expect(z.name).toBe('test');
    expect(z.live_only).toBe(false);
    expect(z.id).toBe('');
  });
});

describe('modulationParamsToStructural', () => {
  it('maps wire source/channel names to rust enum casing', () => {
    const m = modulationParamsToStructural({
      source: 'accel',
      channel: 'spread',
      scale: 0.2,
      name: 'mod',
    });
    expect(m.source).toBe('Acceleration');
    expect(m.channel).toBe('Spread');
    expect(m.object).toBeNull();
  });
});
