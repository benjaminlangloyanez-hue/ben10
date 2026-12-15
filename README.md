# Felt Online — multiplayer poker MVP

Felt Online is a private, invite-code Texas Hold'em table for friends. Every player joins from their own phone or computer. There are no bots and no real-money features: chips are virtual game points only.

## What is implemented

- Create a private table and join it with a `FELT-XXXXX` room code or invite link.
- Up to six human players per table; no bots or simulated seats.
- Each player chooses their own avatar and display name.
- Server-authoritative 52-card shuffle, blinds, turn order, fold, check, call, bet, raise, all-in, board dealing, showdown, hand evaluation and side pots.
- The server sends each player's private hole cards only to that player's socket. Public table updates never include hidden hole cards.
- Dealer, small blind and big blind positions rotate each hand.
- Player stacks, street contributions, pot, history and winner results stay synchronized for everyone.
- Reconnect using a session token saved in the browser.
- Full-screen play mode with the action tray pinned on-screen on phones and desktop.
- Private hole cards are refreshed immediately when the server sends the player-only state, and are shown prominently before the first preflop decision.
- Raise amount can be entered numerically or adjusted with the synchronized slider.
- Action callouts announce player actions (for example, “Olav RAISED”) with flying chips; all-ins trigger a larger table flash, chip burst, confetti and sound.
- Responsive black/neon-green UI, chip movement, dealt-card animation, win effects and optional sound.
- Separate `Live Table` page for physical-card games: buy-ins, rebuys, final stacks and suggested settlement (no payments are initiated).

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm test
npm start
```

Open `http://localhost:10000` in multiple browser windows or phones on the same accessible network. For phones on the same Wi-Fi, use the computer's LAN IP and port `10000`.

## Deploy to Render

This repository includes `render.yaml` for a Render Blueprint. Render supports Node.js web services and inbound WebSocket connections.

1. Put the contents of this folder in the root of a Git repository (for example, a new private GitHub repository).
2. In Render, choose **New → Blueprint**, connect that repository and select its `render.yaml`.
3. Review the service named `felt-online` and deploy it.
4. Open the resulting `https://<service-name>.onrender.com` URL. Share the invite link or room code with friends.

The equivalent manual Web Service settings are:

- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Health check path: `/health`

The app binds to `0.0.0.0` and the `PORT` environment variable, as required by Render.

## Important MVP limits

- Room state is held in server memory. A server restart, deploy or scale-out clears active rooms. Use one server instance for this prototype; add persistent storage and a shared adapter before production or multi-instance scaling.
- Browser reconnection works while the room still exists in server memory. Players who disconnect during their turn pause the hand until they reconnect; there is no automatic fold timer yet.
- No login/account system, moderation tools, chat or permanent statistics yet.
- No real money, deposits, withdrawals, prizes or payment processing. The online mode is for virtual chips only.

## Latest UI update (1.1.0)

The game view is now full-screen with a fixed action area, visible personal cards before the blind decision, and manual raise entry synchronized with the raise slider. Action announcements and all-in effects are client-side visual feedback; poker state and legal actions remain server-authoritative.

## Tests

Run `npm test` for rules-engine tests covering deck uniqueness, hand ranking, full streets, fold wins, wrong-turn rejection, side-pot chip conservation and all-in call decisions.


## Table polish and game-logic fixes (1.2.0)

- Added self-contained CSS poker-chip art for the pot, player stacks and bets.
- Added separate dealer, small-blind and big-blind table buttons, including the dealer/small-blind combination in heads-up play.
- Made the current actor and own turn more prominent, and moved the host's next-hand button into the visible result panel so it works on mobile too.
- Prevented the All-in control from offering an illegal raise when no other player can respond.
- Fixed side-pot handling when all players who contributed to a higher side-pot layer have folded: the remaining live players now contest that dead money instead of receiving an incorrect refund to folded players.
- Validated the physical-table ledger: names are unique, buy-ins/rebuys/final stacks are whole chips, and editing a final stack invalidates a previous settlement result.
- No remote asset dependency; all chip and role-marker artwork is CSS-based.