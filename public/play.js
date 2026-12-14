'use strict';
const code = (new URLSearchParams(location.search).get('c') || '').toUpperCase().slice(0, 5);
let guestId = store(`nv-guest-${code}`);
let myVote = null;
let order = [];
let orderFor = -1;
let last = null;
let avatarSeed = Number(store('nv-avatar')) || Math.floor(Math.random() * 2 ** 31);
let meSeed = null;
const seenGuests = new Set();

function drawPick() {
  $('#avpick').replaceChildren(avatar(avatarSeed, 'xl'));
}
$('#shuffle').addEventListener('click', () => {
  avatarSeed = Math.floor(Math.random() * 2 ** 31);
  drawPick();
});

function showError(msg) {
  const el = $('#err');
  el.textContent = msg || '';
  el.hidden = !msg;
}

function hideAll() {
  for (const id of ['join', 'wait', 'live', 'finished']) $('#' + id).hidden = true;
}

async function start() {
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    showError('That game code is not valid.');
    return;
  }
  try {
    const r = await fetch(`/api/rooms/${code}`);
    if (!r.ok) throw new Error('Game not found. Check the code.');
  } catch (e) {
    showError(e.message);
    return;
  }
  if (guestId) listen();
  else {
    $('#jcode').textContent = code;
    $('#join').hidden = false;
    $('#nick').value = store('nv-nick') || '';
    drawPick();
    $('#nick').focus();
  }
}

function listen() {
  connect(
    `/api/rooms/${code}/state?guest=${encodeURIComponent(guestId)}`,
    render,
    () => {
      // Our guest id is unknown to the server (room restarted or expired): join again.
      store(`nv-guest-${code}`, null);
      guestId = null;
      hideAll();
      start();
    },
    (ok) => { $('#conn').hidden = ok; },
  );
}

$('#joinform').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  try {
    const nick = $('#nick').value;
    const r = await api(`/api/rooms/${code}/join`, { nickname: nick, avatar: avatarSeed });
    store('nv-nick', r.nickname);
    store('nv-avatar', String(r.avatar));
    store(`nv-guest-${code}`, r.guestId);
    guestId = r.guestId;
    $('#join').hidden = true;
    listen();
  } catch (err) {
    showError(err.message);
  }
});

const timer = makeTimer($('#time'), $('#bar'));

function shuffled(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function vote(i) {
  const prev = myVote;
  myVote = i;
  drawChoices(last);
  try {
    await api(`/api/rooms/${code}/vote`, { guestId, index: i });
    showError('');
  } catch (e) {
    myVote = prev;
    drawChoices(last);
    showError(e.message);
  }
}

function drawChoices(s) {
  const open = s.phase === 'voting';
  $('#choices').replaceChildren(
    ...order.map((i) =>
      h('button', {
        type: 'button',
        class: `choice${myVote === i ? ' sel' : ''}`,
        'aria-pressed': myVote === i ? 'true' : 'false',
        disabled: !open,
        onclick: () => vote(i),
      }, s.names[i]),
    ),
  );
}

function render(s) {
  last = s;
  hideAll();
  showError('');

  if (s.phase === 'lobby') {
    $('#wait').hidden = false;
    $('#hi').textContent = s.nickname ? `You're in, ${s.nickname}!` : "You're in!";
    if (meSeed !== s.avatar) {
      meSeed = s.avatar;
      $('#me').replaceChildren(avatar(s.avatar, 'xl'));
    }
    renderGuests($('#guestgrid'), s.guests, seenGuests);
    return;
  }

  if (s.phase === 'finished') {
    timer.stop();
    $('#finished').hidden = false;
    $('#sum').replaceChildren(summary(s.history || []));
    return;
  }

  $('#live').hidden = false;
  const voting = s.phase === 'voting';
  if (orderFor !== s.qIndex) {
    orderFor = s.qIndex;
    order = shuffled(s.names.length);
  }
  myVote = s.myVote;
  $('#qmeta').textContent = `Question ${s.qIndex + 1} of ${s.qCount}`;
  $('#qtext').textContent = s.question.text;
  $('#timerbox').hidden = !voting;
  if (voting) timer.set(s); else timer.stop();
  $('#status').textContent = voting
    ? (myVote === null ? 'Tap a name to vote. You can change your vote until time runs out.' : 'Vote saved. You can still change it.')
    : (myVote === null ? 'Time is up. You did not vote.' : `Time is up. You voted for ${s.names[myVote]}.`);
  $('#choicecard').hidden = !voting && myVote === null;
  drawChoices(s);
  $('#lbtitle').textContent = voting ? 'Top names right now' : 'Result';
  $('#lb').replaceChildren(results(s));
}

start();
