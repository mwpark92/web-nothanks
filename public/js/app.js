import { NoThanksGame, aiDecide, scoreCards, groupRuns } from './engine.js';

const BOT_NAMES = ['앨리스', '밥', '카를로', '다니', '이브', '프랭크'];
// 봇 행동 사이 딜레이(ms). ?fast=1 로 가속 가능(테스트용)
const BOT_DELAY = new URLSearchParams(location.search).has('fast') ? 30 : 750;

const $ = (sel) => document.querySelector(sel);

const state = {
  game: null,
  difficulty: 'normal',
  opponents: 2,
  name: '나',
  busy: false, // 봇 진행 중 입력 잠금
};

// ---------- 화면 전환 ----------
function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $('#' + id).classList.add('active');
}

// ---------- 세그먼트 컨트롤 ----------
function bindSeg(selector, onChange) {
  const seg = $(selector);
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    seg.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    onChange(btn.dataset.val);
  });
}

// ---------- 게임 시작 ----------
function startGame() {
  const name = ($('#playerName').value || '나').trim().slice(0, 10) || '나';
  state.name = name;
  const players = [{ name, isBot: false }];
  for (let i = 0; i < state.opponents; i++) {
    players.push({ name: BOT_NAMES[i], isBot: true });
  }
  state.game = new NoThanksGame({ players });
  state.busy = false;
  showScreen('game');
  clearLog();
  render(true);
  // 첫 차례가 봇이면 진행
  loop();
}

// ---------- 메인 진행 루프 ----------
function loop() {
  const game = state.game;
  if (game.finished) {
    setTimeout(showResults, 500);
    return;
  }
  const p = game.activePlayer;
  if (!p.isBot) {
    // 사람 차례: 입력 대기
    state.busy = false;
    render();
    return;
  }
  // 봇 차례
  state.busy = true;
  render();
  setTimeout(() => {
    const decision = aiDecide(game, game.current, state.difficulty);
    if (decision === 'take') {
      const ev = game.take();
      logAction(ev);
      render(true);
    } else {
      const ev = game.pass();
      logAction(ev);
      render();
    }
    loop();
  }, BOT_DELAY);
}

// ---------- 사람 행동 ----------
function humanTake() {
  if (state.busy || state.game.finished || !state.game.activePlayer || state.game.activePlayer.isBot) return;
  const ev = state.game.take();
  logAction(ev);
  render(true);
  loop();
}

function humanPass() {
  const game = state.game;
  if (state.busy || game.finished || game.activePlayer.isBot) return;
  if (!game.canPass()) return;
  const ev = game.pass();
  logAction(ev);
  render();
  loop();
}

// ---------- 렌더링 ----------
function render(dealAnim = false) {
  const game = state.game;
  if (!game) return;

  $('#deckCount').textContent = game.cardsRemaining;

  renderOpponents();
  renderCard(dealAnim);
  renderPot();
  renderMe();
  renderBanner();
  renderActions();
}

function renderOpponents() {
  const game = state.game;
  const box = $('#opponents');
  box.innerHTML = '';
  game.players.forEach((p) => {
    if (!p.isBot) return;
    const el = document.createElement('div');
    el.className = 'opp' + (game.current === p.index && !game.finished ? ' active' : '');
    el.innerHTML = `
      <div class="opp-head">
        <span class="opp-name">${escapeHtml(p.name)}</span>
        <span class="opp-chips">🪙${p.chips}</span>
      </div>
      <div class="opp-cards">${runsHtml(p.cards, 'mini') || '<span class="opp-empty">—</span>'}</div>`;
    box.appendChild(el);
  });
}

function renderCard(dealAnim) {
  const game = state.game;
  const card = $('#currentCard');
  const num = card.querySelector('.card-num');
  if (game.currentCard == null) {
    card.classList.add('empty');
    num.textContent = '–';
    card.removeAttribute('data-num');
    return;
  }
  card.classList.remove('empty');
  num.textContent = game.currentCard;
  card.setAttribute('data-num', game.currentCard);
  if (dealAnim) {
    card.classList.remove('deal');
    void card.offsetWidth; // 리플로우로 애니메이션 재시작
    card.classList.add('deal');
  }
}

function renderPot() {
  const pot = $('#pot');
  const n = state.game.pot;
  if (n === 0) {
    pot.innerHTML = '';
    return;
  }
  const shown = Math.min(n, 12);
  let html = '';
  for (let i = 0; i < shown; i++) html += '<div class="chip"></div>';
  html += `<span class="pot-count">${n}</span>`;
  pot.innerHTML = html;
}

