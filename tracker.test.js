const test = require("node:test");
const assert = require("node:assert/strict");
const { CARDS, RARITIES } = require("./cards.js");
const {
  CYCLE_SIZE,
  createMatch,
  playOpeningCard,
  playHandCard,
  playDeckCard,
  isEvolutionReady,
  createSession,
  playCard,
  setCardForm,
  undo,
  resetMatch,
  averageCost,
  isValidState,
} = require("./tracker.js");

const BY_KEY = new Map(CARDS.map((card) => [card.key, card]));

function makeEntry(key, form = "base") {
  const base = BY_KEY.get(key);
  assert.ok(base, `unknown card in test: ${key}`);
  const safeForm = form === "evo" && base.evoCycles > 0 ? "evo" : form === "hero" && base.hasHero ? "hero" : "base";
  return {
    key,
    name: base.name,
    cost: base.cost,
    rarity: base.rarity,
    type: base.type,
    form: safeForm,
    evoCycles: safeForm === "evo" ? base.evoCycles : 0,
  };
}

function makeDeck(keys, evoKeys = []) {
  return keys.map((key) => makeEntry(key, evoKeys.includes(key) ? "evo" : "base"));
}

const DECK_KEYS = ["knight", "archers", "giant", "fireball", "arrows", "zap", "cannon", "musketeer"];

function openWith(deck, playKeys) {
  let state = createMatch(deck);
  for (const key of playKeys) state = playOpeningCard(state, deck, key);
  return state;
}

function playKnown(session, key) {
  return playCard(session, { entry: session.deck.find((card) => card.key === key) });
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

test("opening plays fill the queue and leave four unknown hand slots", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  let state = createMatch(deck);
  assert.equal(state.phase, "opening");
  assert.deepEqual(state.queue, [null, null, null, null]);
  assert.deepEqual(state.hand, [null, null, null, null]);
  assert.equal(state.evoCounts.knight, 0);

  state = playOpeningCard(state, deck, "knight");
  assert.equal(state.phase, "opening");
  assert.deepEqual(state.queue, [null, null, null, "knight"]);
  assert.equal(state.evoCounts.knight, 1);

  state = playOpeningCard(state, deck, "giant");
  state = playOpeningCard(state, deck, "fireball");
  assert.equal(state.phase, "opening");
  assert.deepEqual(state.queue, [null, "knight", "giant", "fireball"]);

  state = playOpeningCard(state, deck, "arrows");
  assert.equal(state.phase, "main");
  assert.deepEqual(state.queue, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(state.hand, [null, null, null, null]);
  assert.equal(state.plays, 4);
});

test("opening rejects repeats and hand plays", () => {
  const deck = makeDeck(DECK_KEYS);
  const state = playOpeningCard(createMatch(deck), deck, "knight");
  assert.throws(() => playOpeningCard(state, deck, "knight"), /already in the queue/);
  assert.throws(() => playHandCard(state, deck, 0), /Finish the opening hand first/);
  const main = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.throws(() => playOpeningCard(main, deck, "archers"), /opening hand is already done/);
  assert.throws(() => playHandCard(main, deck, 0), /No card in that hand slot/);
  assert.throws(() => playHandCard(main, deck, 4), /No card in that hand slot/);
});

test("playing a new deck card pulls the queue front into the first unknown hand slot", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  state = playDeckCard(state, deck, "zap");
  assert.deepEqual(state.hand, ["knight", null, null, null]);
  assert.deepEqual(state.queue, ["giant", "fireball", "arrows", "zap"]);
  assert.equal(state.plays, 5);
  state = playDeckCard(state, deck, "musketeer");
  assert.deepEqual(state.hand, ["knight", "giant", null, null]);
  assert.deepEqual(state.queue, ["fireball", "arrows", "zap", "musketeer"]);
});

test("playing a known hand card again refills its slot from the queue front", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  state = playDeckCard(state, deck, "zap");
  state = playDeckCard(state, deck, "knight");
  assert.deepEqual(state.hand, ["giant", null, null, null]);
  assert.deepEqual(state.queue, ["fireball", "arrows", "zap", "knight"]);
  assert.equal(state.plays, 6);
  state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, ["fireball", null, null, null]);
  assert.deepEqual(state.queue, ["arrows", "zap", "knight", "giant"]);
  assert.equal(state.plays, 7);
});

