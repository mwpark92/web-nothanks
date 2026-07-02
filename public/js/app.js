import { groupRuns } from './engine.js';

const $ = (sel) => document.querySelector(sel);
const EMOTES = ['👍', '😂', '😮', '😢', '🎉', '🔥', '😡', '🤔']; // 서버 허용 목록과 일치

// ---------- 클라이언트 식별자 (재접속용) ----------
function getClientId() {
  let id = localStorage.getItem('nt_client_id');
  if (!id) {
    id = 'c_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('nt_client_id', id);
  }
  return id;
}

const state = {
  clientId: getClientId(),
  name: localStorage.getItem('nt_name') || '',
  socket: null,
  room: null, // 최신 서버 스냅샷
  code: null, // 현재 방 코드
  soloOpponents: 2,
  soloDifficulty: 'normal',
  chatOpen: false,
  unread: 0,
  hasChat: false, // 사람이 2명 이상 → 채팅 사용 가능
};

// ---------- 화면 전환 ----------
function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $('#' + id).classList.add('active');
}

function myName() {
  return ($('#playerName').value || state.name || '플레이어').trim().slice(0, 10) || '플레이어';
}
function rememberName() {
  state.name = myName();
  localStorage.setItem('nt_name', state.name);
}

// ---------- 소켓 통신 ----------
function connect() {
  const socket = io();
  state.socket = socket;

  socket.on('connect', () => {
    $('#connBanner').classList.remove('show');
    // 방에 있던 중 재접속이면 자동 복귀
    if (state.code) {
      socket.emit('room:rejoin', { clientId: state.clientId, code: state.code }, (res) => {
        if (!res || !res.ok) { state.code = null; localStorage.removeItem('nt_room'); }
      });
    }
  });

  socket.on('disconnect', () => {
    if (state.code) $('#connBanner').classList.add('show');
  });

  socket.on('room:state', (snap) => onRoomState(snap));
  socket.on('chat:history', ({ messages }) => renderHistory(messages || []));
  socket.on('chat:msg', (msg) => onChatMsg(msg));
}

function emit(event, payload) {
  return new Promise((resolve) => {
    state.socket.emit(event, payload, (res) => resolve(res || { ok: false, error: '응답 없음' }));
  });
}

// ---------- 서버 상태 수신 ----------
function onRoomState(snap) {
  state.room = snap;
  state.code = snap.code;
  localStorage.setItem('nt_room', snap.code);

  updateChatAvailability(snap);

  if (snap.finished) {
    renderResult(snap);
    showScreen('result');
  } else if (snap.started) {
    renderGame(snap);
    showScreen('game');
  } else {
    renderLobby(snap);
    showScreen('lobby');
  }
}

// 사람이 2명 이상일 때만 채팅 노출(솔로에선 숨김)
function updateChatAvailability(snap) {
  const humans = snap.players.filter((p) => !p.isBot).length;
  state.hasChat = humans > 1;
  const show = state.hasChat ? '' : 'none';
  $('#chatBtn').style.display = show;
  $('#lobbyChatBtn').style.display = show;
  if (!state.hasChat) closeChat();
}

function me(snap) {
  return snap.players.find((p) => p.clientId === state.clientId);
}
function amHost(snap) {
  return snap && snap.hostClientId === state.clientId;
}

// ---------- 대기실 ----------
function renderLobby(snap) {
  $('#roomCode').textContent = snap.code;
  $('#playerCount').textContent = `${snap.players.length} / ${snap.maxPlayers}`;

  const host = amHost(snap);
  document.querySelectorAll('.host-only').forEach((el) => (el.style.display = host ? '' : 'none'));
  document.querySelectorAll('.guest-only').forEach((el) => (el.style.display = host ? 'none' : ''));

  // 난이도 세그먼트 반영
  $('#lobbyDifficultySeg').querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.val === snap.difficulty));

  $('#lobbyPlayers').innerHTML = snap.players
    .map((p) => {
      const tags = [];
      if (p.isHost) tags.push('<span class="tag host">방장</span>');
      if (p.isBot) tags.push('<span class="tag bot">봇</span>');
      if (!p.isBot && !p.connected) tags.push('<span class="tag off">접속 끊김</span>');
      const isMe = p.clientId === state.clientId;
      const rm = host && p.isBot
        ? `<button class="rm-bot" data-bot="${p.clientId}">✕</button>` : '';
      return `<div class="lobby-player${isMe ? ' me-row' : ''}">
        <span class="lp-name">${escapeHtml(p.name)}${isMe ? ' <span class="you">(나)</span>' : ''}</span>
        <span class="lp-tags">${tags.join('')}${rm}</span>
      </div>`;
    })
    .join('');

  const startBtn = $('#startGameBtn');
  if (startBtn) {
    const enough = snap.players.length >= snap.minPlayers;
    startBtn.disabled = !enough;
    startBtn.textContent = enough ? '게임 시작' : `게임 시작 (최소 ${snap.minPlayers}명)`;
  }
}

