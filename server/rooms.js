// 방(room) 기반 멀티플레이어 게임 관리자
// 게임 상태는 서버가 권위적으로 보유하며, 순수 엔진(engine.js)을 재사용한다.
import { NoThanksGame, aiDecide, scoreCards } from '../public/js/engine.js';

const BOT_NAMES = ['앨리스', '밥', '카를로', '다니', '이브', '프랭크'];
const BOT_DELAY = 850; // 봇/자동 진행 딜레이(ms)
const MAX_PLAYERS = 7;
const MIN_PLAYERS = 3;
const ROOM_TTL_MS = 1000 * 60 * 60; // 마지막 활동 후 1시간 뒤 정리
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 혼동되는 글자(I,O,0,1) 제외
const ALLOWED_EMOTES = ['👍', '😂', '😮', '😢', '🎉', '🔥', '😡', '🤔'];
const CHAT_HISTORY_MAX = 60;
const CHAT_MAX_LEN = 200;

export class GameServer {
  constructor(io) {
    this.io = io;
    this.rooms = new Map(); // code -> room
    this.sockets = new Map(); // socket.id -> { code, clientId }
    io.on('connection', (socket) => this.onConnection(socket));
    setInterval(() => this.cleanup(), 1000 * 60 * 5).unref?.();
  }