test("rejects cards that sit in the queue and empty hand slots", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.throws(() => playDeckCard(state, deck, "giant"), /in the cycle queue/);
  state = playDeckCard(state, deck, "zap");
  assert.throws(() => playDeckCard(state, deck, "fireball"), /in the cycle queue/);
  assert.throws(() => playHandCard(state, deck, 1), /No card in that hand slot/);
});

test("four new cards fill the hand and four more plays swap hand and queue", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  for (const key of ["zap", "musketeer", "cannon", "archers"]) state = playDeckCard(state, deck, key);
  assert.deepEqual(state.hand, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(state.queue, ["zap", "musketeer", "cannon", "archers"]);
  assert.equal(state.plays, 8);
  const hand = [...state.hand];
  const queue = [...state.queue];
  for (let slot = 0; slot < CYCLE_SIZE; slot += 1) state = playHandCard(state, deck, slot);
  assert.deepEqual(state.hand, queue);
  assert.deepEqual(state.queue, hand);
  assert.equal(state.plays, 12);
});

test("two-cycle evolution charges on normal plays, shows ready, then resets after the evolved play", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  const knight = deck.find((card) => card.key === "knight");
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.equal(state.evoCounts.knight, 1);
  assert.equal(isEvolutionReady(state, knight), false);

  state = playDeckCard(state, deck, "zap");
  assert.deepEqual(state.hand, ["knight", null, null, null]);
  state = playDeckCard(state, deck, "knight");
  assert.equal(state.evoCounts.knight, 2);
  assert.equal(isEvolutionReady(state, knight), true);
  assert.deepEqual(state.hand, ["giant", null, null, null]);
  assert.deepEqual(state.queue, ["fireball", "arrows", "zap", "knight"]);

  for (const key of ["musketeer", "cannon", "archers"]) state = playDeckCard(state, deck, key);
  assert.deepEqual(state.hand, ["giant", "fireball", "arrows", "zap"]);
  assert.deepEqual(state.queue, ["knight", "musketeer", "cannon", "archers"]);
  state = playHandCard(state, deck, 0);
  assert.deepEqual(state.hand, ["knight", "fireball", "arrows", "zap"]);
  assert.equal(isEvolutionReady(state, knight), true);

  state = playHandCard(state, deck, 0);
  assert.equal(state.evoCounts.knight, 0);
  assert.equal(isEvolutionReady(state, knight), false);
  assert.deepEqual(state.hand, ["musketeer", "fireball", "arrows", "zap"]);
  assert.deepEqual(state.queue, ["cannon", "archers", "giant", "knight"]);
});

test("one-cycle evolution is ready after a single play and resets on the evolved play", () => {
  const deck = makeDeck(DECK_KEYS, ["giant"]);
  const giant = deck.find((card) => card.key === "giant");
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  assert.equal(state.evoCounts.giant, 1);
  assert.equal(isEvolutionReady(state, giant), true);
  state = playDeckCard(state, deck, "zap");
  state = playDeckCard(state, deck, "knight");
  assert.deepEqual(state.hand, ["giant", null, null, null]);
  assert.deepEqual(state.queue, ["fireball", "arrows", "zap", "knight"]);
  assert.equal(isEvolutionReady(state, giant), true);
  state = playHandCard(state, deck, 0);
  assert.equal(state.evoCounts.giant, 0);
  assert.equal(isEvolutionReady(state, giant), false);
  assert.deepEqual(state.hand, ["fireball", null, null, null]);
  assert.deepEqual(state.queue, ["arrows", "zap", "knight", "giant"]);
});

test("cards without an evolution form keep no counter", () => {
  const deck = makeDeck(DECK_KEYS);
  let state = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  state = playDeckCard(state, deck, "zap");
  assert.deepEqual(state.evoCounts, {});
  assert.equal(isEvolutionReady(state, deck[0]), false);
});

