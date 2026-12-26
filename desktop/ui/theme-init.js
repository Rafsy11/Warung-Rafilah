(function () {
  try {
    var pref = localStorage.getItem('theme') || 'dark';
    var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var isDark = pref === 'system' ? sysDark : pref !== 'light';
    document.documentElement.classList.toggle('dark', isDark);
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', isDark ? 'dark' : 'light');
    }
  } catch (e) {}
})();