// ---------- 게임 ----------
function renderGame(snap) {
  $('#deckCount').textContent = snap.cardsRemaining;
  renderOpponents(snap);
  renderCard(snap);
  renderPot(snap);
  renderMe(snap);
  renderBanner(snap);
  renderActions(snap);
  renderLog(snap);
}

function renderOpponents(snap) {
  const box = $('#opponents');
  const others = snap.players.filter((p) => p.clientId !== state.clientId);
  // 인원이 많으면 2줄로 균형 있게 배치(한 줄 최대 4명) → 이름 잘림 방지
  const cols = others.length <= 4 ? others.length : Math.ceil(others.length / 2);
  box.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  box.innerHTML = others
    .map((p) => {
      const active = snap.currentClientId === p.clientId;
      const off = !p.isBot && !p.connected;
      // 상대 칩 개수는 비공개(서버가 null 로 가림) → '?' 로 표시
      const chipTxt = p.chips == null ? '🪙 ?' : `🪙${p.chips}`;
      return `<div class="opp${active ? ' active' : ''}${off ? ' off' : ''}">
        <div class="opp-head">
          <span class="opp-name">${escapeHtml(p.name)}${p.isBot ? ' 🤖' : ''}</span>
          <span class="opp-chips">${chipTxt}</span>
        </div>
        <div class="opp-cards">${runsHtml(p.cards, 'mini') || '<span class="opp-empty">—</span>'}</div>
      </div>`;
    })
    .join('');
}

let lastCard = null;
function renderCard(snap) {
  const card = $('#currentCard');
  const num = card.querySelector('.card-num');
  if (snap.currentCard == null) {
    card.classList.add('empty');
    num.textContent = '–';
    card.removeAttribute('data-num');
    return;
  }
  card.classList.remove('empty');
  num.textContent = snap.currentCard;
  card.setAttribute('data-num', snap.currentCard);
  if (snap.currentCard !== lastCard) {
    card.classList.remove('deal');
    void card.offsetWidth;
    card.classList.add('deal');
  }
  lastCard = snap.currentCard;
}

function renderPot(snap) {
  const pot = $('#pot');
  const n = snap.pot || 0;
  if (n === 0) { pot.innerHTML = ''; return; }
  const shown = Math.min(n, 12);
  let html = '';
  for (let i = 0; i < shown; i++) html += '<div class="chip"></div>';
  html += `<span class="pot-count">${n}</span>`;
  pot.innerHTML = html;
}

function renderMe(snap) {
  const p = me(snap);
  const box = $('#me');
  if (!p) { box.innerHTML = ''; return; }
  const active = snap.currentClientId === p.clientId;
  box.className = 'me' + (active ? ' active' : '');
  box.innerHTML = `
    <div class="me-head">
      <span>${escapeHtml(p.name)} <span class="you">(나)</span></span>
      <span class="me-chips">🪙 ${p.chips}개</span>
    </div>
    <div class="me-cards">${runsHtml(p.cards, 'me-card', 'me-run')}</div>`;
}

function renderBanner(snap) {
  const banner = $('#turnBanner');
  const cur = snap.players.find((p) => p.clientId === snap.currentClientId);
  const myTurn = snap.currentClientId === state.clientId;
  banner.classList.toggle('mine', myTurn);
  if (myTurn) {
    banner.textContent = '내 차례! 받을까, 넘길까?';
  } else if (cur) {
    banner.textContent = `${cur.name} 차례…`;
  } else {
    banner.textContent = '';
  }
}

