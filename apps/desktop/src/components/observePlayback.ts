// A dialog can unmount before its deferred "toggle" event reaches document.
// Watch the blocking dialog while paused so Escape and portal removal both resume.
export function observePlayback(el: HTMLCanvasElement, setPlaying: (value: boolean) => void) {
  let visible = false;
  const blocker = new MutationObserver(() => sync());
  const sync = () => {
    blocker.disconnect();
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    const behind = dialog && !dialog.contains(el);
    if (dialog && behind) {
      blocker.observe(dialog, { attributes: true, attributeFilter: ['open'] });
      for (let parent = dialog.parentElement; parent; parent = parent.parentElement) {
        blocker.observe(parent, { childList: true });
      }
    }
    setPlaying(visible && !document.hidden && !behind);
  };
  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  viewport.observe(el);
  document.addEventListener('visibilitychange', sync);
  document.addEventListener('toggle', sync, true);
  return () => {
    viewport.disconnect();
    blocker.disconnect();
    document.removeEventListener('visibilitychange', sync);
    document.removeEventListener('toggle', sync, true);
  };
}
