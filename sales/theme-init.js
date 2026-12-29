// Applies the stored (or system) theme before the first paint. The CSP forbids inline scripts.
(function () {
  var theme;
  try {
    theme = JSON.parse(localStorage.getItem('theme'));
  } catch (error) {
    // Unreadable storage falls back to the system preference.
  }
  if (theme !== 'dark' && theme !== 'light') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
