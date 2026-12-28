const CYCLE_SIZE = 4;

function createMatch(deck) {
  const evoCounts = {};
  for (const card of deck) {
    if (card.evoCycles > 0) evoCounts[card.key] = 0;
  }
  return {
    phase: "opening",
    openingPlays: [],
    hand: [],
    queue: [],
    evoCounts,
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

function playOpeningCard(state, deck, key) {
  if (state.phase !== "opening") throw new Error("Opening hand is already revealed");
  if (state.openingPlays.includes(key)) throw new Error("That card is already in the queue");
  const card = cardOf(deck, key);
  const openingPlays = [...state.openingPlays, key];
  const plays = state.plays + 1;
  const evoCounts = chargeEvolution(state.evoCounts, card);
  if (openingPlays.length < CYCLE_SIZE) {
    return { ...state, openingPlays, plays, evoCounts };
  }
  const seen = new Set(openingPlays);
  return {
    phase: "main",
    openingPlays,
    hand: deck.filter((item) => !seen.has(item.key)).map((item) => item.key),
    queue: openingPlays,
    evoCounts,
    plays,
  };
}

function playHandCard(state, deck, handIndex) {
  if (state.phase !== "main") throw new Error("Reveal the opening hand first");
  const key = state.hand[handIndex];
  if (!key) throw new Error("No card in that hand slot");
  const card = cardOf(deck, key);
  const hand = state.hand.filter((_, index) => index !== handIndex);
  const queue = [...state.queue];
  hand.push(queue.shift());
  queue.push(key);
  return {
    ...state,
    hand,
    queue,
    evoCounts: chargeEvolution(state.evoCounts, card),
    plays: state.plays + 1,
  };
}

function isEvolutionReady(state, card) {
  return card.evoCycles > 0 && (state.evoCounts[card.key] || 0) >= card.evoCycles;
}

function queueView(state) {
  if (state.phase === "main") return state.queue.slice();
  const unknown = Array(CYCLE_SIZE - state.openingPlays.length).fill(null);
  return [...unknown, ...state.openingPlays];
}

function createSession(deck) {
  return { deck, state: createMatch(deck), history: [] };
}

function playCard(session, target) {
  const state = target.slot === "hand"
    ? playHandCard(session.state, session.deck, target.index)
    : playOpeningCard(session.state, session.deck, target.key);
  return { ...session, state, history: [...session.history, session.state] };
}

function undo(session) {
  if (!session.history.length) return session;
  return {
    ...session,
    state: session.history[session.history.length - 1],
    history: session.history.slice(0, -1),
  };
}

function resetMatch(session) {
  return { ...session, state: createMatch(session.deck), history: [] };
}

function deckStats(deck) {
  if (!deck.length) return { average: 0 };
  const costs = deck.map((card) => card.cost);
  const total = costs.reduce((sum, cost) => sum + cost, 0);
  return { average: total / costs.length };
}

function isValidState(state, deck) {
  if (!state || typeof state !== "object") return false;
  if (!Array.isArray(state.openingPlays) || !Array.isArray(state.hand) || !Array.isArray(state.queue)) return false;
  if (!state.evoCounts || typeof state.evoCounts !== "object") return false;
  if (!Number.isInteger(state.plays) || state.plays < 0) return false;
  const keys = new Set(deck.map((card) => card.key));
  const listed = [...state.openingPlays, ...state.hand, ...state.queue];
  if (!listed.every((key) => keys.has(key))) return false;
  for (const card of deck) {
    if (card.evoCycles <= 0) continue;
    const count = state.evoCounts[card.key];
    if (!Number.isInteger(count) || count < 0 || count > card.evoCycles) return false;
  }
  if (state.phase === "opening") {
    return state.openingPlays.length < CYCLE_SIZE
      && new Set(state.openingPlays).size === state.openingPlays.length
      && state.hand.length === 0
      && state.queue.length === 0;
  }
  if (state.phase === "main") {
    const total = [...state.hand, ...state.queue];
    if (state.openingPlays.length !== CYCLE_SIZE) return false;
    if (state.hand.length !== CYCLE_SIZE || state.queue.length !== CYCLE_SIZE) return false;
    if (new Set([...state.openingPlays, ...total]).size !== CYCLE_SIZE * 2) return false;
    return new Set(total).size === CYCLE_SIZE * 2;
  }
  return false;
}

const CycleTracker = {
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
};

if (typeof module !== "undefined") {
  module.exports = CycleTracker;
}