let wasMyTurn = false;
function renderActions(snap) {
  const p = me(snap);
  const myTurn = snap.currentClientId === state.clientId && !snap.finished;
  const canPass = myTurn && p && p.chips > 0;
  $('#takeBtn').disabled = !myTurn;
  $('#passBtn').disabled = !canPass;
  $('.actions').classList.toggle('my-turn', myTurn);

  const takeSub = $('#takeSub');
  takeSub.textContent = myTurn && snap.pot > 0 ? `카드 + 칩 ${snap.pot}개` : '카드 가져오기';
  if (myTurn && !canPass) $('#turnBanner').textContent = '칩이 없어요! 받아야 합니다';

  // 내 차례로 새로 바뀌는 순간 진동으로 알림
  if (myTurn && !wasMyTurn) vibrate(35);
  wasMyTurn = myTurn;
}

function renderLog(snap) {
  const ev = snap.lastEvent;
  if (!ev) { $('#log').innerHTML = ''; return; }
  const who = ev.clientId === state.clientId ? '내' : ev.name;
  let msg;
  if (ev.type === 'take') {
    const chipTxt = ev.chips > 0 ? ` (+칩 ${ev.chips})` : '';
    msg = `<span class="hl">${escapeHtml(ev.name)}</span>가 <span class="hl">${ev.card}</span> 카드를 받음${chipTxt}`;
  } else {
    msg = `<span class="hl">${escapeHtml(ev.name)}</span>가 노 땡스 (칩 1개)`;
  }
  $('#log').innerHTML = msg;
}

// ---------- 결과 ----------
function renderResult(snap) {
  const rows = snap.standings || [];
  const meRow = rows.find((r) => r.clientId === state.clientId);
  const iWon = meRow && meRow.rank === 1;
  $('#resultTitle').textContent = iWon ? '🎉 승리!' : '게임 종료';

  $('#standings').innerHTML = rows
    .map((r) => {
      const cls = ['rank-row'];
      if (r.rank === 1) cls.push('win');
      if (r.clientId === state.clientId) cls.push('me-row');
      const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank;
      const isMe = r.clientId === state.clientId;
      return `<div class="${cls.join(' ')}">
        <div class="rank-badge">${medal}</div>
        <div class="rank-name">
          ${escapeHtml(r.name)}${isMe ? ' <span class="you">(나)</span>' : ''}
          <div class="rank-detail">카드 ${r.cardScore} − 칩 ${r.chips}</div>
        </div>
        <div class="rank-score">${r.score}</div>
      </div>`;
    })
    .join('');

  // 방장만 다시 시작 가능
  $('#againBtn').style.display = amHost(snap) ? '' : 'none';
}

