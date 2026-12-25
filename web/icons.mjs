const icons = {
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2',
  saveQuick: 'M12 3v12m-5-5 5 5 5-5M5 20h14',
  loadQuick: 'M12 15V3M7 8l5-5 5 5M5 20h14',
  save: 'M4 3h12l5 5v13H4z M8 3v6h8V3M8 21v-7h9v7',
  load: 'M3 18V5h7l2 3h8v3M3 19l3-7h16l-3 7z',
  auto: 'M6 4l14 8-14 8z',
  fast: 'M3 5l9 7-9 7zM12 5l9 7-9 7z',
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  quiet: 'M3 9h4l5-4v14l-5-4H3zm13 0 6 6m0-6-6 6',
  sound: 'M3 9h4l5-4v14l-5-4H3zm13 0q3 3 0 6m3-9q6 6 0 12',
  start: 'M5 3l15 9-15 9z'
};
export function icon(id) {
  const markup =
    '<svg viewBox="0 0 24 24" fill="' +
    (id === 'start' ? 'currentColor' : 'none') +
    '" aria-hidden="true" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[id] +
    '"/></svg>';
  const el = document.createElement('span');
  el.innerHTML = markup;
  return el.firstChild;
}
