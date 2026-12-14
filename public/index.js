'use strict';
$('#join').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('#code').value.trim().toUpperCase();
  if (code) location.href = `/play.html?c=${encodeURIComponent(code)}`;
});
const prefill = new URLSearchParams(location.search).get('c');
if (prefill) $('#code').value = prefill.toUpperCase().slice(0, 5);