// ---------- 카드 런 HTML ----------
function runsHtml(cards, cardClass, runClass) {
  if (!cards || !cards.length) return '';
  const runContainer = runClass || (cardClass === 'mini' ? 'mini-run' : 'me-run');
  return groupRuns(cards)
    .map((run) => {
      const cells = run
        .map((c, i) => `<span class="${cardClass}${i === 0 ? ' counted' : ''}">${c}</span>`)
        .join('');
      return `<span class="${runContainer}">${cells}</span>`;
    })
    .join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 채팅 / 이모티콘 ----------
function openChat() {
  if (!state.hasChat) return;
  state.chatOpen = true;
  state.unread = 0;
  updateBadges();
  $('#chatSheet').classList.add('open');
  scrollChatToBottom();
  setTimeout(() => $('#chatInput').focus(), 250);
}
function closeChat() {
  state.chatOpen = false;
  $('#chatSheet').classList.remove('open');
}
function updateBadges() {
  const show = state.unread > 0 && !state.chatOpen;
  $('#chatBadge').classList.toggle('show', show);
  $('#lobbyChatBadge').classList.toggle('show', show);
}
function scrollChatToBottom() {
  const box = $('#chatMessages');
  box.scrollTop = box.scrollHeight;
}
function ensureChatNotEmpty() {
  const box = $('#chatMessages');
  if (!box.querySelector('.cm')) {
    box.innerHTML = '<div class="chat-empty">아직 메시지가 없어요.<br>인사를 건네보세요 👋</div>';
  }
}
function renderHistory(messages) {
  const box = $('#chatMessages');
  box.innerHTML = '';
  messages.forEach((m) => appendMessage(m, false));
  ensureChatNotEmpty();
  scrollChatToBottom();
}
function appendMessage(msg, autoscroll = true) {
  const box = $('#chatMessages');
  const empty = box.querySelector('.chat-empty');
  if (empty) empty.remove();
  const mine = msg.clientId === state.clientId;
  const el = document.createElement('div');
  if (msg.kind === 'emote') {
    el.className = 'cm emote-line' + (mine ? ' mine' : '');
    el.innerHTML = `<span class="cm-name">${escapeHtml(msg.name)}</span><span class="cm-emote">${msg.emote}</span>`;
  } else {
    el.className = 'cm' + (mine ? ' mine' : '');
    el.innerHTML = `${mine ? '' : `<span class="cm-name">${escapeHtml(msg.name)}</span>`}<span class="cm-bubble">${escapeHtml(msg.text)}</span>`;
  }
  box.appendChild(el);
  if (autoscroll) scrollChatToBottom();
}
function onChatMsg(msg) {
  appendMessage(msg);
  if (msg.kind === 'emote') {
    floatEmote(msg);
  } else if (!state.chatOpen && msg.clientId !== state.clientId) {
    state.unread += 1;
    updateBadges();
  }
}
function floatEmote(msg) {
  const overlay = $('#emoteOverlay');
  const el = document.createElement('div');
  el.className = 'float-emote';
  el.style.left = (20 + Math.random() * 60) + '%'; // 화면 가로 20~80% 랜덤
  el.innerHTML = `<div class="fe-emoji">${msg.emote}</div><div class="fe-name">${escapeHtml(msg.name)}</div>`;
  overlay.appendChild(el);
  setTimeout(() => el.remove(), 2100);
}
function sendChat() {
  const input = $('#chatInput');
  const text = input.value;
  if (!text.trim()) return;
  state.socket.emit('chat:send', { text });
  input.value = '';
  input.focus();
}
function sendEmote(emote) {
  state.socket.emit('chat:emote', { emote });
  vibrate(15);
}

// ---------- 방 나가기 ----------
function leaveRoom() {
  if (state.socket) state.socket.emit('room:leave');
  state.code = null;
  state.room = null;
  wasMyTurn = false;
  state.unread = 0;
  state.hasChat = false;
  closeChat();
  updateBadges();
  $('#chatMessages').innerHTML = '';
  localStorage.removeItem('nt_room');
  showScreen('home');
}

// ---------- 인앱 토스트 ----------
let toastTimer = null;
function toast(msg, isError = true) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('err', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- 커스텀 확인 대화상자 ----------
function confirmDialog(msg) {
  return new Promise((resolve) => {
    const modal = $('#confirmModal');
    $('#confirmMsg').textContent = msg;
    modal.classList.add('open');
    const done = (val) => {
      modal.classList.remove('open');
      $('#confirmOk').onclick = null;
      $('#confirmCancel').onclick = null;
      modal.onclick = null;
      resolve(val);
    };
    $('#confirmOk').onclick = () => done(true);
    $('#confirmCancel').onclick = () => done(false);
    modal.onclick = (e) => { if (e.target === modal) done(false); };
  });
}

// ---------- 버튼 처리 중 상태 ----------
async function withBusy(btn, fn) {
  if (btn.classList.contains('busy')) return;
  btn.classList.add('busy');
  try { return await fn(); }
  finally { btn.classList.remove('busy'); }
}

// ---------- 진동 피드백 ----------
function vibrate(ms) {
  try { navigator.vibrate?.(ms); } catch { /* 미지원 무시 */ }
}

// ---------- 세그먼트 ----------
function bindSeg(selector, onChange) {
  const seg = $(selector);
  if (!seg) return;
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    seg.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    onChange(btn.dataset.val);
  });
}

