(function () {
  "use strict";

  const STORAGE_KEY = "cr-cycle-tracker-v1";
  const ICON_BASE = "https://cdn.royaleapi.com/static/img/cards-150/";
  const LOCAL_ICONS = { "barbarian-king": "icons/barbarian-king.png" };
  const FILTERS = [
    { value: "All", label: "All" },
    ...RARITIES.map((rarity) => ({ value: rarity, label: rarity })),
    { value: "Evo", label: "Evo ◆" },
    { value: "Hero", label: "Hero ★" },
  ];

  const { CYCLE_SIZE, createSession, playCard, undo, resetMatch, isValidState, isEvolutionReady, queueView, deckStats } = CycleTracker;

  const CATALOG = new Map(CARDS.map((card) => [card.key, card]));
  const CATALOG_SORTED = [...CARDS].sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));

  const viewEl = document.getElementById("view");
  const topbarActionsEl = document.getElementById("topbar-actions");
  const toastEl = document.getElementById("toast");

  let deck;
  let session;
  let view = "tracker";
  let draft = [];
  let pickerQuery = "";
  let pickerFilter = "All";
  let toastTimer = 0;
  let lastTrackerState = null;

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  }

  function makeDeckEntry(base, form) {
    const safeForm = form === "evo" && base.evoCycles > 0 ? "evo" : form === "hero" && base.hasHero ? "hero" : "base";
    const evoCycles = safeForm === "evo" ? base.evoCycles : 0;
    return {
      key: base.key,
      name: base.name,
      cost: base.cost,
      rarity: base.rarity,
      type: base.type,
      form: safeForm,
      evoCycles,
    };
  }

  function hydrateDeck(rawDeck) {
    if (!Array.isArray(rawDeck) || rawDeck.length !== CYCLE_SIZE * 2) return null;
    const entries = [];
    const seen = new Set();
    for (const item of rawDeck) {
      const base = item && CATALOG.get(item.key);
      if (!base || seen.has(base.key)) return null;
      seen.add(base.key);
      entries.push(makeDeckEntry(base, item.form));
    }
    return entries;
  }

  function readStorage() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      console.warn("Could not read saved tracker state", error);
      return null;
    }
  }

  function writeStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        deck: deck.map((entry) => ({ key: entry.key, form: entry.form, evoCycles: entry.evoCycles })),
        state: session.state,
        history: session.history,
      }));
    } catch (error) {
      console.warn("Could not save tracker state", error);
    }
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2400);
  }

  function focusSearch() {
    const input = document.getElementById("card-search");
    if (input instanceof HTMLInputElement) input.focus({ preventScroll: true });
  }

  function focusSlot(key) {
    const button = document.querySelector(`.slot-tile[data-key="${key}"]`);
    if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  }

  function resetPickerScroll() {
    const grid = document.getElementById("picker-grid");
    if (grid) grid.scrollTop = 0;
  }

  function initialsOf(name) {
    return name
      .replace(/[^A-Za-z. ]/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }

  function faceHTML(entry, options = {}) {
    const { evolved = false, hero = false, extra = "", nameClass = "" } = options;
    let imgKey = entry.key;
    let fallback = "";
    if (hero) {
      imgKey = `${entry.key}-hero`;
      fallback = entry.key;
    } else if (evolved) {
      imgKey = `${entry.key}-ev1`;
      fallback = entry.key;
    }
    const fallbackAttr = fallback ? ` data-fallback="${ICON_BASE}${fallback}.png"` : "";
    const nameAttr = nameClass ? ` ${nameClass}` : "";
    const src = LOCAL_ICONS[imgKey] || `${ICON_BASE}${imgKey}.png`;
    return `<span class="card-art"><span class="card-fallback" aria-hidden="true">${esc(initialsOf(entry.name))}</span><img class="card-img" src="${src}"${fallbackAttr} alt="" loading="lazy" draggable="false"><span class="cost" aria-hidden="true">${entry.cost}</span>${extra}</span><span class="card-name${nameAttr}" title="${esc(entry.name)}">${esc(entry.name)}</span>`;
  }

  function evoBadge(entry, state, showCount = true) {
    if (entry.form !== "evo") return "";
    const cycles = entry.evoCycles;
    const count = state ? state.evoCounts[entry.key] || 0 : 0;
    if (count >= cycles) {
      return `<span class="evo-chip ready" title="Evolution ready: the next play is evolved"><b>EVO!</b></span>`;
    }
    const pips = Array.from({ length: cycles }, (_, index) => `<i class="pip${index < count ? " on" : ""}"></i>`).join("");
    const countText = showCount ? `<span class="evo-count">${count}/${cycles}</span>` : "";
    return `<span class="evo-chip" title="Evolution charge: ${count} of ${cycles} cycles">${pips}${countText}</span>`;
  }

  function tileClass(entry, ready, ...extra) {
    return ["tile", ...extra, entry.form === "hero" ? "form-hero" : "", ready ? "evo-ready" : ""].filter(Boolean).join(" ");
  }

  function statusHTML(state) {
    if (state.phase === "opening") {
      const played = state.openingPlays.length;
      const dots = Array.from({ length: CYCLE_SIZE }, (_, index) => `<i class="dot${index < played ? " on" : ""}"></i>`).join("");
      return `<div class="status panel">
          <div class="status-copy">
            <strong>Opening hand</strong>
            <span>Tap the cards they play. After 4 plays, their hand is revealed.</span>
          </div>
          <span class="dots" role="img" aria-label="${played} of ${CYCLE_SIZE} opening plays">${dots}</span>
        </div>`;
    }
    const stats = deckStats(deck);
    const nextEntry = deck.find((entry) => entry.key === state.queue[0]);
    return `<div class="status panel">
        <div class="status-copy">
          <strong>Cycle running</strong>
          <span>Next up: <b class="next-name">${esc(nextEntry.name)}</b> · ${state.plays} cards played</span>
        </div>
        <div class="status-side mini-stats">
          <span class="mini-stat">Avg <b>${stats.average.toFixed(1)}</b></span>
        </div>
      </div>`;
  }

  function handPanelHTML(state, revealed) {
    const note = state.phase === "main" ? "press 1–4 to play" : "revealed after 4 plays";
    const head = `<div class="panel-head"><h2 class="panel-title">Hand</h2><span class="panel-note">${note}</span></div>`;
    if (state.phase === "opening") {
      const slots = Array.from({ length: CYCLE_SIZE }, (_, index) => `<div class="tile hand-tile is-unknown" aria-label="Unknown card, hand slot ${index + 1}">
          <span class="card-art"><span class="card-back" aria-hidden="true">?</span></span>
          <span class="card-name muted-name">Unknown</span>
        </div>`).join("");
      return `${head}<div class="tiles hand-tiles">${slots}</div>`;
    }
    const slots = state.hand.map((key, index) => {
      const entry = deck.find((item) => item.key === key);
      const ready = entry.form === "evo" && isEvolutionReady(state, entry);
      const label = `Play ${entry.name}, ${entry.cost} elixir, hand slot ${index + 1}${ready ? ", evolution ready" : ""}`;
      return `<button type="button" class="${tileClass(entry, ready, "hand-tile", revealed ? "reveal-in" : "")}" data-action="play-hand" data-index="${index}" aria-label="${esc(label)}">
          ${faceHTML(entry, { hero: entry.form === "hero", evolved: ready, extra: `${evoBadge(entry, state)}<span class="keycap" aria-hidden="true">${index + 1}</span>` })}
        </button>`;
    }).join("");
    return `${head}<div class="tiles hand-tiles">${slots}</div>`;
  }

  function queuePanelHTML(state, enteringKey) {
    const head = `<div class="panel-head"><h2 class="panel-title">Cycle queue</h2><span class="panel-note">next card first</span></div>`;
    const opening = state.phase === "opening";
    const slots = queueView(state).map((key, index) => {
      if (!key) {
        const tag = index === 0 ? `<span class="q-tag">Next</span>` : "";
        return `<div class="tile queue-tile is-unknown" aria-label="Unknown card, queue slot ${index + 1}">
            <span class="card-art">${tag}<span class="card-back" aria-hidden="true">?</span></span>
            <span class="card-name muted-name">Unknown</span>
          </div>`;
      }
      const entry = deck.find((item) => item.key === key);
      const ready = entry.form === "evo" && isEvolutionReady(state, entry);
      const isNext = !opening && index === 0;
      let tag = "";
      if (isNext) tag = `<span class="q-tag">Next</span>`;
      else if (!opening) tag = `<span class="q-tag subtle">${index === 1 ? "2nd" : index === 2 ? "3rd" : "4th"}</span>`;
      const label = `${entry.name}, ${entry.cost} elixir${isNext ? ", next card" : ""}, queue slot ${index + 1}`;
      return `<div class="${tileClass(entry, ready, "queue-tile", isNext ? "is-next" : "", key === enteringKey ? "rotate-in" : "")}" aria-label="${esc(label)}">
          ${faceHTML(entry, { hero: entry.form === "hero", evolved: ready, extra: `${evoBadge(entry, state)}${tag}` })}
        </div>`;
    }).join("");
    return `${head}<div class="tiles queue-tiles">${slots}</div>`;
  }

  function poolPanelHTML(state) {
    const order = new Map(state.openingPlays.map((key, index) => [key, index + 1]));
    const tiles = deck.map((entry) => {
      const playedOrder = order.get(entry.key);
      const ready = entry.form === "evo" && isEvolutionReady(state, entry);
      const badge = playedOrder ? `<span class="order-badge" aria-hidden="true">${playedOrder}</span>` : "";
      const label = playedOrder
        ? `${entry.name}, already played in the opening hand`
        : `Play ${entry.name}, ${entry.cost} elixir`;
      return `<button type="button" class="${tileClass(entry, ready, "pool-tile", playedOrder ? "is-played" : "")}" data-action="play-pool" data-key="${entry.key}"${playedOrder ? " disabled" : ""} aria-label="${esc(label)}">
          ${faceHTML(entry, { hero: entry.form === "hero", evolved: ready, extra: `${evoBadge(entry, state)}${badge}` })}
        </button>`;
    }).join("");
    return `<section class="panel pool-panel" aria-label="Opening cards">
        <div class="panel-head"><h2 class="panel-title">Opening cards</h2><span class="panel-note">tap what they play</span></div>
        <div class="tiles pool-tiles">${tiles}</div>
      </section>`;
  }

  function emptyTrackerHTML() {
    return `<section class="panel empty-state">
        <h2 class="empty-title">Enter the opponent's deck</h2>
        <p class="empty-text">Pick the 8 cards in their deck. Mark the Evolutions, then tap each card as they play it.</p>
        <button type="button" class="btn primary" data-action="edit-deck">New opponent</button>
      </section>`;
  }

  function renderTracker() {
    if (!deck.length) {
      lastTrackerState = null;
      viewEl.innerHTML = emptyTrackerHTML();
      return;
    }
    const state = session.state;
    const prev = lastTrackerState;
    const revealed = Boolean(prev && prev.phase === "opening" && state.phase === "main");
    let enteringKey = "";
    if (prev && prev.phase === "opening" && state.plays === prev.plays + 1) {
      enteringKey = state.openingPlays[state.openingPlays.length - 1];
    }
    lastTrackerState = state;
    viewEl.innerHTML = `<section class="tracker">
        ${statusHTML(state)}
        <div class="board">
          <section class="panel hand-panel" aria-label="Hand">${handPanelHTML(state, revealed)}</section>
          <section class="panel queue-panel" aria-label="Cycle queue">${queuePanelHTML(state, enteringKey)}</section>
        </div>
        ${state.phase === "opening" ? poolPanelHTML(state) : ""}
      </section>`;
  }

  function evoCycleTag(entry) {
    const pips = Array.from({ length: entry.evoCycles }, () => `<i class="pip on"></i>`).join("");
    const label = `Evolution needs ${entry.evoCycles} cycle${entry.evoCycles > 1 ? "s" : ""}`;
    return `<span class="tag-btn cycle fixed" title="${esc(label)}"><span class="cycle-pips" aria-hidden="true">${pips}</span><span class="cycle-text">${entry.evoCycles} cycle${entry.evoCycles > 1 ? "s" : ""}</span></span>`;
  }

  function deckSlotHTML(entry) {
    const base = CATALOG.get(entry.key);
    const evo = entry.form === "evo";
    const hero = entry.form === "hero";
    const tags = [];
    if (evo) tags.push(evoCycleTag(entry));
    else if (base.evoCycles > 0) tags.push(`<button type="button" class="tag-btn evo" data-action="toggle-evo" data-key="${entry.key}" aria-pressed="false">Evo</button>`);
    if (hero) tags.push(`<button type="button" class="tag-btn hero on" data-action="toggle-hero" data-key="${entry.key}" aria-pressed="true">Hero</button>`);
    else if (base.hasHero) tags.push(`<button type="button" class="tag-btn hero" data-action="toggle-hero" data-key="${entry.key}" aria-pressed="false">Hero</button>`);
    const formText = evo ? `Evolution, ${entry.evoCycles} cycles` : hero ? "Hero form" : "Base form";
    const evoHint = base.evoCycles > 0 ? (evo ? " Click to turn off Evolution." : " Click to mark as Evolution.") : "";
    const heroHint = base.hasHero && !evo ? (hero ? " Right-click to turn off Hero." : " Right-click for Hero form.") : "";
    const label = `${entry.name}, ${entry.cost} elixir, ${formText}.${evoHint}${heroHint}`;
    return `<div class="slot">
        <div class="slot-card">
          <button type="button" class="${tileClass(entry, evo, "slot-tile")}" data-action="slot-form" data-key="${entry.key}" aria-label="${esc(label)}">
            ${faceHTML(entry, { evolved: evo, hero })}
          </button>
          <button type="button" class="remove-x" data-action="remove-card" data-key="${entry.key}" aria-label="Remove ${esc(entry.name)} from deck">×</button>
        </div>
        <div class="tag-row" role="group" aria-label="${esc(entry.name)} form">${tags.join("")}</div>
      </div>`;
  }

  function emptySlotHTML() {
    return `<div class="slot"><div class="slot-card empty" aria-hidden="true">+</div><div class="tag-row"></div></div>`;
  }

  function specialFormCounts(entries) {
    const evolutions = entries.filter((entry) => entry.form === "evo").length;
    const heroChampions = entries.filter((entry) => entry.form === "hero" || (entry.rarity === "Champion" && entry.form !== "evo")).length;
    return { evolutions, heroChampions };
  }

  function deckWarning() {
    const { evolutions, heroChampions } = specialFormCounts(draft);
    if (evolutions > 2) return "You marked more than 2 Evolutions. A deck has room for 2.";
    if (heroChampions > 2) return "You marked more than 2 Hero or Champion forms. A deck has room for 2.";
    return "";
  }

  function deckStatsHTML() {
    const stats = deckStats(draft);
    const { evolutions, heroChampions } = specialFormCounts(draft);
    return `<span class="mini-stat">Avg <b>${draft.length ? stats.average.toFixed(1) : "–"}</b></span>
        <span class="mini-stat${evolutions > 2 ? " over" : ""}">Evolutions <b>${evolutions}/2</b></span>
        <span class="mini-stat${heroChampions > 2 ? " over" : ""}">Hero + Champion <b>${heroChampions}/2</b></span>`;
  }

  function renderDeckPanel() {
    const countEl = document.getElementById("deck-count");
    if (!countEl) return;
    countEl.textContent = `${draft.length}/${CYCLE_SIZE * 2}`;
    countEl.classList.toggle("full", draft.length === CYCLE_SIZE * 2);
    document.getElementById("deck-slots").innerHTML = Array.from({ length: CYCLE_SIZE * 2 }, (_, index) => (draft[index] ? deckSlotHTML(draft[index]) : emptySlotHTML())).join("");
    document.getElementById("deck-stats").innerHTML = deckStatsHTML();
    const warning = deckWarning();
    const warningEl = document.getElementById("deck-warning");
    warningEl.hidden = !warning;
    warningEl.textContent = warning;
    const saveBtn = document.getElementById("save-deck");
    saveBtn.disabled = draft.length !== CYCLE_SIZE * 2;
    saveBtn.title = saveBtn.disabled ? "Pick 8 cards first" : "Start a new match with this deck";
    document.getElementById("clear-deck").disabled = draft.length === 0;
  }

  function renderFilters() {
    const el = document.getElementById("picker-filters");
    if (!el) return;
    el.innerHTML = FILTERS.map((filter) => `<button type="button" class="chip${pickerFilter === filter.value ? " on" : ""}" data-action="set-filter" data-filter="${filter.value}" aria-pressed="${pickerFilter === filter.value}">${filter.label}</button>`).join("");
  }

  function matchScore(name, query) {
    const lower = name.toLowerCase();
    if (lower.startsWith(query)) return 0;
    if (lower.split(/\s+/).some((word) => word.startsWith(query))) return 1;
    return lower.includes(query) ? 2 : -1;
  }

  function filteredCards() {
    const query = pickerQuery.trim().toLowerCase();
    const matches = [];
    for (const card of CATALOG_SORTED) {
      if (pickerFilter !== "All") {
        if (pickerFilter === "Evo" && !card.evoCycles) continue;
        if (pickerFilter === "Hero" && !card.hasHero) continue;
        if (pickerFilter !== "Evo" && pickerFilter !== "Hero" && card.rarity !== pickerFilter) continue;
      }
      if (!query) {
        matches.push(card);
        continue;
      }
      const score = matchScore(card.name, query);
      if (score >= 0) matches.push({ card, score });
    }
    if (!query) return matches;
    return matches.sort((a, b) => a.score - b.score).map((item) => item.card);
  }

  function renderPicker() {
    const grid = document.getElementById("picker-grid");
    if (!grid) return;
    const cards = filteredCards();
    const inDeck = new Set(draft.map((entry) => entry.key));
    const topKey = pickerQuery.trim() ? (cards.find((card) => !inDeck.has(card.key)) || {}).key : "";
    grid.innerHTML = cards.map((card) => {
      const selected = inDeck.has(card.key);
      const top = card.key === topKey;
      const marks = `${card.evoCycles ? `<span class="mark evo" title="Has an Evolution (${card.evoCycles} cycle${card.evoCycles > 1 ? "s" : ""})">E</span>` : ""}${card.hasHero ? `<span class="mark hero" title="Has a Hero form">H</span>` : ""}`;
      const extra = `${marks ? `<span class="pick-marks">${marks}</span>` : ""}${selected ? `<span class="pick-check" aria-hidden="true">✓</span>` : ""}`;
      const label = `${card.name}, ${card.cost} elixir, ${card.rarity}${card.evoCycles ? ", has an Evolution" : ""}${card.hasHero ? ", has a Hero form" : ""}${top ? ", top match, press Enter to add" : ""}`;
      return `<button type="button" class="${tileClass(card, false, "picker-tile", selected ? "in-deck" : "", top ? "top-pick" : "")}" data-action="toggle-card" data-key="${card.key}" aria-pressed="${selected}" aria-label="${esc(label)}">
          ${faceHTML(card, { extra })}
        </button>`;
    }).join("");
    document.getElementById("picker-empty").hidden = cards.length > 0;
  }

  function renderBuilder() {
    viewEl.innerHTML = `<section class="builder">
        <div class="panel deck-panel">
          <div class="panel-head">
            <h2 class="panel-title">Opponent deck</h2>
            <span class="count-badge" id="deck-count"></span>
          </div>
          <div class="deck-slots" id="deck-slots"></div>
          <div class="deck-stats" id="deck-stats"></div>
          <p class="deck-warning" id="deck-warning" hidden></p>
          <div class="deck-actions">
            <button type="button" class="btn primary" data-action="save-deck" id="save-deck">Track this deck</button>
            <button type="button" class="btn ghost danger" data-action="clear-deck" id="clear-deck">Clear</button>
          </div>
        </div>
        <div class="panel picker-panel">
          <div class="picker-head">
            <input id="card-search" class="search" type="search" placeholder="Search ${CARDS.length} cards…" autocomplete="off" spellcheck="false" aria-label="Search cards">
            <span class="search-hint"><kbd>Enter</kbd> adds top match</span>
          </div>
          <div class="chips" id="picker-filters" role="group" aria-label="Filter cards"></div>
          <div class="picker-grid" id="picker-grid"></div>
          <p class="picker-empty" id="picker-empty" hidden>No cards match your search.</p>
        </div>
      </section>`;
    renderDeckPanel();
    renderFilters();
    renderPicker();
  }

  function renderTopbar() {
    if (view === "builder") {
      topbarActionsEl.innerHTML = `<button type="button" class="btn ghost" data-action="back-to-tracker">Back to tracker</button>`;
      return;
    }
    if (!deck.length) {
      topbarActionsEl.innerHTML = `<button type="button" class="btn ghost gold" data-action="edit-deck">New opponent</button>`;
      return;
    }
    const canUndo = session.history.length > 0;
    topbarActionsEl.innerHTML = `<button type="button" class="btn ghost" data-action="undo"${canUndo ? "" : " disabled"}>Undo <kbd>Z</kbd></button>
        <button type="button" class="btn ghost" data-action="new-match">New match</button>
        <button type="button" class="btn ghost gold" data-action="edit-deck">New opponent</button>`;
  }

  function render() {
    renderTopbar();
    if (view === "builder") renderBuilder();
    else renderTracker();
  }

  function playHand(index) {
    if (session.state.phase !== "main") return;
    if (!Number.isInteger(index) || index < 0 || index >= session.state.hand.length) return;
    session = playCard(session, { slot: "hand", index });
    writeStorage();
    render();
  }

  function playPool(key) {
    if (session.state.phase !== "opening" || session.state.openingPlays.includes(key)) return;
    session = playCard(session, { slot: "pool", key });
    writeStorage();
    render();
  }

  function doUndo() {
    if (!session.history.length) return;
    session = undo(session);
    writeStorage();
    render();
  }

  function doNewMatch() {
    if (session.state.plays > 0 && !window.confirm("Start a new match? This clears the current tracking.")) return;
    session = resetMatch(session);
    writeStorage();
    render();
  }

  function enterBuilder() {
    draft = [];
    pickerQuery = "";
    pickerFilter = "All";
    lastTrackerState = null;
    view = "builder";
    render();
    focusSearch();
  }

  function quickAdd() {
    if (!pickerQuery.trim()) return;
    const cards = filteredCards();
    if (!cards.length) {
      showToast("No cards match that search.");
      return;
    }
    const inDeck = new Set(draft.map((entry) => entry.key));
    const pick = cards.find((card) => !inDeck.has(card.key));
    if (!pick) {
      showToast("That card is already in your deck.");
      return;
    }
    if (draft.length >= CYCLE_SIZE * 2) {
      showToast("Your deck has 8 cards. Remove one first.");
      return;
    }
    draft.push(makeDeckEntry(pick, "base"));
    pickerQuery = "";
    const input = document.getElementById("card-search");
    if (input instanceof HTMLInputElement) {
      input.value = "";
      input.focus({ preventScroll: true });
    }
    renderDeckPanel();
    renderPicker();
    resetPickerScroll();
  }

  function toggleCard(key) {
    const base = CATALOG.get(key);
    if (!base) return;
    const index = draft.findIndex((entry) => entry.key === key);
    if (index >= 0) {
      draft.splice(index, 1);
    } else {
      if (draft.length >= CYCLE_SIZE * 2) {
        showToast("Your deck has 8 cards. Remove one first.");
        return;
      }
      draft.push(makeDeckEntry(base, "base"));
    }
    renderDeckPanel();
    renderPicker();
    const button = document.querySelector(`.picker-tile[data-key="${key}"]`);
    if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  }

  function removeCard(key) {
    const index = draft.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    draft.splice(index, 1);
    renderDeckPanel();
    renderPicker();
    focusSearch();
  }

  function toggleSlotEvo(key) {
    const index = draft.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    const base = CATALOG.get(key);
    if (base.evoCycles <= 0) return;
    const next = makeDeckEntry(base, draft[index].form === "evo" ? "base" : "evo");
    draft[index] = { ...draft[index], form: next.form, evoCycles: next.evoCycles };
    renderDeckPanel();
    focusSlot(key);
  }

  function toggleSlotHero(key) {
    const index = draft.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    const base = CATALOG.get(key);
    if (!base.hasHero) return;
    const next = makeDeckEntry(base, draft[index].form === "hero" ? "base" : "hero");
    draft[index] = { ...draft[index], form: next.form, evoCycles: next.evoCycles };
    renderDeckPanel();
    focusSlot(key);
  }

  function saveDeck() {
    if (draft.length !== CYCLE_SIZE * 2) {
      showToast("Pick 8 cards first.");
      return;
    }
    deck = draft.map((entry) => ({ ...entry }));
    session = createSession(deck);
    view = "tracker";
    writeStorage();
    render();
  }

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-action]") : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === "play-hand") playHand(Number(target.dataset.index));
    else if (action === "play-pool") playPool(target.dataset.key);
    else if (action === "undo") doUndo();
    else if (action === "new-match") doNewMatch();
    else if (action === "edit-deck") enterBuilder();
    else if (action === "back-to-tracker") {
      view = "tracker";
      render();
    } else if (action === "save-deck") saveDeck();
    else if (action === "clear-deck") {
      draft = [];
      renderDeckPanel();
      renderPicker();
      focusSearch();
    } else if (action === "toggle-card") toggleCard(target.dataset.key);
    else if (action === "remove-card") removeCard(target.dataset.key);
    else if (action === "slot-form" || action === "toggle-evo") toggleSlotEvo(target.dataset.key);
    else if (action === "toggle-hero") toggleSlotHero(target.dataset.key);
    else if (action === "set-filter") {
      pickerFilter = target.dataset.filter;
      renderFilters();
      renderPicker();
      resetPickerScroll();
      focusSearch();
    }
  });

  document.addEventListener("contextmenu", (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action="slot-form"]') : null;
    if (!target || view !== "builder") return;
    const entry = draft.find((item) => item.key === target.dataset.key);
    const base = entry ? CATALOG.get(entry.key) : null;
    if (!entry || !base || entry.form === "evo" || !base.hasHero) return;
    event.preventDefault();
    toggleSlotHero(entry.key);
  });

  document.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.id === "card-search") {
      pickerQuery = event.target.value;
      renderPicker();
      resetPickerScroll();
    }
  });

  document.addEventListener("error", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("card-img")) return;
    if (img.dataset.fallback && img.dataset.fallbackUsed !== "1") {
      img.dataset.fallbackUsed = "1";
      img.src = img.dataset.fallback;
      return;
    }
    img.style.display = "none";
  }, true);

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (view === "builder" && target instanceof HTMLInputElement && target.id === "card-search" && !event.isComposing) {
      if (event.key === "Enter") {
        event.preventDefault();
        quickAdd();
        return;
      }
      if (event.key === "Escape" && pickerQuery) {
        event.preventDefault();
        pickerQuery = "";
        target.value = "";
        renderPicker();
        resetPickerScroll();
        return;
      }
    }
    if (view !== "tracker") return;
    const key = event.key;
    const lower = key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && lower === "z") {
      event.preventDefault();
      doUndo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (key >= "1" && key <= "4") {
      if (session.state.phase === "main") {
        event.preventDefault();
        playHand(Number(key) - 1);
      }
      return;
    }
    if (lower === "z") {
      event.preventDefault();
      doUndo();
    }
  });

  function boot() {
    const stored = readStorage();
    const savedDeck = stored ? hydrateDeck(stored.deck) : null;
    deck = savedDeck || [];
    session = createSession(deck);
    if (!savedDeck) {
      draft = [];
      view = "builder";
      render();
      focusSearch();
      return;
    }
    const savedHistory = stored && Array.isArray(stored.history) ? stored.history.filter((item) => isValidState(item, deck)) : [];
    if (stored && isValidState(stored.state, deck)) session = { deck, state: stored.state, history: savedHistory };
    render();
  }

  boot();
})();