  // ---------- 유틸 ----------
  makeCode() {
    let code;
    do {
      code = Array.from({ length: 4 }, () =>
        CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    return code;
  }

  makeRoom(hostClientId, difficulty = 'normal') {
    const code = this.makeCode();
    const room = {
      code,
      hostClientId,
      difficulty,
      seats: [], // { clientId, name, isBot, connected }
      chat: [], // 최근 텍스트 메시지 기록(재접속 복원용)
      game: null,
      started: false,
      lastEvent: null,
      aiTimer: null,
      updatedAt: Date.now(),
    };
    this.rooms.set(code, room);
    return room;
  }

  touch(room) { room.updatedAt = Date.now(); }

  seatOf(room, clientId) { return room.seats.find((s) => s.clientId === clientId); }

  unusedBotName(room) {
    const used = new Set(room.seats.map((s) => s.name));
    return BOT_NAMES.find((n) => !used.has(n)) || `봇${room.seats.length}`;
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const anyConnected = room.seats.some((s) => !s.isBot && s.connected);
      if (!anyConnected && now - room.updatedAt > ROOM_TTL_MS) {
        clearTimeout(room.aiTimer);
        this.rooms.delete(code);
      }
    }
  }

  // ---------- 연결 ----------
  onConnection(socket) {
    socket.on('room:create', (p, cb) => this.handle(() => this.createRoom(socket, p), cb));
    socket.on('room:join', (p, cb) => this.handle(() => this.joinRoom(socket, p), cb));
    socket.on('room:rejoin', (p, cb) => this.handle(() => this.rejoin(socket, p), cb));
    socket.on('solo:create', (p, cb) => this.handle(() => this.createSolo(socket, p), cb));
    socket.on('room:addBot', (p, cb) => this.handle(() => this.addBot(socket, p), cb));
    socket.on('room:removeBot', (p, cb) => this.handle(() => this.removeBot(socket, p), cb));
    socket.on('room:setDifficulty', (p, cb) => this.handle(() => this.setDifficulty(socket, p), cb));
    socket.on('room:start', (p, cb) => this.handle(() => this.startGame(socket, p), cb));
    socket.on('room:restart', (p, cb) => this.handle(() => this.restart(socket, p), cb));
    socket.on('room:leave', (p, cb) => this.handle(() => this.leave(socket), cb));
    socket.on('game:take', (p, cb) => this.handle(() => this.move(socket, 'take'), cb));
    socket.on('game:pass', (p, cb) => this.handle(() => this.move(socket, 'pass'), cb));
    socket.on('chat:send', (p, cb) => this.handle(() => this.chatSend(socket, p), cb));
    socket.on('chat:emote', (p, cb) => this.handle(() => this.chatEmote(socket, p), cb));
    socket.on('disconnect', () => this.onDisconnect(socket));
  }

  handle(fn, cb) {
    try {
      const res = fn() || {};
      if (typeof cb === 'function') cb({ ok: true, ...res });
    } catch (err) {
      if (typeof cb === 'function') cb({ ok: false, error: err.message });
    }
  }

  bind(socket, code, clientId) {
    this.sockets.set(socket.id, { code, clientId });
    socket.join(code);
  }

  sendChatHistory(socket, room) {
    if (room.chat.length) this.io.to(socket.id).emit('chat:history', { messages: room.chat });
  }

  // ---------- 방 조작 ----------
  createRoom(socket, { clientId, name, difficulty } = {}) {
    requireFields(clientId, name);
    const room = this.makeRoom(clientId, safeDifficulty(difficulty));
    room.seats.push({ clientId, name: cleanName(name), isBot: false, connected: true });
    this.bind(socket, room.code, clientId);
    this.broadcast(room);
    return { code: room.code };
  }

  joinRoom(socket, { clientId, name, code } = {}) {
    requireFields(clientId, name);
    const room = this.getRoom(code);
    if (room.started) throw new Error('이미 시작된 게임입니다.');
    if (room.seats.length >= MAX_PLAYERS) throw new Error('방이 가득 찼습니다 (최대 7명).');
    if (this.seatOf(room, clientId)) {
      // 동일 clientId 재참가 → 소켓만 갱신
      this.seatOf(room, clientId).connected = true;
    } else {
      room.seats.push({ clientId, name: cleanName(name), isBot: false, connected: true });
    }
    this.bind(socket, room.code, clientId);
    this.touch(room);
    this.broadcast(room);
    this.sendChatHistory(socket, room);
    return { code: room.code };
  }

  rejoin(socket, { clientId, code } = {}) {
    const room = this.rooms.get(String(code || '').toUpperCase());
    if (!room) throw new Error('방을 찾을 수 없습니다.');
    const seat = this.seatOf(room, clientId);
    if (!seat) throw new Error('해당 방의 좌석이 없습니다.');
    seat.connected = true;
    this.bind(socket, room.code, clientId);
    this.touch(room);
    this.broadcast(room);
    this.sendChatHistory(socket, room);
    this.scheduleAI(room); // 내 차례가 자동 진행 중이었다면 멈추도록 재평가
    return { code: room.code };
  }

  createSolo(socket, { clientId, name, opponents, difficulty } = {}) {
    requireFields(clientId, name);
    const n = Math.max(2, Math.min(6, parseInt(opponents, 10) || 2));
    const room = this.makeRoom(clientId, safeDifficulty(difficulty));
    room.seats.push({ clientId, name: cleanName(name), isBot: false, connected: true });
    for (let i = 0; i < n; i++) {
      room.seats.push({ clientId: `bot:${room.code}:${i}`, name: BOT_NAMES[i], isBot: true, connected: true });
    }
    this.bind(socket, room.code, clientId);
    this.beginGame(room);
    return { code: room.code };
  }

  addBot(socket, p) {
    const { room } = this.requireHost(socket);
    if (room.started) throw new Error('게임 진행 중에는 봇을 추가할 수 없습니다.');
    if (room.seats.length >= MAX_PLAYERS) throw new Error('방이 가득 찼습니다 (최대 7명).');
    const id = `bot:${room.code}:${Date.now()}`;
    room.seats.push({ clientId: id, name: this.unusedBotName(room), isBot: true, connected: true });
    this.touch(room);
    this.broadcast(room);
  }

  removeBot(socket, { botClientId } = {}) {
    const { room } = this.requireHost(socket);
    if (room.started) throw new Error('게임 진행 중에는 변경할 수 없습니다.');
    const idx = room.seats.findIndex((s) => s.clientId === botClientId && s.isBot);
    if (idx >= 0) room.seats.splice(idx, 1);
    this.touch(room);
    this.broadcast(room);
  }

  setDifficulty(socket, { difficulty } = {}) {
    const { room } = this.requireHost(socket);
    room.difficulty = safeDifficulty(difficulty);
    this.touch(room);
    this.broadcast(room);
  }

  startGame(socket) {
    const { room } = this.requireHost(socket);
    if (room.started) throw new Error('이미 시작되었습니다.');
    if (room.seats.length < MIN_PLAYERS) throw new Error('최소 3명이 필요합니다. (봇을 추가하세요)');
    this.beginGame(room);
  }

  restart(socket) {
    const { room } = this.requireHost(socket);
    // 게임 종료 후 같은 멤버로 다시 시작 → 대기실로
    clearTimeout(room.aiTimer);
    room.game = null;
    room.started = false;
    room.lastEvent = null;
    // 이탈한 사람 자리 정리
    room.seats = room.seats.filter((s) => s.isBot || s.connected);
    this.touch(room);
    this.broadcast(room);
  }

  beginGame(room) {
    room.game = new NoThanksGame({
      players: room.seats.map((s) => ({ name: s.name, isBot: s.isBot })),
    });
    room.started = true;
    room.lastEvent = null;
    this.touch(room);
    this.broadcast(room);
    this.scheduleAI(room);
  }

  // ---------- 게임 진행 ----------
  move(socket, action) {
    const ctx = this.ctx(socket);
    const { room, clientId } = ctx;
    const game = room.game;
    if (!game || game.finished) throw new Error('진행 중인 게임이 없습니다.');
    const seat = room.seats[game.current];
    if (seat.clientId !== clientId) throw new Error('당신의 차례가 아닙니다.');
    this.applyMove(room, action);
  }

  applyMove(room, action) {
    const game = room.game;
    let ev;
    if (action === 'pass' && game.canPass()) ev = game.pass();
    else ev = game.take(); // take 이거나, 칩이 없어 패스 불가한 경우
    room.lastEvent = this.describe(room, ev);
    this.touch(room);
    this.broadcast(room);
    if (game.finished) {
      clearTimeout(room.aiTimer);
    } else {
      this.scheduleAI(room);
    }
  }

  // 현재 차례가 봇이거나 접속이 끊긴 사람이면 자동으로 진행
  scheduleAI(room) {
    clearTimeout(room.aiTimer);
    const game = room.game;
    if (!game || game.finished) return;
    const seat = room.seats[game.current];
    const auto = seat.isBot || !seat.connected;
    if (!auto) return;
    room.aiTimer = setTimeout(() => {
      const g = room.game;
      if (!g || g.finished) return;
      const s = room.seats[g.current];
      if (!(s.isBot || !s.connected)) return; // 그 사이 사람이 복귀
      const decision = aiDecide(g, g.current, room.difficulty);
      this.applyMove(room, decision);
    }, BOT_DELAY);
  }

  describe(room, ev) {
    const seat = room.seats[ev.player];
    return {
      type: ev.type,
      name: seat.name,
      isBot: seat.isBot,
      card: ev.card ?? null,
      chips: ev.chips ?? 0,
    };
  }

  // ---------- 채팅 / 이모티콘 ----------
  chatSend(socket, { text } = {}) {
    const { room, clientId } = this.ctx(socket);
    const seat = this.seatOf(room, clientId);
    if (!seat) throw new Error('세션이 없습니다.');
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX_LEN);
    if (!clean) return;
    const msg = { id: msgId(), clientId, name: seat.name, kind: 'chat', text: clean, ts: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > CHAT_HISTORY_MAX) room.chat.shift();
    this.touch(room);
    this.io.to(room.code).emit('chat:msg', msg);
  }

