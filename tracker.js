const CYCLE_SIZE = 4;
const MAX_DECK = CYCLE_SIZE * 2;

function createMatch(deck) {
  const evoCounts = {};
  for (const card of deck) {
    if (card.evoCycles > 0) evoCounts[card.key] = 0;
  }
  return {
    phase: "opening",
    hand: Array(CYCLE_SIZE).fill(null),
    queue: Array(CYCLE_SIZE).fill(null),
    evoCounts,
    playCounts: {},
    plays: 0,
  };
}

function cardOf(deck, key) {
  const card = deck.find((item) => item.key === key);
  if (!card) throw new Error(`Unknown card: ${key}`);
  return card;
}

function chargeEvolution(evoCounts, card) {
  if (!card.evoCycles) return evoCounts;
  const current = evoCounts[card.key] || 0;
  const next = current >= card.evoCycles ? 0 : current + 1;
  return { ...evoCounts, [card.key]: next };
}

function countPlay(state, card) {
  return {
    evoCounts: chargeEvolution(state.evoCounts, card),
    playCounts: { ...state.playCounts, [card.key]: (state.playCounts[card.key] || 0) + 1 },
  };
}

function playOpeningCard(state, deck, key) {
  if (state.phase !== "opening") throw new Error("The opening hand is already done");
  if (state.queue.includes(key)) throw new Error("That card is already in the queue");
  const card = cardOf(deck, key);
  const queue = [...state.queue.slice(1), key];
  return {
    ...state,
    phase: queue.includes(null) ? "opening" : "main",
    queue,
    ...countPlay(state, card),
    plays: state.plays + 1,
  };
}

function rotateHand(state, card, slot) {
  if (slot < 0) throw new Error("That card is not in the hand");
  const hand = state.hand.slice();
  const queue = [...state.queue];
  hand[slot] = queue.shift();
  queue.push(card.key);
  return {
    ...state,
    hand,
    queue,
    ...countPlay(state, card),
    plays: state.plays + 1,
  };
}

function playHandCard(state, deck, handIndex) {
  if (state.phase !== "main") throw new Error("Finish the opening hand first");
  const key = state.hand[handIndex];
  if (!key) throw new Error("No card in that hand slot");
  return rotateHand(state, cardOf(deck, key), handIndex);
}

function playDeckCard(state, deck, key) {
  if (state.phase !== "main") throw new Error("Finish the opening hand first");
  const card = cardOf(deck, key);
  if (state.queue.includes(key)) throw new Error("That card is in the cycle queue");
  const slot = state.hand.indexOf(key);
  return rotateHand(state, card, slot >= 0 ? slot : state.hand.indexOf(null));
}

function isEvolutionReady(state, card) {
  return card.evoCycles > 0 && (state.evoCounts[card.key] || 0) >= card.evoCycles;
}

function createSession(deck = []) {
  return { deck, state: createMatch(deck), history: [] };
}

function playCard(session, target) {
  const { deck, state } = session;
  const snapshot = { deck, state };
  if (target.handIndex !== undefined) {
    return { ...session, state: playHandCard(state, deck, target.handIndex), history: [...session.history, snapshot] };
  }
  const { entry } = target;
  const known = deck.some((card) => card.key === entry.key);
  if (!known && deck.length >= MAX_DECK) throw new Error("The tracked deck already has 8 cards");
  const nextDeck = known ? deck : [...deck, entry];
  const next = state.phase === "opening"
    ? playOpeningCard(state, nextDeck, entry.key)
    : playDeckCard(state, nextDeck, entry.key);
  return { ...session, deck: nextDeck, state: next, history: [...session.history, snapshot] };
}

function setCardForm(session, entry) {
  const { deck, state } = session;
  const index = deck.findIndex((card) => card.key === entry.key);
  if (index < 0) return session;
  const nextDeck = [...deck.slice(0, index), entry, ...deck.slice(index + 1)];
  const evoCounts = { ...state.evoCounts };
  if (entry.form === "evo") evoCounts[entry.key] = (state.playCounts[entry.key] || 0) % (entry.evoCycles + 1);
  else delete evoCounts[entry.key];
  return {
    ...session,
    deck: nextDeck,
    state: { ...state, evoCounts },
    history: [...session.history, { deck, state }],
  };
}

function undo(session) {
  if (!session.history.length) return session;
  const previous = session.history[session.history.length - 1];
  return {
    ...session,
    deck: previous.deck,
    state: previous.state,
    history: session.history.slice(0, -1),
  };
}

function resetMatch(session) {
  return { ...session, state: createMatch(session.deck), history: [] };
}

function averageCost(deck) {
  if (!deck.length) return 0;
  return deck.reduce((total, card) => total + card.cost, 0) / deck.length;
}

function isValidState(state, deck) {
  if (!state || typeof state !== "object") return false;
  const { phase, hand, queue, evoCounts, playCounts, plays } = state;
  if (phase !== "opening" && phase !== "main") return false;
  if (!Array.isArray(hand) || hand.length !== CYCLE_SIZE) return false;
  if (!Array.isArray(queue) || queue.length !== CYCLE_SIZE) return false;
  if (!evoCounts || typeof evoCounts !== "object") return false;
  if (!playCounts || typeof playCounts !== "object") return false;
  if (!Object.values(playCounts).every((count) => Number.isInteger(count) && count >= 0)) return false;
  if (!Number.isInteger(plays) || plays < 0) return false;
  for (const card of deck) {
    if (card.evoCycles <= 0) continue;
    const count = evoCounts[card.key];
    if (!Number.isInteger(count) || count < 0 || count > card.evoCycles) return false;
  }
  const keys = new Set(deck.map((card) => card.key));
  if (phase === "opening") {
    const opened = queue.filter((key) => key !== null);
    return hand.every((key) => key === null)
      && opened.every((key) => keys.has(key))
      && new Set(opened).size === opened.length;
  }
  if (hand.some((key) => key !== null && !keys.has(key))) return false;
  if (queue.some((key) => !keys.has(key))) return false;
  const cards = [...hand.filter((key) => key !== null), ...queue];
  return new Set(cards).size === cards.length;
}

const CycleTracker = {
  CYCLE_SIZE,
  MAX_DECK,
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
};

if (typeof module !== "undefined") {
  module.exports = CycleTracker;
}
