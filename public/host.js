'use strict';
const params = new URLSearchParams(location.search);
let code = (params.get('room') || '').toUpperCase();
let token = code ? store(`nv-host-${code}`) : null;
let baseUrl = location.origin;
let lastJoinUrl = '';
let es = null;
const guestTiles = new Map();

function showError(msg) {
  const el = $('#err');
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- setup ----------
function addQuestionRow(text = '', seconds = 30) {
  const row = h(
    'div',
    { class: 'row qrow' },
    gripButton(),
    h('input', { class: 'grow q-text', maxlength: 140, placeholder: 'Which name is best?', value: text, 'aria-label': 'Question' }),
    h('input', { class: 'num q-sec', type: 'number', min: 5, max: 600, value: seconds, 'aria-label': 'Seconds' }),
    h('span', { class: 'muted small' }, 'sec'),
    h('button', { type: 'button', class: 'icon danger', 'aria-label': 'Remove question', onclick: () => row.remove() }, '×'),
  );
  $('#qrows').append(row);
}

async function create() {
  showError('');
  const names = $('#names').value.split('\n');
  const questions = [...document.querySelectorAll('.qrow')].map((r) => ({
    text: $('.q-text', r).value,
    seconds: Number($('.q-sec', r).value),
  }));
  $('#create').disabled = true;
  try {
    const r = await api('/api/rooms', { names, questions });
    store(`nv-host-${r.code}`, r.hostToken);
    store('nv-last-host', r.code);
    history.replaceState(null, '', `/host.html?room=${r.code}`);
    code = r.code;
    token = r.hostToken;
    enterRoom();
  } catch (e) {
    showError(e.message);
  } finally {
    $('#create').disabled = false;
  }
}

function showSetup() {
  $('#room').hidden = true;
  $('#setup').hidden = false;
  if (!$('.qrow')) addQuestionRow('Which name is best?', 30);
  const last = store('nv-last-host');
  if (last && store(`nv-host-${last}`)) {
    const a = h('a', { href: `/host.html?room=${last}`, style: 'color:#fff' }, `Resume game ${last}`);
    $('#resume').replaceChildren(a);
    $('#resume').hidden = false;
  }
}

// ---------- room ----------
async function enterRoom() {
  $('#setup').hidden = true;
  $('#room').hidden = false;
  $('#bigcode').textContent = code;
  $('#code2').textContent = code;
  try {
    const info = await (await fetch('/api/info')).json();
    if (info.publicUrl) baseUrl = info.publicUrl.replace(/\/$/, '');
    else if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && info.lan.length) {
      baseUrl = `http://${info.lan[0]}:${location.port || info.port}`;
    }
  } catch (_) { /* keep origin */ }
  drawQr();
  es = connect(
    `/api/rooms/${code}/state?token=${encodeURIComponent(token)}`,
    render,
    () => {
      showError('This game no longer exists or you are not its organiser.');
      $('#room').hidden = true;
      showSetup();
    },
    (ok) => { $('#conn').hidden = ok; },
  );
}

function drawQr() {
  const url = `${baseUrl}/play.html?c=${code}`;
  if (url === lastJoinUrl) return;
  lastJoinUrl = url;
  $('#joinurl').textContent = `${baseUrl.replace(/^https?:\/\//, '')} · code ${code}`;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
  } catch (_) {
    $('#qr').textContent = url;
  }
}

async function act(body) {
  try {
    await api(`/api/rooms/${code}/host`, { token, ...body });
    showError('');
    return true;
  } catch (e) {
    showError(e.message);
    return false;
  }
}

const timer = makeTimer($('#time'), $('#bar'));

let locked = false;
let dragging = false; // pause re-rendering the question list while it is being dragged
let lastState = null;
let focusGripAt = null; // after a keyboard move, put focus back on the moved question's grip

