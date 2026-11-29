# /play links for a post about one game (2026-11-29)

A Facebook or Nextdoor post about one match links to

    https://matchtime.ai/play?src=<campaign code>&g=<game code>

and the link preview card under the post names that match instead of the
generic /play card.

## Getting the link

    npx tsx scripts/play-game-link.ts <matchId> [src]          # prints the URL, no database
    npx tsx scripts/play-game-link.ts <matchId> [src] --card   # also the card as it renders now (read-only DB)

`src` defaults to `fb1`. Use the post's own code (`fb`, `fb1`, `fb2`, `nd`)
so sign-ups stay attributed exactly as before: `g` changes only the
preview, never the page, the visit beacon or the sign-up's source code.

Example, Sutton FC, Tue 1 Dec 2026 (match `cmtbrqkw10004009kjw3lrvst`):

    https://matchtime.ai/play?src=fb1&g=08199792

## How it is built

- **Game code** (`src/lib/pool/game-share-code.ts`): the first 8 hex
  characters of SHA-256 of `"matchtime:play-game:" + matchId`. Nothing is
  stored and nothing expires; the match id never appears in the URL.
- **Which game** (`loadCampaignGameCard` in
  `src/lib/pool/campaign-game-line-loader.ts`): the code must be the
  campaign club's next game, exactly the one the /play page's own game
  line names (live campaign row, the club's next live match, pool switch
  and club pool flag on, before the pool cut-off). The club per code is the
  map in `src/lib/pool/campaign-game-line.ts`; a new club's posts need an
  entry there (with its area and whether its first game is free).
- **The card** (`src/lib/pool/campaign-game-card.ts`, words in
  `src/lib/i18n/pool-game-card.{en,tr}.ts`, in the club's language):
  - title: "Tuesday 7-a-side in Sutton, first game free" (the offer only
    for a club whose map entry has `firstGameFree`, today Sutton FC only);
  - description: "Tue 1 Dec, 9:30pm at Goals North Cheam. 6 places open.
    Sign up free and MatchTime can offer you a place on WhatsApp." plus
    "£X a game." only when `Match.feePerPlayer` is set;
  - picture: `/play/game-image?src=..&g=..` (`src/app/play/game-image/route.tsx`),
    the same design as the generic picture with the game's words, cached
    for 5 minutes.
- **Fallback**: no `g`, an unknown code, a past, cancelled, completed or
  full game, more than 8 days away, past its cut-off, sign-ups paused, or
  any error: the generic card ("Local football games near you, on
  WhatsApp"). It never shows a stale or wrong game. Facebook caches a card
  per URL, so a new match gives a new URL and a fresh card; a card it
  already cached keeps the words it read then (places open may have moved).
- **Privacy**: club area, venue, day and time only. No names, no numbers.

To make Facebook re-read a card after a change, paste the URL into the
Sharing Debugger and press "Scrape Again".
