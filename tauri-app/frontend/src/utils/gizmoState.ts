/// État transitoire du gizmo VI7 hors React/zustand — même discipline
/// que offlineCentroid : lu à 60fps par le render loop (qui doit cesser
/// de repositionner le handle pendant le drag, sinon il écrase la
/// mutation du gizmo à chaque frame).

let dragging = false;

export function setGizmoDragging(v: boolean): void {
  dragging = v;
}

export function getGizmoDragging(): boolean {
  return dragging;
}
