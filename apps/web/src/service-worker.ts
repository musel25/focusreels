/**
 * Registers `/sw.js` after the page loads. Registration errors are ignored,
 * so the app still works without offline support.
 */
export function registerServiceWorker(): void {
  try {
    if (!('serviceWorker' in navigator)) {
      return;
    }
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    });
  } catch {
    // Service workers are blocked in this context. The app runs without them.
  }
}
