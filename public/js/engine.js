// 노 땡스(No Thanks!) 게임 엔진
// 브라우저와 Node 테스트에서 공용으로 쓰이는 순수 로직 모듈

export const CARD_MIN = 3;
export const CARD_MAX = 35;
export const REMOVED_COUNT = 9; // 시작 시 무작위로 덜어내는 카드 수

/** 인원 수에 따른 초기 칩 개수 (공식 규칙) */
export function chipsForPlayers(n) {
  if (n <= 5) return 11;
  if (n === 6) return 9;
  return 7; // 7인
}

/** Fisher–Yates 셔플 (rng 주입 가능 → 테스트 결정성 확보) */
export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 3~35 카드를 만들고 셔플한 뒤 9장을 제거해 24장 덱을 반환 */
export function buildDeck(rng = Math.random) {
  const full = [];
  for (let v = CARD_MIN; v <= CARD_MAX; v++) full.push(v);
  shuffle(full, rng);
  return full.slice(0, full.length - REMOVED_COUNT);
}

/** 연속된 카드는 가장 낮은 값만 계산한 카드 점수 합 */
export function scoreCards(cards) {
  const set = new Set(cards);
  let total = 0;
  for (const c of cards) {
    if (!set.has(c - 1)) total += c; // 연속 구간의 시작(=최솟값)만 합산
  }
  return total;
}

/** 특정 카드를 받았을 때 늘어나는 점수(음수면 오히려 점수가 줄어듦) */
export function marginalScore(cards, card) {
  return scoreCards([...cards, card]) - scoreCards(cards);
}

/** 최종 점수 = 카드 점수 - 칩 개수 (낮을수록 좋음) */
export function playerScore(player) {
  return scoreCards(player.cards) - player.chips;
}

/** 정렬된 카드를 연속 구간(런)들로 묶어 반환 */
export function groupRuns(cards) {
  const sorted = [...cards].sort((a, b) => a - b);
  const runs = [];
  let cur = [];
  for (const c of sorted) {
    if (cur.length && c === cur[cur.length - 1] + 1) {
      cur.push(c);
    } else {
      if (cur.length) runs.push(cur);
      cur = [c];
    }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

export class NoThanksGame {
  /**
   * @param {{players: {name:string, isBot:boolean}[], rng?: () => number}} options
   */
  constructor({ players, rng = Math.random } = {}) {
    if (!players || players.length < 3 || players.length > 7) {
      throw new Error('플레이어 수는 3~7명이어야 합니다.');
    }
    const startChips = chipsForPlayers(players.length);
    this.players = players.map((p, i) => ({
      index: i,
      name: p.name,
      isBot: !!p.isBot,
      chips: startChips,
      cards: [],
    }));
    this.deck = buildDeck(rng);
    this.pot = 0; // 현재 카드 위에 쌓인 칩
    this.current = 0; // 현재 차례 플레이어 인덱스
    this.finished = false;
    this.currentCard = this.deck.pop() ?? null; // 첫 카드 공개
    this.startChips = startChips;
    this.totalCards = this.deck.length + 1; // 게임에 쓰이는 총 카드 수
  }

  get activePlayer() {
    return this.players[this.current];
  }

  get cardsRemaining() {
    return this.deck.length + (this.currentCard != null ? 1 : 0);
  }

  /** 현재 플레이어가 칩을 낼 수 있는지 */
  canPass() {
    return !this.finished && this.activePlayer.chips > 0;
  }

  /** 칩 1개를 내고 다음 사람에게 넘김("노 땡스") */
  pass() {
    if (this.finished) throw new Error('이미 끝난 게임입니다.');
    const p = this.activePlayer;
    if (p.chips <= 0) throw new Error('칩이 없어 패스할 수 없습니다.');
    p.chips -= 1;
    this.pot += 1;
    this.current = (this.current + 1) % this.players.length;
    return { type: 'pass', player: p.index };
  }

  /** 현재 카드를 (쌓인 칩과 함께) 받음. 받은 사람이 다음 카드도 이어서 진행 */
  take() {
    if (this.finished) throw new Error('이미 끝난 게임입니다.');
    const p = this.activePlayer;
    const takenCard = this.currentCard;
    const takenPot = this.pot;
    p.cards.push(takenCard);
    p.cards.sort((a, b) => a - b);
    p.chips += takenPot;
    this.pot = 0;
    if (this.deck.length > 0) {
      this.currentCard = this.deck.pop();
    } else {
      this.currentCard = null;
      this.finished = true;
    }
    return { type: 'take', player: p.index, card: takenCard, chips: takenPot };
  }

  /** 순위표: 점수 오름차순(공동 순위 처리) */
  standings() {
    const rows = this.players.map((p) => ({
      index: p.index,
      name: p.name,
      isBot: p.isBot,
      cardScore: scoreCards(p.cards),
      chips: p.chips,
      score: playerScore(p),
      cards: [...p.cards],
    }));
    rows.sort((a, b) => a.score - b.score);
    let rank = 0;
    let prev = null;
    rows.forEach((r, i) => {
      if (prev === null || r.score !== prev) rank = i + 1;
      r.rank = rank;
      prev = r.score;
    });
    return rows;
  }
}

/**
 * AI 판단: 받을지('take') 패스할지('pass') 결정.
 * 핵심: 받아서 늘어나는 점수(marginal)를 쌓인 칩(pot)이 상쇄하면 받는다.
 * 연속 카드(가지고 있는 카드의 ±1)는 marginal이 작거나 음수라 자연스럽게 잘 받게 됨.
 */
export function aiDecide(game, playerIndex, difficulty = 'normal', rng = Math.random) {
  const p = game.players[playerIndex];
  if (p.chips <= 0) return 'take'; // 칩 없으면 무조건 받음
  const card = game.currentCard;
  const marginal = marginalScore(p.cards, card);
  let net = marginal - game.pot; // 낮을수록 받는 게 이득

  // 칩이 적을수록 방어적으로 조금 더 잘 받도록(칩 고갈 위험 회피)
  if (p.chips <= 3) net -= (4 - p.chips);

  // 난이도별 노이즈: easy는 실수 많음, hard는 정석대로
  const noise =
    difficulty === 'easy' ? (rng() * 9 - 4)
    : difficulty === 'hard' ? 0
    : (rng() * 3 - 1.5);

  return net + noise <= 0 ? 'take' : 'pass';
}
