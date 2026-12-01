/// <reference types="vitest/globals" />
/// <reference types="@testing-library/jest-dom" />

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CueContents } from '../cues/CueContents';
import type { CueData } from '../../store/useCuelistStore';

/// Fixture minimale — une cue complète typée avec contenu dans chaque
/// catégorie. Les champs structurels (graphs) restent vides : l'inspection
/// porte sur les entités, pas sur les graphes.
function makeCue(overrides: Partial<CueData> = {}): CueData {
  return {
    id: 'cue-1',
    name: 'scène 1',
    description: '',
    graph: { nodes: [], edges: [] } as never,
    timestamp: 0,
    macros: { speed: 1.5, scale: 1, shift_x: 0, shift_y: 0, shift_z: 0, yaw: 0, pitch: 0, roll: 0 } as never,
    track_indices: [],
    fade_duration: 0.5,
    cue_number: '1',
    global_graph: null,
    signal_graph: null,
    active_move_ids: [],
    per_track_depths: [],
    manual_positions: { 0: [1, 2, 3] },
    spatial_macros: null,
    object_channels: { 1: { gain: 0.5, spread: null } } as never,
    channel_modulations: [
      {
        id: 'mod-1',
        name: '',
        source: 'Speed',
        channel: 'Spread',
        scale: 0.1,
        offset: 0,
        min: null,
        max: null,
        object: null,
        listener: [0, 0, 0],
        held: false,
      } as never,
    ],
    osc_mappings: null,
    zones: [
      {
        id: 'z-abc',
        name: 'vortex-scène',
        shape: { shape: 'sphere', center: [0, 0, 0], radius: 2 },
        falloff: 0.5,
        channels: { gain: 1 } as never,
        objects: null,
        enabled: true,
        effect: null,
        held: false,
      } as never,
    ],
    moves: [
      {
        id: 'mv-1',
        name: 'cercle-ouverture',
        graph_json: { nodes: [], edges: [] } as never,
        signal_graph: null,
        osc_ids: [1, 2, 3],
        track_indices: [0, 1, 2],
        is_preview: false,
        origin: null,
        duration: 8,
        loop_mode: 'loop',
        direction: 'forward',
        animation_state: null,
        fade_in: 0.5,
        fade_out: 0,
        end_mode: null,
        anchor_mode: null,
        anchor_target: null,
        anchor_pose: null,
        macros: null,
      } as never,
    ],
    mode: 'Full',
    scope: null,
    pre_wait: 0,
    follow: null,
    timecode: null,
    ...overrides,
  } as CueData;
}

const OSC_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

describe('CueContents — inspection CO1', () => {
  it('affiche chaque catégorie non-vide avec son contenu', () => {
    render(<CueContents cue={makeCue()} manualOscIds={OSC_IDS} />);
    // Moves — nom + nombre de tracks
    expect(screen.getByText('cercle-ouverture')).toBeInTheDocument();
    // Zones — nom propre
    expect(screen.getByText('vortex-scène')).toBeInTheDocument();
    // Modulations — fallback source→channel quand pas de nom
    expect(screen.getByText('speed→spread')).toBeInTheDocument();
    // Positions — coordonnées affichées (obj_index 0 → track "1" via le
    // mapping, mais la vérité lisible est la position elle-même)
    expect(screen.getByText(/@\(1\.0,2\.0,3\.0\)/)).toBeInTheDocument();
    // Macros — speed×1.5 non-défaut visible
    expect(screen.getByText(/speed×1\.5/)).toBeInTheDocument();
  });

  it('les catégories vides ne rendent pas de section', () => {
    const cue = makeCue({ zones: [], channel_modulations: [], manual_positions: {} });
    render(<CueContents cue={cue} manualOscIds={OSC_IDS} />);
    expect(screen.queryByText(/zones ·/)).not.toBeInTheDocument();
    expect(screen.queryByText(/modulations ·/)).not.toBeInTheDocument();
    expect(screen.queryByText(/positions ·/)).not.toBeInTheDocument();
    // Mais moves reste
    expect(screen.getByText('cercle-ouverture')).toBeInTheDocument();
  });

  it('les macros au défaut ne produisent pas de ligne', () => {
    const cue = makeCue({
      macros: { speed: 1, scale: 1, shift_x: 0, shift_y: 0, shift_z: 0, yaw: 0, pitch: 0, roll: 0 } as never,
    });
    render(<CueContents cue={cue} manualOscIds={OSC_IDS} />);
    expect(screen.queryByText(/macros/)).not.toBeInTheDocument();
  });

  it('une cue vide affiche le placeholder explicite', () => {
    const cue = makeCue({
      moves: [],
      zones: [],
      channel_modulations: [],
      manual_positions: {},
      object_channels: null,
      macros: null,
    });
    render(<CueContents cue={cue} manualOscIds={OSC_IDS} />);
    expect(screen.getByText(/empty snapshot/)).toBeInTheDocument();
  });

  it('les exclusions de scope sont signalées en warning', () => {
    const cue = makeCue({
      scope: { moves: true, positions: false, zones: false } as never,
    });
    render(<CueContents cue={cue} manualOscIds={OSC_IDS} />);
    expect(screen.getByText(/scope excludes: positions, zones/)).toBeInTheDocument();
  });

  it('selectable mode: rows render checkboxes keyed by component identity', () => {
    const selected = new Set<string>();
    const toggle = vi.fn();
    const cue = makeCue({
      zones: [{ id: 'z-1', name: 'Hall', shape: { shape: 'sphere', center: [0, 0, 0], radius: 2 }, channels: {}, enabled: true, held: false }] as never,
      channel_modulations: [{ id: 'm-1', source: 'speed', channel: 'spread', scale: 1, offset: 0, object: null, held: false }] as never,
    });
    render(
      <CueContents cue={cue} manualOscIds={OSC_IDS} selection={{ selected, toggle }} />,
    );
    expect(screen.getByLabelText('Select zone:z-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Select mod:m-1')).toBeInTheDocument();
  });

  it('selectable mode: clicking a row toggles its component key', () => {
    const selected = new Set<string>();
    const toggle = vi.fn();
    const cue = makeCue({
      zones: [{ id: 'z-1', name: 'Hall', shape: { shape: 'sphere', center: [0, 0, 0], radius: 2 }, channels: {}, enabled: true, held: false }] as never,
    });
    render(
      <CueContents cue={cue} manualOscIds={OSC_IDS} selection={{ selected, toggle }} />,
    );
    fireEvent.click(screen.getByText('Hall'));
    expect(toggle).toHaveBeenCalledWith('zone:z-1');
  });

  it('reading mode (no selection prop): no checkboxes — pure inspection', () => {
    const cue = makeCue({
      zones: [{ id: 'z-1', name: 'Hall', shape: { shape: 'sphere', center: [0, 0, 0], radius: 2 }, channels: {}, enabled: true, held: false }] as never,
    });
    render(<CueContents cue={cue} manualOscIds={OSC_IDS} />);
    expect(screen.queryByLabelText('Select zone:z-1')).not.toBeInTheDocument();
    expect(screen.getByText('Hall')).toBeInTheDocument();
  });
});
