import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeck,
  chipsForPlayers,
  scoreCards,
  marginalScore,
  playerScore,
  groupRuns,
  NoThanksGame,
  aiDecide,
  CARD_MIN,
  CARD_MAX,
  REMOVED_COUNT,
} from '../public/js/engine.js';

// 결정적 rng: 셔플/노이즈를 고정하기 위한 시퀀스
function seqRng(values) {
  let i = 0;
  return () => values[i++ % values.length];
}

test('덱은 24장이며 3~35 범위 내 고유 카드로 구성', () => {
  const deck = buildDeck(seqRng([0.1, 0.5, 0.9, 0.3]));
  assert.equal(deck.length, CARD_MAX - CARD_MIN + 1 - REMOVED_COUNT);
  assert.equal(deck.length, 24);
  const set = new Set(deck);
  assert.equal(set.size, deck.length, '중복 카드 없음');
  for (const c of deck) {
    assert.ok(c >= CARD_MIN && c <= CARD_MAX);
  }
});

test('인원별 초기 칩 수', () => {
  assert.equal(chipsForPlayers(3), 11);
  assert.equal(chipsForPlayers(5), 11);
  assert.equal(chipsForPlayers(6), 9);
  assert.equal(chipsForPlayers(7), 7);
});

test('연속 카드는 최솟값만 계산', () => {
  assert.equal(scoreCards([]), 0);
  assert.equal(scoreCards([7]), 7);
  assert.equal(scoreCards([5, 6, 7]), 5); // 하나의 런 → 5만
  assert.equal(scoreCards([5, 6, 7, 20]), 25); // 5 + 20
  assert.equal(scoreCards([3, 4, 10, 11, 12, 30]), 3 + 10 + 30);
});

test('marginalScore: 연결되는 카드는 이득', () => {
  // 6을 이미 갖고 5를 받으면 런 최솟값이 6→5로 낮아져 점수가 1 감소(-1)
  assert.equal(marginalScore([6], 5), -1);
  // 5를 이미 갖고 6을 받으면 점수 증가 없음(0)
  assert.equal(marginalScore([5], 6), 0);
  // 아무 관련 없는 20은 +20
  assert.equal(marginalScore([5], 20), 20);
});

test('playerScore = 카드점수 - 칩', () => {
  assert.equal(playerScore({ cards: [5, 6, 7], chips: 4 }), 5 - 4);
});

test('groupRuns: 연속 구간 분리', () => {
  assert.deepEqual(groupRuns([5, 6, 7, 20, 21, 30]), [[5, 6, 7], [20, 21], [30]]);
  assert.deepEqual(groupRuns([]), []);
});

test('pass는 칩 1개를 pot으로 옮기고 차례를 넘김', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.1, 0.2, 0.3]),
  });
  const startChips = game.startChips;
  assert.equal(game.current, 0);
  game.pass();
  assert.equal(game.players[0].chips, startChips - 1);
  assert.equal(game.pot, 1);
  assert.equal(game.current, 1);
});

test('take는 카드와 pot을 가져오고 같은 사람이 이어서 진행', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.1, 0.2, 0.3]),
  });
  game.pass(); // A가 칩 냄, 차례 B
  game.pass(); // B가 칩 냄, 차례 C
  assert.equal(game.pot, 2);
  assert.equal(game.current, 2);
  const card = game.currentCard;
  const ev = game.take(); // C가 받음
  assert.equal(ev.card, card);
  assert.equal(ev.chips, 2);
  assert.ok(game.players[2].cards.includes(card));
  assert.equal(game.pot, 0);
  assert.equal(game.current, 2, '받은 사람이 계속 진행');
});

test('칩이 없으면 패스 불가', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.5]),
  });
  game.players[0].chips = 0;
  assert.equal(game.canPass(), false);
  assert.throws(() => game.pass());
});

test('덱을 모두 소진하면 게임 종료', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.5]),
  });
  let guard = 0;
  while (!game.finished && guard++ < 1000) {
    game.take();
  }
  assert.equal(game.finished, true);
  assert.equal(game.currentCard, null);
  const totalCards = game.players.reduce((s, p) => s + p.cards.length, 0);
  assert.equal(totalCards, 24, '24장 모두 분배됨');
});

test('AI: 칩이 없으면 무조건 take', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.5]),
  });
  game.players[0].chips = 0;
  assert.equal(aiDecide(game, 0, 'hard'), 'take');
});

test('AI(hard): pot이 카드값을 상쇄하면 take, 아니면 pass', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.5]),
  });
  game.currentCard = 20;
  game.players[0].cards = [];
  game.pot = 0;
  assert.equal(aiDecide(game, 0, 'hard'), 'pass'); // 20짜리 카드에 칩 0 → 패스
  game.pot = 20;
  assert.equal(aiDecide(game, 0, 'hard'), 'take'); // pot이 카드값과 같음 → 받음
});

test('standings: 점수 오름차순 및 순위 부여', () => {
  const game = new NoThanksGame({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    rng: seqRng([0.5]),
  });
  game.players[0].cards = [30];
  game.players[0].chips = 0; // 점수 30
  game.players[1].cards = [5];
  game.players[1].chips = 2; // 점수 3
  game.players[2].cards = [10];
  game.players[2].chips = 0; // 점수 10
  const s = game.standings();
  assert.equal(s[0].name, 'B');
  assert.equal(s[0].rank, 1);
  assert.equal(s[2].name, 'A');
  assert.equal(s[2].rank, 3);
});
