# Handoff: Clash Royale Cycle Tracker

Last updated: December 29, 2026

## What this is

A static web app that tracks an opponent's 8-card Clash Royale cycle while you play: their hand, the next card in the queue, Evolution charge, and Hero forms. There is no build step and no framework. Open `index.html` and it runs.

- Live site: https://clash-royale-cycle-tracker.vercel.app
- Repo: https://github.com/bebepig1437/clash-royale-cycle-tracker
- Vercel project `clash-royale-cycle-tracker` deploys `main` on every push.

## Recent commits

- `1313ca7` docs(tracker): add offline download steps to the readme
- `8eaa4a3` docs(tracker): list the latest commits in handoff
- `cfdd8aa` docs(tracker): document local icons and fonts
- `5f731fc` fix(tracker): sharpen the Barbarian King icon
- `e4368f1` feat(tracker): load card icons and fonts from local files
- `08a2fce` docs(tracker): list the latest commits in handoff
- `37ceaea` docs(tracker): document the help panel and right-click Evo toggle
- `6b93a2e` feat(tracker): add help panel and right-click Evo toggle

## How to use it

The tracker starts empty and learns the opponent's deck as cards are played.

1. Tap a card in the Card list, or type in the search box and press Enter, to play it. Unknown cards are added to the tracked deck.
2. The first 4 plays are the opening hand (4 different cards). After that the Hand shows 4 slots, and known cards move from the queue front into the hand as cards are played.
3. Hand cards can be played with keys `1`-`4` or by clicking them. Known cards in the Card list can also be tapped to play them again.
4. Learned cards in the Card list show `Evo` and `Hero` buttons. They set the card form. Marking Evo mid-match charges it from the plays so far. Right after a play, pressing `E` within 4 seconds toggles Evo on that card, and `H` toggles Hero. Right-click (or press and hold on touch screens) a known card tile in the hand, queue, or Card list to toggle its Evo form at any time. This does not apply to the `Evo` and `Hero` buttons.
5. Selecting a card clears and blurs the search box. Press `Enter` to go back to the search box. `Z` or Ctrl/Cmd+Z undoes the last play or form change. `Esc` clears the search. `?` opens the help panel with the shortcuts and the hand, queue, and form rules; `Esc` or `?` closes it.
6. Top bar: `Undo` and `New opponent` (clears the deck and the match).
7. Progress is saved in `localStorage` under `cr-cycle-tracker-v1`.

## Files

- `index.html`: page shell, header, footer, script tags.
- `cards.js`: card data (`CARD_ROWS`, `CARDS`, `RARITIES`). 124 cards, 46 Evolutions, 18 Heroes, 9 Champions (December 2026).
- `tracker.js`: pure game logic (`CycleTracker`). Also exports for Node tests.
- `app.js`: DOM rendering and events.
- `styles.css`: all styles.
- `tracker.test.js`: Node tests for the engine and card data.
- `icons/`: card images for offline use: base (`key.png`), Evo (`key-ev1.png`), and Hero (`key-hero.png`) forms. `barbarian-king.png` is a local image because the CDN has none usable; `archer-queen-ev1.png` has no CDN image and falls back to the base image.
- `fonts/`: local `Lilita One` and `Nunito` font files.

## Engine model (`tracker.js`)

- `state`: `{ phase: "opening" | "main", hand: [4], queue: [4], evoCounts, playCounts, plays }`. `null` in `hand` or `queue` means an unknown slot.
- `session`: `{ deck, state, history }`. `deck` holds 0-8 learned cards (`{ key, name, cost, rarity, type, form, evoCycles }`).
- `history` holds `{ deck, state }` snapshots so undo restores learned cards and forms.
- `playCard(session, { entry })` plays a card by picker entry (learns it if new; a 9th card is rejected). `playCard(session, { handIndex })` plays a known hand slot.
- `playOpeningCard` fills the queue from the end; the 4th play switches to `main`. `playDeckCard` and `playHandCard` move the queue front into the hand slot and push the played card to the queue end.
- Evolution: `evoCounts[key]` rises with each play and resets after the evolved play. `setCardForm` sets it to `playCounts[key] % (evoCycles + 1)` when the card becomes Evo.
- `isValidState(state, deck)` checks saved data on load. Saved data from older versions (no `playCounts`) resets to a fresh opening with the same deck.

## Commands

```sh
# run locally
python3 -m http.server 5173 --bind 127.0.0.1
# open http://127.0.0.1:5173/index.html
# offline: open index.html directly from this folder

# checks
node --check app.js && node --check tracker.js && node --test tracker.test.js
```

## Notes and limits

- Everything runs offline: card images and fonts are local files, with no CDN or web font requests. If an image fails, the app falls back to the base card image and then to initials.
- The footer note says: "Champions and Heroes cycle like any card. Evolutions reset after the evolved play. Card data: December 2026."
- Evo/Hero buttons are 32px tall with a 44px tap area made by `.tag-btn::after`.
- A saved match from before the learn-as-you-go version restarts at the opening step of the same deck.