function renderMe() {
  const game = state.game;
  const me = game.players.find((p) => !p.isBot);
  const box = $('#me');
  box.className = 'me' + (game.current === me.index && !game.finished ? ' active' : '');
  box.innerHTML = `
    <div class="me-head">
      <span>${escapeHtml(me.name)} <span style="color:var(--muted);font-size:11px">(나)</span></span>
      <span class="me-chips">🪙 ${me.chips}개</span>
    </div>
    <div class="me-cards">${runsHtml(me.cards, 'me-card', 'me-run')}</div>`;
}

function renderBanner() {
  const game = state.game;
  const banner = $('#turnBanner');
  const p = game.activePlayer;
  if (game.finished) {
    banner.textContent = '게임 종료';
    banner.classList.remove('mine');
    return;
  }
  if (p.isBot) {
    banner.textContent = `${p.name} 고민 중…`;
    banner.classList.remove('mine');
  } else {
    banner.textContent = '내 차례! 받을까, 넘길까?';
    banner.classList.add('mine');
  }
}

function renderActions() {
  const game = state.game;
  const p = game.activePlayer;
  const myTurn = !game.finished && !p.isBot && !state.busy;
  const takeBtn = $('#takeBtn');
  const passBtn = $('#passBtn');
  takeBtn.disabled = !myTurn;
  passBtn.disabled = !myTurn || !game.canPass();

  const takeSub = $('#takeSub');
  if (myTurn && game.pot > 0) {
    takeSub.textContent = `카드 + 칩 ${game.pot}개`;
  } else {
    takeSub.textContent = '카드 가져오기';
  }
  if (myTurn && !game.canPass()) {
    $('#turnBanner').textContent = '칩이 없어요! 받아야 합니다';
  }
}

// ---------- 카드 런 HTML ----------
function runsHtml(cards, cardClass, runClass) {
  if (!cards.length) return '';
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

// ---------- 로그 ----------
function clearLog() { $('#log').innerHTML = ''; }
function logAction(ev) {
  const game = state.game;
  const p = game.players[ev.player];
  const who = p.isBot ? p.name : '내';
  let msg;
  if (ev.type === 'take') {
    const chipTxt = ev.chips > 0 ? ` (+칩 ${ev.chips})` : '';
    msg = `<span class="hl">${escapeHtml(who)}</span>가 <span class="hl">${ev.card}</span> 카드를 받음${chipTxt}`;
  } else {
    msg = `<span class="hl">${escapeHtml(who)}</span>가 노 땡스 (칩 1개)`;
  }
  $('#log').innerHTML = msg;
}

// ---------- 결과 ----------
function showResults() {
  const game = state.game;
  const rows = game.standings();
  showScreen('result');
  const winner = rows[0];
  const meRow = rows.find((r) => !r.isBot);
  const iWon = winner.rank === meRow.rank;
  $('#resultTitle').textContent = iWon ? '🎉 승리!' : '게임 종료';

  $('#standings').innerHTML = rows
    .map((r) => {
      const cls = ['rank-row'];
      if (r.rank === 1) cls.push('win');
      if (!r.isBot) cls.push('me-row');
      const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank;
      return `
        <div class="${cls.join(' ')}">
          <div class="rank-badge">${medal}</div>
          <div class="rank-name">
            ${escapeHtml(r.name)}${!r.isBot ? ' <span style="color:var(--accent2)">(나)</span>' : ''}
            <div class="rank-detail">카드 ${r.cardScore} − 칩 ${r.chips}</div>
          </div>
          <div class="rank-score">${r.score}</div>
        </div>`;
    })
    .join('');
}

// ---------- 유틸 ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 이벤트 바인딩 ----------
function init() {
  bindSeg('#opponentSeg', (v) => { state.opponents = parseInt(v, 10); });
  bindSeg('#difficultySeg', (v) => { state.difficulty = v; });

  $('#startBtn').addEventListener('click', startGame);
  $('#againBtn').addEventListener('click', () => showScreen('setup'));
  $('#takeBtn').addEventListener('click', humanTake);
  $('#passBtn').addEventListener('click', humanPass);

  $('#menuBtn').addEventListener('click', () => {
    if (confirm('게임을 그만두고 시작 화면으로 갈까요?')) showScreen('setup');
  });

  const rulesModal = $('#rulesModal');
  const openRules = () => rulesModal.classList.add('open');
  const closeRules = () => rulesModal.classList.remove('open');
  $('#rulesBtn').addEventListener('click', openRules);
  $('#helpBtn').addEventListener('click', openRules);
  $('#closeRules').addEventListener('click', closeRules);
  rulesModal.addEventListener('click', (e) => { if (e.target === rulesModal) closeRules(); });
}

init();
