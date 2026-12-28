const test = require("node:test");
const assert = require("node:assert/strict");
const { CARDS, RARITIES } = require("./cards.js");
const {
  CYCLE_SIZE,
  createMatch,
  playOpeningCard,
  playHandCard,
  isEvolutionReady,
  queueView,
  createSession,
  playCard,
  undo,
  resetMatch,
  deckStats,
  isValidState,
} = require("./tracker.js");

const BY_KEY = new Map(CARDS.map((card) => [card.key, card]));

function makeDeck(keys, evoKeys = []) {
  return keys.map((key) => {
    const base = BY_KEY.get(key);
    assert.ok(base, `unknown card in test: ${key}`);
    const evo = evoKeys.includes(key);
    return {
      key,
      name: base.name,
      cost: base.cost,
      rarity: base.rarity,
      type: base.type,
      form: evo ? "evo" : "base",
      evoCycles: evo ? base.evoCycles : 0,
    };
  });
}

const DECK_KEYS = ["knight", "archers", "giant", "fireball", "arrows", "zap", "cannon", "musketeer"];

function openWith(deck, playKeys) {
  let state = createMatch(deck);
  for (const key of playKeys) state = playOpeningCard(state, deck, key);
  return state;
}

test("card data matches the December 2026 set", () => {
  assert.equal(CARDS.length, 124);
  assert.equal(new Set(CARDS.map((card) => card.key)).size, 124);
  assert.equal(new Set(CARDS.map((card) => card.name)).size, 124);
  const rarityCounts = {};
  for (const card of CARDS) rarityCounts[card.rarity] = (rarityCounts[card.rarity] || 0) + 1;
  assert.deepEqual(rarityCounts, { Common: 29, Rare: 31, Epic: 33, Legendary: 22, Champion: 9 });
  assert.deepEqual(RARITIES, ["Common", "Rare", "Epic", "Legendary", "Champion"]);
  const evolutions = CARDS.filter((card) => card.evoCycles > 0);
  assert.equal(evolutions.length, 46);
  assert.equal(evolutions.filter((card) => card.evoCycles === 1).length, 15);
  assert.equal(evolutions.filter((card) => card.evoCycles === 2).length, 31);
  assert.equal(CARDS.filter((card) => card.hasHero).length, 18);
  assert.ok(CARDS.every((card) => card.evoCycles === 0 || card.evoCycles === 1 || card.evoCycles === 2));
  assert.ok(CARDS.every((card) => Number.isInteger(card.cost) && card.cost >= 1 && card.cost <= 9));
  assert.equal(BY_KEY.get("knight").evoCycles, 2);
  assert.equal(BY_KEY.get("giant").evoCycles, 1);
  assert.equal(BY_KEY.get("mirror").evoCycles, 2);
  assert.equal(BY_KEY.get("archer-queen").evoCycles, 1);
  assert.equal(BY_KEY.get("archer-queen").rarity, "Champion");
  assert.equal(BY_KEY.get("knight").hasHero, true);
  assert.equal(BY_KEY.get("barbarian-king").rarity, "Champion");
  assert.equal(BY_KEY.get("barbarian-king").hasHero, false);
});

test("opening plays move into the queue and the hand is revealed on the 4th play", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  let state = createMatch(deck);
  assert.equal(state.phase, "opening");
  assert.deepEqual(queueView(state), [null, null, null, null]);
  assert.deepEqual(state.hand, []);
  assert.equal(state.evoCounts.knight, 0);

  state = playOpeningCard(state, deck, "knight");
  assert.equal(state.phase, "opening");
  assert.deepEqual(queueView(state), [null, null, null, "knight"]);
  assert.equal(state.evoCounts.knight, 1);

  state = playOpeningCard(state, deck, "giant");
  state = playOpeningCard(state, deck, "fireball");
  assert.equal(state.phase, "opening");
  assert.deepEqual(queueView(state), [null, "knight", "giant", "fireball"]);

  state = playOpeningCard(state, deck, "arrows");
  assert.equal(state.phase, "main");
  assert.deepEqual(state.openingPlays, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(state.queue, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(state.hand, ["archers", "zap", "cannon", "musketeer"]);
  assert.equal(state.plays, 4);
  assert.deepEqual(queueView(state), state.queue);
});

test("opening rejects repeats and hand plays", () => {
  const deck = makeDeck(DECK_KEYS);
  const state = playOpeningCard(createMatch(deck), deck, "knight");
  assert.throws(() => playOpeningCard(state, deck, "knight"), /already in the queue/);
  assert.throws(() => playHandCard(state, deck, 0), /Reveal the opening hand first/);
  const main = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.throws(() => playOpeningCard(main, deck, "archers"), /already revealed/);
  assert.throws(() => playHandCard(main, deck, 4), /No card in that hand slot/);
});

test("playing a hand card sends it to the back of the queue and pulls the front card into the last slot", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  state = playHandCard(state, deck, 1);
  assert.deepEqual(state.hand, ["archers", "cannon", "musketeer", "knight"]);
  assert.deepEqual(state.queue, ["giant", "fireball", "arrows", "zap"]);
  assert.equal(state.plays, 5);
});

