import React from 'react';
import Modal from './ui/Modal';
import { useGraphStore } from '../store/useGraphStore';
import { toast } from '../utils/toast-helpers';
import { safeGetItem, safeSetItem } from '../utils/safeStorage';
import { EXAMPLE_SHOWS, readExampleShow } from '../utils/exampleShows';

const WELCOMED_KEY = 'stagespace-welcomed';

/// First run = flag absent. The modal offers the bundled example shows
/// (slots + cues + OSC config) over starting from the default Circle graph.
/// Rouvrable anytime via Help → Example shows… — les shows scénarisés sont
/// le matériel d'apprentissage, pas un artefact one-shot du premier run.
export function shouldShowWelcome(): boolean {
  return safeGetItem(WELCOMED_KEY) === null;
}

function markWelcomed(): void {
  safeSetItem(WELCOMED_KEY, '1');
}

export const WelcomeModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const loadShowEnvelope = useGraphStore((s) => s.loadShowEnvelope);
  const [loadingFile, setLoadingFile] = React.useState<string | null>(null);

  const close = () => {
    markWelcomed();
    onClose();
  };

  const loadExample = async (file: string, title: string) => {
    if (loadingFile) return; // un chargement à la fois — double-clic impossible
    setLoadingFile(file);
    try {
      await loadShowEnvelope(await readExampleShow(file));
      toast.success(`${title} loaded — press ▶ on a move to hear it`);
      close();
    } catch (e) {
      console.error('Example show failed to apply:', e);
      toast.error(`Example show failed to load: ${e}`);
      setLoadingFile(null);
    }
  };

  return (
    <Modal title="Welcome to STAGESPACE" onClose={close} closeOnOverlay={false} widthClass="max-w-md">
      <div className="px-5 py-4 space-y-4">
        <p className="text-gray-300 text-xs leading-relaxed">
          The nodal generative trajectory engine for live spatial audio.
          Build trajectory graphs, launch moves on OSC tracks, perform cues.
        </p>
        {/* Mental model — the app pipeline, never explained elsewhere */}
        <div className="rounded bg-gray-800/50 border border-gray-700/50 px-3 py-2.5 space-y-1.5">
          <div className="text-gray-400 text-xs font-semibold uppercase tracking-wider">How it works</div>
          {[
            ['Template', 'a trajectory shape (Circle, Spiral, Physics…)'],
            ['Move', 'a template + assigned tracks + params'],
            ['Setlist', 'your ordered moves — GO advances through them'],
            ['Cue', 'a snapshot you recall live (Shift+Enter)'],
          ].map(([term, def]) => (
            <div key={term} className="flex gap-2 text-xs leading-snug">
              <span className="text-stagespace-accent font-mono w-14 flex-shrink-0">{term}</span>
              <span className="text-gray-400">{def}</span>
            </div>
          ))}
        </div>
        {/* Picker — chaque show est un univers d'apprentissage distinct :
            le nouvel utilisateur choisit celui qui ressemble à son métier. */}
        <div>
          <div className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-1.5">
            Load an example show
          </div>
          <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5" data-testid="example-show-list">
            {EXAMPLE_SHOWS.map((show) => {
              const loading = loadingFile === show.file;
              return (
                <button
                  key={show.file}
                  onClick={() => void loadExample(show.file, show.title)}
                  disabled={loadingFile !== null}
                  className={`w-full text-left px-2.5 py-1.5 rounded border transition-colors ${
                    loading
                      ? 'border-stagespace-accent bg-stagespace-accent/15'
                      : 'border-gray-700/60 bg-gray-800/40 hover:border-stagespace-accent/60 hover:bg-stagespace-accent/10'
                  } ${loadingFile && !loading ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-semibold text-gray-200 flex-1 truncate">
                      {loading ? 'Loading… ' : ''}{show.title}
                    </span>
                    <span className="text-xs font-mono text-gray-500 flex-shrink-0">
                      {show.tracks} trk
                    </span>
                  </div>
                  <div className="text-xs text-gray-500 leading-snug mt-0.5">{show.blurb}</div>
                  <div className="text-xs font-mono text-gray-600 mt-0.5">
                    {show.slots} moves · {show.cues} cues
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        <button
          onClick={close}
          className="w-full px-3 py-2 rounded bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium transition-colors border border-gray-700"
        >
          Start empty
        </button>
        <p className="text-gray-400 text-xs">
          Press <kbd className="px-1 rounded bg-gray-800 border border-gray-700 font-mono">?</kbd> anytime for
          keyboard shortcuts · set your OSC destination in the toolbar.
        </p>
      </div>
    </Modal>
  );
};

export default WelcomeModal;
