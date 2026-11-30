const query = new URLSearchParams(location.search);
if (query.get('view') === 'stage') {
  query.delete('view');
  const stage = new URL('./audience.html', location.href);
  stage.search = query.toString();
  location.replace(stage);
} else if (query.get('view') === 'control') {
  document.getElementById('operator').hidden = false;
} else {
  const video = document.querySelector('video');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  if (!reduce.matches) video.play().catch(() => {});
  reduce.addEventListener('change', () => { if (reduce.matches) video.pause(); });
}
