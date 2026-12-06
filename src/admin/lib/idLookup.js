// The official ID check sites block being shown inside other websites, so
// they open in a window on the right side of the screen, with the ID number
// copied first (staff paste it with Ctrl+V).
export function openIdLookup(url, textToCopy) {
  if (textToCopy) navigator.clipboard?.writeText(textToCopy).catch(() => {});
  const width = Math.min(760, Math.round(window.screen.availWidth * 0.48));
  const height = Math.round(window.screen.availHeight * 0.9);
  const left = Math.max(0, window.screen.availWidth - width);
  const opened = window.open(url, 'lkgr-id-check', `popup=yes,width=${width},height=${height},left=${left},top=20`);
  if (!opened) window.open(url, '_blank', 'noopener');
}
