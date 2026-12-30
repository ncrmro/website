for (const [id, spec] of Object.entries({ cuts: 'cut-scores', stt: 'stt-throughput' })) {
  const target = document.getElementById(id);
  window.vegaEmbed(target, `charts/${spec}.vl.json`, { actions: false, renderer: 'svg', ast: true })
    .catch(() => { target.textContent = 'Chart unavailable. Use the data and chart links below.'; });
}
