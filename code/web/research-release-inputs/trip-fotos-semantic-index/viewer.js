const target = document.getElementById('benchmark');
if (target && typeof window.vegaEmbed === 'function') {
  window.vegaEmbed(target, 'charts/tier-benchmark.vl.json', { actions: false, renderer: 'svg', ast: true })
    .catch(() => { target.textContent = 'Chart unavailable. Use the data and chart links below.'; });
}