  chatEmote(socket, { emote } = {}) {
    const { room, clientId } = this.ctx(socket);
    const seat = this.seatOf(room, clientId);
    if (!seat) throw new Error('세션이 없습니다.');
    if (!ALLOWED_EMOTES.includes(emote)) return; // 허용된 이모티콘만
    const msg = { id: msgId(), clientId, name: seat.name, kind: 'emote', emote, ts: Date.now() };
    this.touch(room);
    // 이모티콘은 일회성(기록에 남기지 않음)
    this.io.to(room.code).emit('chat:msg', msg);
  }

  // ---------- 이탈/재접속 ----------
  leave(socket) {
    const info = this.sockets.get(socket.id);
    if (!info) return;
    const room = this.rooms.get(info.code);
    this.sockets.delete(socket.id);
    socket.leave(info.code);
    if (!room) return;
    const seat = this.seatOf(room, info.clientId);
    if (!seat) return;
    if (room.started) {
      seat.connected = false; // 진행 중엔 자리 유지, 봇이 대신 진행
    } else {
      room.seats = room.seats.filter((s) => s.clientId !== info.clientId);
    }
    this.afterLeave(room, info.clientId);
  }

  onDisconnect(socket) {
    const info = this.sockets.get(socket.id);
    this.sockets.delete(socket.id);
    if (!info) return;
    const room = this.rooms.get(info.code);
    if (!room) return;
    const seat = this.seatOf(room, info.clientId);
    if (!seat) return;
    // 같은 clientId의 다른 소켓이 아직 살아있으면 무시
    for (const [, v] of this.sockets) {
      if (v.clientId === info.clientId && v.code === info.code) return;
    }
    if (room.started) seat.connected = false;
    else room.seats = room.seats.filter((s) => s.clientId !== info.clientId);
    this.afterLeave(room, info.clientId);
  }