// ---------- 초기화 ----------
function init() {
  connect();

  if (state.name) $('#playerName').value = state.name;

  // URL ?room=CODE 로 들어오면 참가 화면에 코드 채우기
  const params = new URLSearchParams(location.search);
  const roomParam = params.get('room');

  bindSeg('#opponentSeg', (v) => { state.soloOpponents = parseInt(v, 10); });
  bindSeg('#soloDifficultySeg', (v) => { state.soloDifficulty = v; });
  bindSeg('#lobbyDifficultySeg', async (v) => {
    if (amHost(state.room)) await emit('room:setDifficulty', { difficulty: v });
  });

  // 홈 네비게이션
  $('#toSoloBtn').addEventListener('click', () => { rememberName(); showScreen('solo'); });
  $('#toOnlineBtn').addEventListener('click', () => {
    rememberName();
    showScreen('online');
    if (roomParam) $('#joinCode').value = roomParam.toUpperCase();
  });
  document.querySelectorAll('.back').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.back === 'leave') leaveRoom();
      else showScreen(b.dataset.back);
    }));

  // 혼자 연습
  $('#startSoloBtn').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    rememberName();
    const res = await emit('solo:create', {
      clientId: state.clientId, name: myName(),
      opponents: state.soloOpponents, difficulty: state.soloDifficulty,
    });
    if (!res.ok) toast(res.error);
  }));

  // 방 만들기 / 참가
  $('#createRoomBtn').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    rememberName();
    const res = await emit('room:create', { clientId: state.clientId, name: myName(), difficulty: 'normal' });
    if (!res.ok) toast(res.error);
  }));
  $('#joinRoomBtn').addEventListener('click', joinRoom);
  $('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });

  function joinRoom() {
    return withBusy($('#joinRoomBtn'), async () => {
      rememberName();
      const code = ($('#joinCode').value || '').trim().toUpperCase();
      if (code.length !== 4) return toast('4자리 방 코드를 입력하세요.');
      const res = await emit('room:join', { clientId: state.clientId, name: myName(), code });
      if (!res.ok) toast(res.error);
    });
  }

  // 대기실
  $('#copyCodeBtn').addEventListener('click', async () => {
    const code = state.code || '';
    const url = `${location.origin}/?room=${code}`;
    try {
      await navigator.clipboard.writeText(url);
      $('#copyCodeBtn').textContent = '복사됨!';
      toast('초대 링크가 복사되었습니다', false);
      setTimeout(() => ($('#copyCodeBtn').textContent = '코드 복사'), 1500);
    } catch { toast(`방 코드: ${code}`, false); }
  });
  $('#addBotBtn').addEventListener('click', () => emit('room:addBot'));
  $('#startGameBtn').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const res = await emit('room:start');
    if (!res.ok) toast(res.error);
  }));
  $('#lobbyPlayers').addEventListener('click', (e) => {
    const btn = e.target.closest('.rm-bot');
    if (btn) emit('room:removeBot', { botClientId: btn.dataset.bot });
  });

  // 게임
  $('#takeBtn').addEventListener('click', () => emit('game:take'));
  $('#passBtn').addEventListener('click', () => emit('game:pass'));
  $('#menuBtn').addEventListener('click', async () => {
    if (await confirmDialog('게임에서 나갈까요?')) leaveRoom();
  });

  // 결과
  $('#againBtn').addEventListener('click', async () => {
    const res = await emit('room:restart');
    if (!res.ok) toast(res.error);
  });
  $('#exitBtn').addEventListener('click', leaveRoom);

  // 규칙 모달
  const rulesModal = $('#rulesModal');
  const openRules = () => rulesModal.classList.add('open');
  const closeRules = () => rulesModal.classList.remove('open');
  $('#rulesBtn').addEventListener('click', openRules);
  $('#helpBtn').addEventListener('click', openRules);
  $('#closeRules').addEventListener('click', closeRules);
  rulesModal.addEventListener('click', (e) => { if (e.target === rulesModal) closeRules(); });

  // 채팅 / 이모티콘
  const emoteBar = $('#emoteBar');
  EMOTES.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = e;
    b.setAttribute('aria-label', `${e} 보내기`);
    b.addEventListener('click', () => sendEmote(e));
    emoteBar.appendChild(b);
  });
  $('#chatBtn').addEventListener('click', openChat);
  $('#lobbyChatBtn').addEventListener('click', openChat);
  $('#chatClose').addEventListener('click', closeChat);
  $('#chatSend').addEventListener('click', sendChat);
  $('#chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
  $('#chatSheet').addEventListener('click', (e) => { if (e.target === $('#chatSheet')) closeChat(); });

  // 저장된 방이 있으면 재접속 시도(connect 핸들러에서 처리)
  state.code = localStorage.getItem('nt_room');
}

init();
