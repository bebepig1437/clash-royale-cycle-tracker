(function () {
  "use strict";

  const STORAGE_KEY = "cr-cycle-tracker-v1";
  const FORM_WINDOW_MS = 4000;
  const ICON_BASE = "https://cdn.royaleapi.com/static/img/cards-150/";
  const LOCAL_ICONS = { "barbarian-king": "icons/barbarian-king.png" };
  const FILTERS = [
    { value: "All", label: "All" },
    ...RARITIES.map((rarity) => ({ value: rarity, label: rarity })),
    { value: "Evo", label: "Evo ◆" },
    { value: "Hero", label: "Hero ★" },
  ];

  const { CYCLE_SIZE, MAX_DECK, createSession, playCard, setCardForm, undo, isValidState, isEvolutionReady, averageCost } = CycleTracker;

  const CATALOG = new Map(CARDS.map((card) => [card.key, card]));
  const CATALOG_SORTED = [...CARDS].sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));

  const viewEl = document.getElementById("view");
  const topbarActionsEl = document.getElementById("topbar-actions");
  const toastEl = document.getElementById("toast");
  const helpEl = document.getElementById("help");

  let session;
  let pickerQuery = "";
  let pickerFilter = "All";
  let toastTimer = 0;
  let lastTrackerState = null;
  let undoShown = null;
  let formWindowKey = "";
  let formWindowTimer = 0;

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
    if (!Array.isArray(rawDeck) || rawDeck.length > MAX_DECK) return null;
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
        deck: session.deck.map((entry) => ({ key: entry.key, form: entry.form, evoCycles: entry.evoCycles })),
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

  function clearSearch() {
    pickerQuery = "";
    const input = document.getElementById("card-search");
    if (input instanceof HTMLInputElement) {
      input.value = "";
      input.blur();
    }
  }

  function resetPickerScroll() {
    const grid = document.getElementById("picker-grid");
    if (grid) grid.scrollTop = 0;
  }

  function openHelp() {
    if (!helpEl || !helpEl.hidden) return;
    helpEl.hidden = false;
    const closeBtn = helpEl.querySelector('[data-action="close-help"]');
    if (closeBtn instanceof HTMLElement) closeBtn.focus({ preventScroll: true });
  }

  function closeHelp() {
    if (!helpEl || helpEl.hidden) return;
    helpEl.hidden = true;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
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
    const { evolved = false, hero = false, extra = "" } = options;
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
    const src = LOCAL_ICONS[imgKey] || `${ICON_BASE}${imgKey}.png`;
    return `<span class="card-art"><span class="card-fallback" aria-hidden="true">${esc(initialsOf(entry.name))}</span><img class="card-img" src="${src}"${fallbackAttr} alt="" loading="lazy" draggable="false"><span class="cost" aria-hidden="true">${entry.cost}</span>${extra}</span><span class="card-name" title="${esc(entry.name)}">${esc(entry.name)}</span>`;
  }

  function evoBadge(entry, state) {
    if (entry.form !== "evo") return "";
    const cycles = entry.evoCycles;
    const count = state.evoCounts[entry.key] || 0;
    if (count >= cycles) {
      return `<span class="evo-chip ready" title="Evolution ready: the next play is evolved"><b>EVO!</b></span>`;
    }
    const pips = Array.from({ length: cycles }, (_, index) => `<i class="pip${index < count ? " on" : ""}"></i>`).join("");
    return `<span class="evo-chip" title="Evolution charge: ${count} of ${cycles} cycles">${pips}<span class="evo-count">${count}/${cycles}</span></span>`;
  }

  function tileClass(entry, ready, ...extra) {
    return ["tile", ...extra, entry.form === "hero" ? "form-hero" : "", ready ? "evo-ready" : ""].filter(Boolean).join(" ");
  }

  function statusHTML(state) {
    if (state.phase === "opening") {
      const played = state.queue.filter(Boolean).length;
      const dots = Array.from({ length: CYCLE_SIZE }, (_, index) => `<i class="dot${index < played ? " on" : ""}"></i>`).join("");
      return `<div class="status panel">
          <div class="status-copy">
            <strong>Opening hand</strong>
            <span>Tap the cards they play. Their deck fills in as you go.</span>
          </div>
          <div class="status-side mini-stats">
            <span class="mini-stat">Known <b>${session.deck.length}/${MAX_DECK}</b></span>
            <span class="dots" role="img" aria-label="${played} of ${CYCLE_SIZE} opening plays">${dots}</span>
          </div>
        </div>`;
    }
    const nextEntry = session.deck.find((entry) => entry.key === state.queue[0]);
    return `<div class="status panel">
        <div class="status-copy">
          <strong>Cycle running</strong>
          <span>Next up: <b class="next-name">${esc(nextEntry.name)}</b> · ${state.plays} cards played</span>
        </div>
        <div class="status-side mini-stats">
          <span class="mini-stat">Known <b>${session.deck.length}/${MAX_DECK}</b></span>
          <span class="mini-stat">Avg <b>${averageCost(session.deck).toFixed(1)}</b></span>
        </div>
      </div>`;
  }

  function handPanelHTML(state, enteringSlot) {
    const head = `<div class="panel-head"><h2 class="panel-title">Hand</h2><span class="panel-note">? = not played yet</span></div>`;
    const slots = state.hand.map((key, index) => {
      if (!key) {
        return `<div class="tile hand-tile is-unknown" aria-label="Unknown card, hand slot ${index + 1}">
            <span class="card-art"><span class="card-back" aria-hidden="true">?</span></span>
            <span class="card-name muted-name">Unknown</span>
          </div>`;
      }
      const entry = session.deck.find((item) => item.key === key);
      const ready = entry.form === "evo" && isEvolutionReady(state, entry);
      const label = `Play ${entry.name}, ${entry.cost} elixir, hand slot ${index + 1}${ready ? ", evolution ready" : ""}`;
      return `<button type="button" class="${tileClass(entry, ready, "hand-tile", index === enteringSlot ? "rotate-in" : "")}" data-action="play-hand" data-index="${index}" data-key="${entry.key}" aria-label="${esc(label)}">
          ${faceHTML(entry, { hero: entry.form === "hero", evolved: ready, extra: `${evoBadge(entry, state)}<span class="keycap" aria-hidden="true">${index + 1}</span>` })}
        </button>`;
    }).join("");
    return `${head}<div class="tiles hand-tiles">${slots}</div>`;
  }

  function queuePanelHTML(state, enteringKey) {
    const head = `<div class="panel-head"><h2 class="panel-title">Cycle queue</h2><span class="panel-note">next card first</span></div>`;
    const opening = state.phase === "opening";
    const slots = state.queue.map((key, index) => {
      if (!key) {
        const tag = index === 0 ? `<span class="q-tag">Next</span>` : "";
        return `<div class="tile queue-tile is-unknown" aria-label="Unknown card, queue slot ${index + 1}">
            <span class="card-art">${tag}<span class="card-back" aria-hidden="true">?</span></span>
            <span class="card-name muted-name">Unknown</span>
          </div>`;
      }
      const entry = session.deck.find((item) => item.key === key);
      const ready = entry.form === "evo" && isEvolutionReady(state, entry);
      const isNext = !opening && index === 0;
      let tag = "";
      if (isNext) tag = `<span class="q-tag">Next</span>`;
      else if (!opening) tag = `<span class="q-tag subtle">${index === 1 ? "2nd" : index === 2 ? "3rd" : "4th"}</span>`;
      const label = `${entry.name}, ${entry.cost} elixir${isNext ? ", next card" : ""}, queue slot ${index + 1}`;
      return `<div class="${tileClass(entry, ready, "queue-tile", isNext ? "is-next" : "", key === enteringKey ? "rotate-in" : "")}" data-key="${key}" aria-label="${esc(label)}">
          ${faceHTML(entry, { hero: entry.form === "hero", evolved: ready, extra: `${evoBadge(entry, state)}${tag}` })}
        </div>`;
    }).join("");
    return `${head}<div class="tiles queue-tiles">${slots}</div>`;
  }

  function formTagsHTML(entry, base) {
    const tags = [];
    if (entry.evoCycles > 0) {
      const pips = Array.from({ length: entry.evoCycles }, () => `<i class="pip on"></i>`).join("");
      tags.push(`<button type="button" class="tag-btn cycle" data-action="toggle-evo" data-key="${entry.key}" aria-pressed="true" title="Turn off Evolution"><span class="cycle-pips" aria-hidden="true">${pips}</span><span class="cycle-text">${entry.evoCycles} cycle${entry.evoCycles > 1 ? "s" : ""}</span></button>`);
    } else if (base.evoCycles > 0) {
      tags.push(`<button type="button" class="tag-btn evo" data-action="toggle-evo" data-key="${entry.key}" aria-pressed="false" title="Mark as Evolution">Evo</button>`);
    }
    if (base.hasHero) {
      const on = entry.form === "hero";
      tags.push(`<button type="button" class="tag-btn hero${on ? " on" : ""}" data-action="toggle-hero" data-key="${entry.key}" aria-pressed="${on}" title="${on ? "Turn off Hero" : "Mark as Hero"}">Hero</button>`);
    }
    if (!tags.length) return "";
    return `<div class="tag-row" role="group" aria-label="${esc(entry.name)} form">${tags.join("")}</div>`;
  }

  function pickerPanelHTML() {
    return `<section class="panel picker-panel" aria-label="Card list">
        <div class="panel-head"><h2 class="panel-title">Card list</h2><span class="panel-note">tap what they play</span></div>
        <div class="picker-head">
          <input id="card-search" class="search" type="search" placeholder="Search ${CARDS.length} cards…" autocomplete="off" spellcheck="false" aria-label="Search cards">
          <span class="search-hint"><kbd>Enter</kbd> plays top match</span>
        </div>
        <div class="chips" id="picker-filters" role="group" aria-label="Filter cards"></div>
        <div class="picker-grid" id="picker-grid"></div>
        <p class="picker-empty" id="picker-empty" hidden>No cards match your search.</p>
      </section>`;
  }

  function renderTracker() {
    const state = session.state;
    const prev = lastTrackerState;
    let enteringKey = "";
    let enteringSlot = -1;
    if (prev && state.plays === prev.plays + 1) {
      enteringKey = state.queue[CYCLE_SIZE - 1];
      if (prev.phase === "main") enteringSlot = state.hand.findIndex((item, index) => item !== prev.hand[index]);
    }
    lastTrackerState = state;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const searchFocused = active !== null && active.id === "card-search";
    const activeAction = active && active.dataset.action ? active.dataset.action : "";
    const activeKey = active && active.dataset.key ? active.dataset.key : "";
    const oldGrid = document.getElementById("picker-grid");
    const gridScroll = oldGrid ? oldGrid.scrollTop : 0;
    viewEl.innerHTML = `<section class="tracker">
        <div class="tracker-main">
          ${statusHTML(state)}
          <section class="panel hand-panel" aria-label="Hand">${handPanelHTML(state, enteringSlot)}</section>
          <section class="panel queue-panel" aria-label="Cycle queue">${queuePanelHTML(state, enteringKey)}</section>
        </div>
        ${pickerPanelHTML()}
      </section>`;
    renderFilters();
    renderPicker();
    const input = document.getElementById("card-search");
    if (input instanceof HTMLInputElement) {
      input.value = pickerQuery;
      if (searchFocused) input.focus({ preventScroll: true });
    }
    const grid = document.getElementById("picker-grid");
    if (grid) grid.scrollTop = gridScroll;
    if (activeAction === "toggle-evo" || activeAction === "toggle-hero") {
      const tag = viewEl.querySelector(`[data-action="${activeAction}"][data-key="${activeKey}"]`);
      if (tag instanceof HTMLElement) tag.focus({ preventScroll: true });
    }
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

  function canPlayCard(card) {
    const known = session.deck.some((entry) => entry.key === card.key);
    return !session.state.queue.includes(card.key) && (known || session.deck.length < MAX_DECK);
  }

  function renderPicker() {
    const grid = document.getElementById("picker-grid");
    if (!grid) return;
    const cards = filteredCards();
    const known = new Map(session.deck.map((entry) => [entry.key, entry]));
    const topPick = pickerQuery.trim() ? cards.find(canPlayCard) : null;
    const topKey = topPick ? topPick.key : "";
    grid.innerHTML = cards.map((card) => {
      const entry = known.get(card.key);
      const inQueue = session.state.queue.includes(card.key);
      const locked = !canPlayCard(card);
      const top = card.key === topKey;
      const marks = `${card.evoCycles ? `<span class="mark evo" title="Has an Evolution (${card.evoCycles} cycle${card.evoCycles > 1 ? "s" : ""})">E</span>` : ""}${card.hasHero ? `<span class="mark hero" title="Has a Hero form">H</span>` : ""}`;
      const extra = `${marks ? `<span class="pick-marks">${marks}</span>` : ""}${entry && !inQueue ? `<span class="pick-check" aria-hidden="true">✓</span>` : ""}`;
      const stateText = inQueue ? ", in the cycle queue" : entry ? ", in the tracked deck" : locked ? ", the tracked deck is full" : "";
      const label = `${card.name}, ${card.cost} elixir, ${card.rarity}${card.evoCycles ? ", has an Evolution" : ""}${card.hasHero ? ", has a Hero form" : ""}${stateText}${top ? ", top match, press Enter to play" : ""}`;
      const tile = `<button type="button" class="${tileClass(card, false, "picker-tile", entry ? "in-deck" : "", top ? "top-pick" : "")}" data-action="pick-card" data-key="${card.key}"${locked ? ` aria-disabled="true"` : ""} aria-label="${esc(label)}">
          ${faceHTML(card, { extra })}
        </button>`;
      return `<div class="slot">${tile}${entry ? formTagsHTML(entry, card) : ""}</div>`;
    }).join("");
    document.getElementById("picker-empty").hidden = cards.length > 0;
  }

  function renderTopbar() {
    const canUndo = session.history.length > 0;
    if (canUndo === undoShown) return;
    undoShown = canUndo;
    topbarActionsEl.innerHTML = `<button type="button" class="btn ghost" data-action="undo"${canUndo ? "" : " disabled"}>Undo <kbd>Z</kbd></button>
        <button type="button" class="btn ghost gold" data-action="new-opponent">New opponent</button>
        <button type="button" class="btn ghost" data-action="open-help" aria-label="Help" title="Help">?</button>`;
  }

  function render() {
    renderTopbar();
    renderTracker();
  }

  function playHand(index) {
    if (session.state.phase !== "main" || !session.state.hand[index]) return;
    const key = session.state.hand[index];
    session = playCard(session, { handIndex: index });
    armFormWindow(key);
    writeStorage();
    render();
  }

  function playKey(key) {
    const base = CATALOG.get(key);
    if (!base || session.state.queue.includes(key)) return;
    const known = session.deck.find((entry) => entry.key === key);
    if (!known && session.deck.length >= MAX_DECK) return;
    session = playCard(session, { entry: known || makeDeckEntry(base, "base") });
    armFormWindow(key);
    writeStorage();
    render();
  }

  function toggleForm(key, form) {
    const base = CATALOG.get(key);
    const entry = session.deck.find((item) => item.key === key);
    if (!base || !entry) return;
    session = setCardForm(session, makeDeckEntry(base, entry.form === form ? "base" : form));
    writeStorage();
    render();
  }

  function toggleEvoForm(key) {
    const base = CATALOG.get(key);
    if (!base) return;
    if (!base.evoCycles) {
      showToast(`${base.name} has no Evolution.`);
      return;
    }
    toggleForm(key, "evo");
  }

  function armFormWindow(key) {
    formWindowKey = key;
    window.clearTimeout(formWindowTimer);
    formWindowTimer = window.setTimeout(() => {
      formWindowKey = "";
    }, FORM_WINDOW_MS);
  }

  function disarmFormWindow() {
    window.clearTimeout(formWindowTimer);
    formWindowKey = "";
  }

  function applyRecentForm(form) {
    if (!formWindowKey) return;
    const base = CATALOG.get(formWindowKey);
    const entry = session.deck.find((item) => item.key === formWindowKey);
    if (!base || !entry) return;
    if (form === "evo" && !base.evoCycles) {
      showToast(`${base.name} has no Evolution.`);
      return;
    }
    if (form === "hero" && !base.hasHero) {
      showToast(`${base.name} has no Hero form.`);
      return;
    }
    toggleForm(formWindowKey, form);
  }

  function doUndo() {
    if (!session.history.length) return;
    disarmFormWindow();
    session = undo(session);
    writeStorage();
    render();
  }

  function doNewOpponent() {
    if ((session.state.plays > 0 || session.deck.length > 0) && !window.confirm("Track a new opponent? This clears the current match and tracked cards.")) return;
    disarmFormWindow();
    session = createSession([]);
    pickerQuery = "";
    lastTrackerState = null;
    writeStorage();
    render();
    resetPickerScroll();
    focusSearch();
  }

  function pickCard(key) {
    const base = CATALOG.get(key);
    if (!base) return;
    const known = session.deck.some((item) => item.key === key);
    if (session.state.queue.includes(key)) {
      showToast("That card is already in the cycle queue.");
      return;
    }
    if (!known && session.deck.length >= MAX_DECK) {
      showToast("The tracked deck already has 8 cards.");
      return;
    }
    clearSearch();
    playKey(key);
  }

  function quickAdd() {
    if (!pickerQuery.trim()) return;
    const cards = filteredCards();
    if (!cards.length) {
      showToast("No cards match that search.");
      return;
    }
    const pick = cards.find(canPlayCard);
    if (!pick) {
      pickCard(cards[0].key);
      return;
    }
    clearSearch();
    playKey(pick.key);
  }

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-action]") : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === "play-hand") playHand(Number(target.dataset.index));
    else if (action === "pick-card") pickCard(target.dataset.key);
    else if (action === "toggle-evo") toggleForm(target.dataset.key, "evo");
    else if (action === "toggle-hero") toggleForm(target.dataset.key, "hero");
    else if (action === "undo") doUndo();
    else if (action === "new-opponent") doNewOpponent();
    else if (action === "open-help") openHelp();
    else if (action === "close-help") closeHelp();
    else if (action === "set-filter") {
      pickerFilter = target.dataset.filter;
      renderFilters();
      renderPicker();
      resetPickerScroll();
      focusSearch();
    }
  });

  if (helpEl) {
    helpEl.addEventListener("click", (event) => {
      if (event.target === helpEl) closeHelp();
    });
  }

  document.addEventListener("contextmenu", (event) => {
    const tile = event.target instanceof Element ? event.target.closest(".tile[data-key]") : null;
    if (!tile) return;
    const key = tile.dataset.key;
    if (!session.deck.some((entry) => entry.key === key)) return;
    event.preventDefault();
    toggleEvoForm(key);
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
    if (helpEl && !helpEl.hidden) {
      if (event.key === "Escape" || event.key === "?") {
        event.preventDefault();
        closeHelp();
      }
      return;
    }
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === "card-search" && !event.isComposing) {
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
    const key = event.key;
    const lower = key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && lower === "z") {
      event.preventDefault();
      doUndo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (key === "?") {
      event.preventDefault();
      openHelp();
      return;
    }
    if (key >= "1" && key <= "4") {
      if (session.state.phase === "main") {
        event.preventDefault();
        playHand(Number(key) - 1);
      }
      return;
    }
    if (key === "Enter" && target === document.body) {
      event.preventDefault();
      focusSearch();
      return;
    }
    if (lower === "e" || lower === "h") {
      event.preventDefault();
      applyRecentForm(lower === "e" ? "evo" : "hero");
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
    session = createSession(savedDeck || []);
    if (savedDeck && stored && isValidState(stored.state, savedDeck)) {
      const history = Array.isArray(stored.history)
        ? stored.history
          .map((item) => ({ deck: hydrateDeck(item && item.deck), state: item && item.state }))
          .filter((item) => item.deck && isValidState(item.state, item.deck))
        : [];
      session = { deck: savedDeck, state: stored.state, history };
    }
    render();
    if (!session.deck.length && session.state.plays === 0) focusSearch();
  }

  boot();
})();