test("a match starts with no known cards and learns each new card as it is played", () => {
  let session = createSession();
  assert.deepEqual(session.deck, []);
  assert.equal(session.state.phase, "opening");
  assert.deepEqual(session.state.queue, [null, null, null, null]);
  session = playCard(session, { entry: makeEntry("knight") });
  assert.deepEqual(session.deck.map((card) => card.key), ["knight"]);
  assert.deepEqual(session.state.queue, [null, null, null, "knight"]);
  assert.equal(session.state.playCounts.knight, 1);
  for (const key of ["giant", "fireball", "arrows"]) session = playCard(session, { entry: makeEntry(key) });
  assert.equal(session.state.phase, "main");
  assert.deepEqual(session.deck.map((card) => card.key), ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(session.state.queue, ["knight", "giant", "fireball", "arrows"]);
  assert.deepEqual(session.state.hand, [null, null, null, null]);

  session = playCard(session, { entry: makeEntry("zap") });
  assert.equal(session.deck.length, 5);
  assert.deepEqual(session.state.hand, ["knight", null, null, null]);
  assert.deepEqual(session.state.queue, ["giant", "fireball", "arrows", "zap"]);

  session = playKnown(session, "knight");
  assert.equal(session.deck.length, 5);
  assert.deepEqual(session.state.hand, ["giant", null, null, null]);
  assert.deepEqual(session.state.queue, ["fireball", "arrows", "zap", "knight"]);
  assert.equal(session.state.playCounts.knight, 2);

  session = playCard(session, { handIndex: 0 });
  assert.equal(session.state.plays, 7);
  assert.deepEqual(session.state.hand, ["fireball", null, null, null]);
  assert.deepEqual(session.state.queue, ["arrows", "zap", "knight", "giant"]);

  const fresh = playCard(createSession(), { entry: makeEntry("knight") });
  assert.throws(() => playCard(fresh, { entry: makeEntry("knight") }), /already in the queue/);
});

test("a full tracked deck rejects a ninth card", () => {
  let session = createSession(makeDeck(DECK_KEYS));
  for (const key of ["knight", "giant", "fireball", "arrows"]) session = playKnown(session, key);
  assert.throws(() => playCard(session, { entry: makeEntry("ice-spirit") }), /already has 8 cards/);
  assert.deepEqual(session.deck.map((card) => card.key), DECK_KEYS);
});

test("marking a card as Evolution mid-match charges it from its plays so far", () => {
  const deck = makeDeck(DECK_KEYS);
  let session = createSession(deck);
  for (const key of ["knight", "giant", "fireball", "arrows"]) session = playKnown(session, key);
  assert.deepEqual(session.state.evoCounts, {});
  session = setCardForm(session, makeEntry("knight", "evo"));
  assert.equal(session.deck.find((card) => card.key === "knight").form, "evo");
  assert.equal(session.state.evoCounts.knight, 1);

  session = setCardForm(session, makeEntry("knight", "hero"));
  assert.equal(session.deck.find((card) => card.key === "knight").form, "hero");
  assert.equal(session.state.evoCounts.knight, undefined);

  session = setCardForm(session, makeEntry("knight", "evo"));
  assert.equal(session.state.evoCounts.knight, 1);
  session = undo(session);
  assert.equal(session.deck.find((card) => card.key === "knight").form, "hero");
  assert.equal(session.state.evoCounts.knight, undefined);

  let two = createSession(deck);
  for (const key of ["knight", "giant", "fireball", "arrows", "zap", "knight"]) two = playKnown(two, key);
  assert.equal(two.state.playCounts.knight, 2);
  two = setCardForm(two, makeEntry("knight", "evo"));
  assert.equal(two.state.evoCounts.knight, 2);
  assert.equal(isEvolutionReady(two.state, two.deck.find((card) => card.key === "knight")), true);
});

test("undo restores earlier states, including learned cards", () => {
  let session = createSession();
  for (const key of ["knight", "giant", "fireball", "arrows"]) session = playCard(session, { entry: makeEntry(key) });
  assert.equal(session.state.phase, "main");
  assert.equal(session.deck.length, 4);
  session = playCard(session, { entry: makeEntry("zap") });
  assert.equal(session.deck.length, 5);
  assert.deepEqual(session.state.hand, ["knight", null, null, null]);
  session = playKnown(session, "knight");
  assert.equal(session.state.plays, 6);

  session = undo(session);
  assert.equal(session.state.plays, 5);
  assert.equal(session.deck.length, 5);
  assert.deepEqual(session.state.queue, ["giant", "fireball", "arrows", "zap"]);
  session = undo(session);
  assert.equal(session.state.plays, 4);
  assert.equal(session.deck.length, 4);
  assert.deepEqual(session.state.hand, [null, null, null, null]);
  assert.deepEqual(session.state.queue, ["knight", "giant", "fireball", "arrows"]);
  session = undo(session);
  assert.equal(session.state.phase, "opening");
  assert.equal(session.state.plays, 3);
  assert.deepEqual(session.state.queue, [null, "knight", "giant", "fireball"]);
  assert.equal(session.deck.length, 3);

  session = undo(session);
  session = undo(session);
  session = undo(session);
  assert.equal(session.state.plays, 0);
  assert.equal(session.deck.length, 0);
  assert.equal(session.history.length, 0);
  const unchanged = undo(session);
  assert.equal(unchanged, session);
});

test("reset match keeps the learned deck and clears state and history", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  let session = createSession(deck);
  for (const key of ["knight", "giant", "fireball", "arrows", "zap"]) session = playKnown(session, key);
  session = resetMatch(session);
  assert.equal(session.state.phase, "opening");
  assert.equal(session.state.plays, 0);
  assert.deepEqual(session.state.queue, [null, null, null, null]);
  assert.deepEqual(session.state.hand, [null, null, null, null]);
  assert.deepEqual(session.state.evoCounts, { knight: 0 });
  assert.deepEqual(session.state.playCounts, {});
  assert.equal(session.history.length, 0);
  assert.deepEqual(session.deck, deck);
});

