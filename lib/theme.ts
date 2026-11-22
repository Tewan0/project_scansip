export const THEME_STORAGE_KEY = "scansip-theme";

// Apply the saved theme before paint, avoiding a white flash on dark pages.
// The kitchen wall screen defaults to dark when the device has no saved choice.
export const themeInitScript = `(function(){
  var theme;
  try { theme = localStorage.getItem('${THEME_STORAGE_KEY}'); } catch (_) {}
  var kitchen = !!window.location && window.location.pathname.indexOf('/kitchen') === 0;
  var dark = theme === 'dark' || (theme !== 'light' && (kitchen || window.matchMedia('(prefers-color-scheme: dark)').matches));
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();`;