  afterLeave(room, clientId) {
    const humans = room.seats.filter((s) => !s.isBot);
    if (humans.length === 0) {
      // 사람이 아무도 없으면 방 정리
      clearTimeout(room.aiTimer);
      this.rooms.delete(room.code);
      return;
    }
    // 방장이 나갔으면 다른 사람에게 위임
    if (room.hostClientId === clientId) {
      const next = humans.find((s) => s.connected) || humans[0];
      room.hostClientId = next.clientId;
    }
    this.touch(room);
    this.broadcast(room);
    this.scheduleAI(room); // 나간 사람 차례면 자동 진행
  }

  // ---------- 조회 헬퍼 ----------
  getRoom(code) {
    const room = this.rooms.get(String(code || '').toUpperCase());
    if (!room) throw new Error('방을 찾을 수 없습니다. 코드를 확인하세요.');
    return room;
  }

  ctx(socket) {
    const info = this.sockets.get(socket.id);
    if (!info) throw new Error('세션이 없습니다. 다시 접속하세요.');
    const room = this.rooms.get(info.code);
    if (!room) throw new Error('방을 찾을 수 없습니다.');
    return { room, clientId: info.clientId };
  }

  requireHost(socket) {
    const ctx = this.ctx(socket);
    if (ctx.room.hostClientId !== ctx.clientId) throw new Error('방장만 할 수 있습니다.');
    return ctx;
  }

  // ---------- 상태 브로드캐스트 ----------
  // 칩(토큰) 개수는 비공개 정보다. 진행 중에는 본인 칩만 내려주고, 남의 칩은
  // null 로 가려서 클라이언트가 데이터로도 알 수 없게 한다(게임 종료 시 공개).
  snapshot(room, viewerId = null) {
    const game = room.game;
    const revealAll = !game || game.finished;
    const seats = room.seats.map((s, i) => {
      const gp = game ? game.players[i] : null;
      const chipsVisible = revealAll || s.clientId === viewerId;
      return {
        clientId: s.clientId,
        name: s.name,
        isBot: s.isBot,
        connected: s.connected,
        isHost: s.clientId === room.hostClientId,
        chips: gp && chipsVisible ? gp.chips : null,
        cards: gp ? [...gp.cards] : [], // 가져간 카드는 공개 정보
        cardScore: gp ? scoreCards(gp.cards) : 0,
      };
    });
    const snap = {
      code: room.code,
      difficulty: room.difficulty,
      started: room.started,
      finished: !!(game && game.finished),
      hostClientId: room.hostClientId,
      players: seats,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      lastEvent: room.lastEvent,
    };
    if (game) {
      snap.pot = game.pot;
      snap.currentCard = game.currentCard;
      snap.cardsRemaining = game.cardsRemaining;
      snap.totalCards = game.totalCards;
      snap.currentClientId = game.finished ? null : room.seats[game.current].clientId;
      if (game.finished) {
        snap.standings = game.standings().map((r) => ({
          ...r,
          clientId: room.seats[r.index].clientId,
        }));
      }
    }
    return snap;
  }

  broadcast(room) {
    // 뷰어마다 다른 스냅샷(남의 칩 가림)을 보내야 하므로 소켓별로 개별 전송
    for (const [socketId, info] of this.sockets) {
      if (info.code !== room.code) continue;
      this.io.to(socketId).emit('room:state', this.snapshot(room, info.clientId));
    }
  }
}

// ---------- 순수 헬퍼 ----------
function cleanName(name) {
  return String(name || '').trim().slice(0, 10) || '플레이어';
}
function safeDifficulty(d) {
  return ['easy', 'normal', 'hard'].includes(d) ? d : 'normal';
}
function msgId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function requireFields(clientId, name) {
  if (!clientId) throw new Error('clientId가 필요합니다.');
  if (!name || !String(name).trim()) throw new Error('이름을 입력하세요.');
}
