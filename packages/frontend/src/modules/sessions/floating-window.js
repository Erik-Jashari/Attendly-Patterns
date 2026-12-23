// A small window that stays on top of other programs (e.g. PowerPoint), using the browser's
// Document Picture-in-Picture. Only Chrome and Edge on a computer have it.

/** @returns {boolean} */
export const canFloat = () => 'documentPictureInPicture' in window;

/**
 * Opens the window with the page's styles, so React can render into its body (createPortal).
 * Must be called from a click.
 * @returns {Promise<Window>}
 */
export async function openFloatingWindow() {
  const floating = await window.documentPictureInPicture.requestWindow({ width: 340, height: 460 });
  floating.document.title = 'Attendly · Kodi QR';
  for (const sheet of document.styleSheets) {
    const style = floating.document.createElement('style');
    try {
      style.textContent = [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
    } catch {
      continue; // a stylesheet from another site cannot be read; the window works without it
    }
    floating.document.head.appendChild(style);
  }
  return floating;
}
