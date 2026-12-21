// Offline page Retry button (NB-1088). An external same-origin script, so the
// static-asset CSP in public/_headers (script-src 'self') allows it; an inline
// onclick handler is blocked by that CSP. The service worker precaches this file.
document.querySelector(".retry")?.addEventListener("click", () => {
  window.location.reload();
});