test("averageCost reports the average elixir cost", () => {
  const deck = makeDeck(DECK_KEYS);
  assert.equal(averageCost(deck), 27 / 8);
  assert.equal(averageCost([]), 0);
});

test("isValidState accepts real states and rejects corrupted ones", () => {
  const deck = makeDeck(DECK_KEYS, ["knight"]);
  const main = openWith(deck, ["knight", "giant", "fireball", "arrows"]);
  const played = playDeckCard(main, deck, "zap");
  const opening = createMatch(deck);
  const partialDeck = makeDeck(["knight", "giant", "fireball", "arrows"]);
  const partial = openWith(partialDeck, ["knight", "giant", "fireball", "arrows"]);
  assert.equal(isValidState(main, deck), true);
  assert.equal(isValidState(played, deck), true);
  assert.equal(isValidState(opening, deck), true);
  assert.equal(isValidState(partial, partialDeck), true);
  assert.equal(isValidState(createMatch([]), []), true);
  assert.equal(isValidState(playOpeningCard(opening, deck, "knight"), deck), true);
  assert.equal(isValidState({ ...opening, queue: ["knight", "knight", null, null] }, deck), false);
  assert.equal(isValidState({ ...opening, queue: ["golem", null, null, null] }, deck), false);
  assert.equal(isValidState({ ...opening, hand: ["knight", null, null, null] }, deck), false);
  assert.equal(isValidState({ ...opening, phase: "weird" }, deck), false);
  assert.equal(isValidState({ hand: main.hand, queue: main.queue, evoCounts: { knight: 0 }, plays: 4 }, deck), false);
  assert.equal(isValidState({ ...main, playCounts: null }, deck), false);
  assert.equal(isValidState({ ...main, playCounts: { knight: -1 } }, deck), false);
  assert.equal(isValidState({ ...main, queue: ["knight", "giant", "fireball"] }, deck), false);
  assert.equal(isValidState({ ...main, queue: ["knight", "giant", "fireball", null] }, deck), false);
  assert.equal(isValidState({ ...main, hand: ["archers", "archers", null, null] }, deck), false);
  assert.equal(isValidState({ ...main, hand: ["golem", null, null, null] }, deck), false);
  assert.equal(isValidState({ ...main, hand: main.hand.slice(0, 3) }, deck), false);
  assert.equal(isValidState({ ...main, evoCounts: { knight: 3 } }, deck), false);
  assert.equal(isValidState({ ...main, evoCounts: {} }, deck), false);
  assert.equal(isValidState({ ...main, queue: [...main.queue.slice(0, 3), "golem"] }, deck), false);
  assert.equal(isValidState({ ...played, queue: ["knight", ...played.queue.slice(1)] }, deck), false);
  assert.equal(isValidState(null, deck), false);
});
