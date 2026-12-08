import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { checkNativeShell } from './tauri';
import { toast } from './toast-helpers';

/// Ouvre (ou focus si déjà ouverte) une surface détachable — la vue est
/// servie par le même frontend via `?view=<label>`, dans son propre
/// process webview posé sur un écran dédié (FOH). En remote navigateur
/// (bridge), WebviewWindow n'existe pas : fallback `window.open` — le
/// second écran FOH est alors un onglet/fenêtre du navigateur distant,
/// ce qui couvre exactement le cas d'usage (écran performer/FOH sur une
/// machine à part). Le nom de fenêtre `<label>` permet au navigateur de
/// réutiliser la même fenêtre au second clic (focus), mirant le
/// setFocus() Tauri.
export function detachWindow(label: string, title: string, width: number, height: number) {
  if (!checkNativeShell()) {
    const w = window.open(
      `/?view=${label}`,
      label,
      `width=${width},height=${height},resizable=yes`,
    );
    if (!w) {
      toast.warning('Detached window blocked — allow pop-ups for this page');
    }
    return;
  }
  WebviewWindow.getByLabel(label)
    .then((w) => {
      if (w) void w.setFocus();
      else new WebviewWindow(label, { url: `/?view=${label}`, title, width, height, resizable: true });
    })
    .catch(() => {});
}