test("four more plays bring the hand back to the first queue order", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  const firstHand = [...state.hand];
  const firstQueue = [...state.queue];
  for (let play = 0; play < CYCLE_SIZE; play += 1) state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, firstQueue);
  assert.deepEqual(state.queue, firstHand);
});

test("two-cycle evolution charges on normal plays, shows ready, then resets after the evolved play", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  const knight = deck.find((card) => card.key === "knight");
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.equal(state.evoCounts.knight, 1);
  assert.equal(isEvolutionReady(state, knight), false);

  state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, ["zap", "cannon", "musketeer", "knight"]);
  state = playHandCard(state, deck, 3);
  assert.equal(state.evoCounts.knight, 2);
  assert.equal(isEvolutionReady(state, knight), true);
  assert.deepEqual(state.hand, ["zap", "cannon", "musketeer", "giant"]);

  for (let play = 0; play < CYCLE_SIZE; play += 1) state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, ["fireball", "arrows", "archers", "knight"]);
  assert.equal(isEvolutionReady(state, knight), true);

  state = playHandCard(state, deck, 3);
  assert.equal(state.evoCounts.knight, 0);
  assert.equal(isEvolutionReady(state, knight), false);
  assert.deepEqual(state.hand, ["fireball", "arrows", "archers", "zap"]);
  assert.deepEqual(state.queue, ["cannon", "musketeer", "giant", "knight"]);
});

test("one-cycle evolution is ready after a single play and resets on the evolved play", () => {
  const deck = makeDeck(DECK_KEYS, ["giant"]);
  const giant = deck.find((card) => card.key === "giant");
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.equal(state.evoCounts.giant, 1);
  assert.equal(isEvolutionReady(state, giant), true);
  state = playHandCard(state, deck, 0);
  state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, ["cannon", "musketeer", "knight", "giant"]);
  assert.equal(isEvolutionReady(state, giant), true);
  state = playHandCard(state, deck, 3);
  assert.equal(state.evoCounts.giant, 0);
  assert.equal(isEvolutionReady(state, giant), false);
  assert.deepEqual(state.hand, ["cannon", "musketeer", "knight", "fireball"]);
});

test("cards without an evolution form keep no counter", () => {
  const deck = makeDeck(DECK_KEYS);
  const state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(state.evoCounts, {});
  assert.equal(isEvolutionReady(state, deck[0]), false);
});

test("undo restores earlier states, including across the opening reveal", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  let session = createSession(deck);
  for (const key of ["knight", "giant", "fireball", "arrows"]) session = playCard(session, { slot: "pool", key });
  assert.equal(session.state.phase, "main");
  session = playCard(session, { slot: "hand", index: 2 });
  assert.equal(session.state.plays, 5);

  session = undo(session);
  assert.equal(session.state.plays, 4);
  session = undo(session);
  assert.equal(session.state.phase, "opening");
  assert.deepEqual(session.state.openingPlays, ["knight", "giant", "fireball"]);
  assert.equal(session.state.evoCounts.knight, 1);

  session = undo(session);
  session = undo(session);
  session = undo(session);
  assert.equal(session.state.plays, 0);
  assert.equal(session.history.length, 0);
  const unchanged = undo(session);
  assert.equal(unchanged, session);
});

test("reset match keeps the deck and clears state and history", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  let session = createSession(deck);
  for (const key of ["knight", "giant", "fireball", "arrows"]) session = playCard(session, { slot: "pool", key });
  session = resetMatch(session);
  assert.equal(session.state.phase, "opening");
  assert.equal(session.state.plays, 0);
  assert.deepEqual(session.state.openingPlays, []);
  assert.deepEqual(session.state.evoCounts, { knight: 0 });
  assert.equal(session.history.length, 0);
  assert.deepEqual(session.deck, deck);
});

test("deckStats reports the average elixir cost", () => {
  const deck = makeDeck(DECK_KEYS);
  assert.deepEqual(deckStats(deck), { average: 27 / 8 });
  assert.deepEqual(deckStats([]), { average: 0 });
});

test("isValidState accepts real states and rejects corrupted ones", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  const main = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  const opening = createMatch(deck);
  assert.equal(isValidState(main, deck), true);
  assert.equal(isValidState(opening, deck), true);
  assert.equal(isValidState(playOpeningCard(opening, deck, "knight"), deck), true);
  assert.equal(isValidState({ ...opening, openingPlays: ["knight", "knight"] }, deck), false);
  assert.equal(isValidState({ ...opening, phase: "weird" }, deck), false);
  assert.equal(isValidState({ hand: main.hand, queue: main.queue, evoCounts: { knight: 0 }, plays: 4 }, deck), false);
  assert.equal(isValidState({ ...main, hand: main.hand.slice(0, 3) }, deck), false);
  assert.equal(isValidState({ ...main, evoCounts: { knight: 3 } }, deck), false);
  assert.equal(isValidState({ ...main, evoCounts: {} }, deck), false);
  assert.equal(isValidState({ ...main, queue: [...main.queue.slice(0, 3), "golem"] }, deck), false);
  assert.equal(isValidState({ ...main, queue: [main.hand[0], ...main.queue.slice(1)] }, deck), false);
  assert.equal(isValidState(null, deck), false);
});
