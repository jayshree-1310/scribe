// Apply the stored theme before first paint so there is no flash of the
// wrong palette. Mirrors the logic in src/lib/theme.ts.
;(function () {
  try {
    var stored = localStorage.getItem('scribe:theme')
    var pref = stored === 'light' || stored === 'dark' ? stored : null
    var dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.dataset.theme = pref || (dark ? 'dark' : 'light')
    // The colour theme, from ACCENTS in src/lib/theme.ts (violet needs
    // no attribute).
    var accent = localStorage.getItem('scribe:accent')
    if (accent === 'forest' || accent === 'ocean' || accent === 'amber') {
      document.documentElement.dataset.accent = accent
    }
    // The seasonal theme showing last time with its last day
    // ("christmas|2026-12-26"), from SEASON_IDS in src/lib/seasons.ts.
    // Past its last day it is not applied; a `?season=` link is left
    // to the provider.
    var shown = (localStorage.getItem('scribe:season-now') || '').split('|')
    var id = shown[0]
    if (
      (id === 'halloween' ||
        id === 'diwali' ||
        id === 'christmas' ||
        id === 'newyear' ||
        id === 'lunarnewyear' ||
        id === 'eid' ||
        id === 'birthday') &&
      shown[1] &&
      !/[?&]season=/.test(location.search)
    ) {
      var now = new Date()
      var pad = function (n) { return (n < 10 ? '0' : '') + n }
      var today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
      if (today <= shown[1]) document.documentElement.dataset.season = id
    }
  } catch (error) {
    /* storage blocked — the provider will set it on mount */
  }
})()