function render(s) {
  lastState = s;
  for (const id of ['lobby', 'live', 'finished']) $('#' + id).hidden = true;
  locked = !!s.locked;
  $('#lockrow').hidden = s.phase === 'finished';
  $('#lock').textContent = locked ? 'Unlock joining' : 'Lock joining';
  $('#locknote').textContent = locked
    ? 'Joining is locked. Nobody new can join.'
    : 'Lock joining once everyone is in, so outsiders cannot add votes.';

  if (s.phase === 'lobby') {
    $('#lobby').hidden = false;
    $('#guests').textContent = s.guestCount;
    renderGuests($('#guestgrid'), s.guests, guestTiles, (g) => act({ action: 'kick', id: g.id }));
    $('#ncount').textContent = s.names.length;
    $('#qcount').textContent = s.questions.length;
    $('#nlist').replaceChildren(
      ...s.names.map((n, i) =>
        h('span', { class: 'chip' }, n,
          h('button', { type: 'button', 'aria-label': `Remove ${n}`, onclick: () => act({ action: 'removeName', index: i }) }, '×')),
      ),
    );
    if (!dragging) {
      $('#qlist').replaceChildren(
        ...s.questions.map((q, i) =>
          h('div', { class: 'qitem' },
            gripButton(),
            h('span', { class: 't' }, `${i + 1}. ${q.text}`),
            h('span', { class: 's' }, `${q.seconds}s`),
            h('button', { type: 'button', class: 'icon danger', 'aria-label': 'Remove question', onclick: () => act({ action: 'removeQuestion', index: i }) }, '×')),
        ),
      );
      if (focusGripAt !== null) {
        const g = $('#qlist').children[focusGripAt];
        if (g) $('.grip', g).focus();
        focusGripAt = null;
      }
    }
    const ok = s.names.length >= 2;
    $('#start').disabled = !ok;
    $('#starthint').textContent = ok
      ? 'Guests can keep joining while you set up. Names lock once you start.'
      : 'Add at least two names to start.';
    return;
  }

  if (s.phase === 'voting' || s.phase === 'results') {
    $('#live').hidden = false;
    const voting = s.phase === 'voting';
    $('#qmeta').textContent = `Question ${s.qIndex + 1} of ${s.qCount}`;
    $('#qtext').textContent = s.question.text;
    $('#timerbox').hidden = !voting;
    if (voting) timer.set(s); else timer.stop();
    $('#votedline').textContent = `${s.total} of ${s.guestCount} guests have voted`;
    $('#lbtitle').textContent = voting ? 'Top names right now' : 'Result';
    $('#lb').replaceChildren(results(s));
    $('#end').hidden = !voting;
    const last = s.qIndex + 1 >= s.qCount;
    $('#next').hidden = voting;
    $('#next').textContent = last ? 'Show final results' : 'Next question';
    return;
  }

  timer.stop();
  $('#finished').hidden = false;
  $('#sum').replaceChildren(summary(s.history || []));
}

// ---------- wiring ----------
makeSortable($('#qrows'), { item: '.qrow', grip: '.grip', onDrop() {} });
makeSortable($('#qlist'), {
  item: '.qitem',
  grip: '.grip',
  onStart: () => { dragging = true; },
  onEnd: () => { dragging = false; },
  async onDrop(from, to, viaKeyboard) {
    if (viaKeyboard) focusGripAt = to;
    const ok = await act({ action: 'moveQuestion', from, to });
    if (!ok && lastState) render(lastState); // put the list back in the server's order if the move failed
  },
});
$('#addq').addEventListener('click', () => addQuestionRow());
$('#create').addEventListener('click', create);
$('#addname').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#newname');
  const name = input.value;
  if (!name.trim()) return;
  await act({ action: 'addName', name });
  input.value = '';
  input.focus();
});
$('#addq2').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#newq').value;
  await act({ action: 'addQuestion', text, seconds: Number($('#newsec').value) });
  $('#newq').value = '';
});
$('#lock').addEventListener('click', () => act({ action: 'setLocked', locked: !locked }));
$('#start').addEventListener('click', () => act({ action: 'start' }));
$('#end').addEventListener('click', () => act({ action: 'end' }));
$('#next').addEventListener('click', () => act({ action: 'next' }));

if (code && token) enterRoom();
else showSetup();
