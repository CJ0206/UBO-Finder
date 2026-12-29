/* Dark is the default. This applies light before the page is drawn, if the visitor chose it. */
try { if (localStorage.getItem('ubo_theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch (e) { /* storage blocked */ }
