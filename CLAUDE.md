# Longboat Key Interactive Neighborhoods & Condos Map

## Project goal

Build a production interactive map for **lifeinlongboatkey.com** that lets prospective buyers filter and browse the 108 neighborhoods and condo communities on Longboat Key, FL. Replaces/augments the current static Neighborhoods page.

This is a sibling to the existing Parrish implementation at **lifeatparrish.web.app**, adapted for LBK's unique characteristics:
- ~3.5× the inventory (107 vs ~30)
- Barrier island geography (north / mid / south positioning matters a lot)
- Mixed inventory (77 condo communities + 30 single-family neighborhoods)
- Wider price range ($200K studios → $23M estates)

## Reference assets

Day-one reference material lives in `docs/`:

| File | Purpose |
|---|---|
| `docs/longboat-key-map-mockup.html` | Working HTML prototype. Design spec for pins, filters, card layout, colors, and interaction behavior. |
| `docs/Neighborhoods & Condos.csv` | Source export from the live Wix "Neighborhoods & Condos" collection. Kept for the future Wix-sync script. |
| `docs/KICKOFF_PROMPT.md` | Historical first-session prompt. Kept as a record. |

The production data source is `src/data/communities.json` — 107 enriched records already shaped for the filter logic. Neighborhood polygon geometry lives in `src/data/neighborhoods.geojson` (one Feature per neighborhood, property `name` is the join key back to `communities.json`).

## Architecture decisions (locked)

### Stack
- **Vanilla JS + ES modules** — no framework. Matches actual Parrish conventions (chosen "for performance").
- **Vite 7** — build tool.
- **Tailwind CSS v4** + plain CSS files under `src/assets/css/` — same split Parrish uses (`main`, `sidebar`, `map`, `cards`, `details-panel`, `tablet`, `mobile`).
- **Mapbox GL JS 3** — map engine. Vector tiles, built-in GeoJSON clustering, HTML marker support via `mapboxgl.Marker`. Mockup uses Leaflet; translated to Mapbox to match Parrish.
- **Tile/basemap** — Mapbox style `mapbox://styles/mapbox/light-v11` by default. Style can be swapped without code changes.
- **Firebase Hosting** — deploy target. Canonical URL is the custom domain **`map.lifeinlongboatkey.com`** (CNAME → `lifeinlongboatkey.web.app`, DNS at GoDaddy); the Firebase-issued hostnames still serve but immediately JS-redirect to the custom domain (inline script in `index.html`). GitHub Actions (`.github/workflows/deploy.yml`) deploys on every push to `main`.
- **Data** — static `src/data/communities.json` for MVP. Live `@wix/data` fetch (Parrish pattern) is a follow-up. CSV source is preserved in `docs/` so future sync work has a reference shape.

### Map rendering model

- **Zone bubbles at low zoom.** Below `ZONE_ZOOM_THRESHOLD` (13 in `map.js`), the map shows only three big "North End / Mid-Key / South End" bubbles with match counts — no individual pins, no polygons. Clicking a bubble flies to that zone. This is the primary orientation view.
- **Individual markers at zoom ≥ 13.** Condos render as teal teardrop pins anchored at their bottom point. Neighborhoods with a polygon render as a coral fill + darker coral outline (hover = brighter fill, thicker stroke). Neighborhoods without a polygon fall back to an outlined coral circle.
- **Filter sync.** The fill/line layers have a `setFilter(['in', ['get', 'name'], ['literal', names])]` call whenever the filtered list changes. Individual markers are synced by add/remove on the `markerByName` map. Points folded into a Mapbox cluster bubble at the current zoom are hidden via a `queryRenderedFeatures` check on each `moveend`.
- **LBK ground-truth anchors** (used for zone centroids and zone-boundary latitudes): north `27.42696, -82.67443`, mid `27.38476, -82.63640`, south `27.33751, -82.59538`. Zone boundaries are the midpoints: N/M at `27.40586`, M/S at `27.36114`.

### File layout

```
lifeinlongboatkey/
├── .github/workflows/deploy.yml
├── .firebaserc                       (Firebase project: lifeinlongboatkey)
├── firebase.json                     (hosting.public = "dist")
├── .gitignore                        (config.js is gitignored — holds the Mapbox token)
├── .npmrc                            (legacy-peer-deps=true, matches Parrish)
├── vite.config.ts                    (@tailwindcss/vite plugin + manualChunk for mapbox)
├── package.json
├── config.example.js                 (template; copy to config.js and fill in tokens)
├── index.html                        (app shell: header, sidebar, content area)
├── docs/                             (prototype + source CSV)
├── public/
└── src/
    ├── data/
    │   ├── communities.json
    │   └── neighborhoods.geojson   (30 polygons; property.name joins to communities.json)
    └── assets/
        ├── css/  (main, sidebar, map, cards, details-panel, tablet, mobile)
        └── js/
            ├── main.js               (entry; wires modules)
            └── modules/
                ├── data.js           (returns communities array — swappable with live Wix fetch later)
                ├── state.js          (central mutable state object)
                ├── utils.js          (locationLabel, countsBy, escapeHtml)
                ├── matches.js        (filter + sort: matches(), getFiltered(), priceSortValue())
                ├── filters.js        (filter panel render + event wiring)
                ├── list.js           (card grid render + card↔pin sync triggers)
                ├── map.js            (Mapbox init, zone labels, cluster source, HTML markers, popups, flyTo)
                └── details-panel.js  (stub; expands in a future plan)
```

## Filter design

Current order in the sidebar (index.html):

1. **Community Type** (pill buttons, front and center) — All / Neighborhoods / Condos
2. **Price** (chip buckets — deliberately NOT a slider) — Under $500K / $500K–$1M / $1M–$2M / $2M–$5M / $5M–$10M / $10M–$15M / $15M+
3. **Home Type** (checkboxes) — Condominiums / Single Family Homes / Villas / Townhomes / Land. **Land** is listing-derived (no community-level `homeTypes` value): a listing with no home type, no bedrooms, and 0 sqft is treated as Land (`isLandListing()` in `matches.js`). The option only appears when the dataset has land listings.
4. **Bedrooms** (chip selector) — 1 / 2 / 3 / 4 / 5+ (the top chip displays "5+" and matches 5 or more bedrooms; stored value stays `"5"`)
5. **Amenities** (checkboxes, sorted by frequency) — **AND semantics**: community must have every checked amenity
6. **Location on Island** (checkboxes) — North End / Mid-Key / South End
7. **55+ Community** (toggle)

All multi-select filters are OR (any match) **except Amenities**, which is AND (all must match).

**Removed filters** (state + matching logic still present in `state.js`/`matches.js` as inert no-ops — safe to leave unless asked):
- **Waterfront** — Gulf-front / Bay-front shown initially; full set removed after data-QA showed the extended values (Beach Club Access / Walk to Beach / Off-water) were noisy.

**Not used:** Garage (too many 0-car condo buildings make it noisy).

## Data model

Each record in `src/data/communities.json` looks like:

```json
{
  "name": "The Islander Club",
  "type": "condo",
  "subtitle": "Expansive beachfront residences",
  "shortDescription": "...",
  "priceRange": "$800s - $1M",
  "priceTiers": ["$500K–$1M", "$1M–$2M"],
  "sqft": "1,200 - 2,400",
  "bedrooms": "2 - 3",
  "bedTags": ["2", "3"],
  "homeTypes": ["Condominiums"],
  "amenities": ["Tennis", "Community Pool", "Beach Access"],
  "location": "south",
  "waterfront": ["Gulf-front"],
  "is55plus": false,
  "lat": 27.346483,
  "lng": -82.603849,
  "coordSource": "placed",
  "pageUrl": "/neighborhood/the-islander-club"
}
```

### `facts` (costs and rules)

Optional per-community block, written by `scripts/sync-from-wix.mjs` from the Wix collection "Building Facts (shown to everyone)" (ID `BuildingFacts`, keyed by page slug in its `title` field):

```json
"facts": { "fee": "$1,367 – $1,633", "pets": "Not allowed", "flood": "AE", "built": "1974 – 1979", "asOf": "Nov 30, 2026", "sourceNote": "Source: 10 MLS listings, ..." }
```

When present, the details panel renders a **Costs and rules** section below the amenities and description (`src/assets/js/modules/costs.js`): the four facts above as tiles, then six locked row labels behind a "Log in to unlock" button. The button opens `/neighborhood-homes-for-sale/<slug>?fs=1&fsOpen=1` on www, where the Wix login popup and the unlocked rows live. This app is public and cannot see who is logged in, so the locked details (Wix collection `BuildingFactsMembers`) must **never** be synced into `communities.json`. A community without `facts` renders no section. Edit facts in the Wix CMS, not in the JSON.

**Inline unlock (the default on the full map; the embeds keep the plain link to the community page, and `?unlock=page` turns it off for the tab, `?unlock=inline` back on).** Instead of navigating, "Log in to unlock" opens a small window over the map that frames `https://www.lifeinlongboatkey.com/map-unlock?showMobileView=true&fs=1&slug=<slug>` (a hidden Wix page; `showMobileView` forces Wix's 320px mobile layout so one frame size fits every device). That page opens the Wix login popup and, once the visitor is logged in, posts `{ lbk: 'costs', loggedIn, facts }` to this window with the members-only details for every community; `costs.js` keeps them in memory only and fills the rows in place. On a device that has unlocked before (localStorage `lbkMember`), the same page is framed invisibly with `&silent=1` on the first panel open to learn whether the visitor is still logged in; other visitors are not checked on arrival, because the check loads a page of the main site. Messages are accepted only from the `https://www.lifeinlongboatkey.com` origin. The map and www share a registrable domain, which is what lets the framed page see the normal login session. The framed page shows one of two forms and says which with `{ source: 'form', form: 'login' | 'signup' }`; the window is sized per form (`FORMS` in `costs.js`) and cropped so only the form's box shows, with a loading cover in between. The forms' own close buttons are hidden on that page, so the map's X is the only one. A Google or Facebook login runs in its own tab or window and the framed page is not always told when it ends, so while the window is open the map re-runs the silent check when the visitor returns to the tab and every few seconds (`startLoginWatch`). Once unlocked, the first two rows show and "Read more" opens the rest.

**Documents request (logged-in members only).** Under the unlocked rows `costsHtml` renders an "Email me full info" button (called "Email me the documents" until Dec 9, 2026); it is never rendered while the rows are locked, so a visitor who is not logged in does not see it (and the embeds, which never unlock, never show it). The button opens the same window over the map, framing `/map-unlock?showMobileView=true&fs=1&docs=1&slug=<slug>`. That page opens the main site's request popup ("Join Interest List") filled in as a documents request for the community, labelled "Map Documents" so it is tracked as its own form in Salesforce and the routing hub. The framed page reports with `{ lbk: 'docs', source }`: `form` (the popup is showing), `sent` (the form was sent), `closed` (the popup closed; `sent` true or false) and `logged-out` (no session on the main site: the rows are locked again). On `sent` the window shows its own "Request sent" for a moment and closes, and the button reads "Request sent" for the rest of the visit. The window is cropped to the form's white box (`FORMS.docs`: the popup is 280 x 604 in the 320 px layout, the box 260 x 514 with the optional note box, 30 px in and 64 px down from the top of the frame, because Wix pins this popup 26 px above the frame's top); if Wix asks the visitor to confirm they are human, the window widens to `FORMS.check` (the whole frame) until the request is sent; if the form's layout changes on the main site, those numbers change with it. Deploy order: the main site's `/map-unlock` page must understand `docs=1` before this ships, otherwise the window shows the login popup.

### `coordSource` values
- `placed` — individual coordinate from the user-supplied table (all 77 condos).
- `polygon` — centroid computed from a real polygon in `neighborhoods.geojson` (30 neighborhoods).
- `clustered` — positioned near a named sibling (e.g. `(Longboat Key Club)` resort members when a specific coord wasn't available). Currently unused but supported by `scripts/place-condos.mjs`.
- `centerline` — fallback algorithmic placement along the LBK centerline. Any value other than the three above means the coord is approximate.

### Derivation logic (for the future Wix sync)
- **`type`** — CSV column `Condo Community?` (boolean)
- **`location`** — re-derived from `lat` against the zone boundary midpoints (see Architecture decisions). Hand-classifications that drifted are auto-corrected by `scripts/place-condos.mjs`.
- **`waterfront`** — derived from CSV amenity yes/no columns:
  - `Private Beach` / `Private Beach (Deeded)` → `Gulf-front`
  - `Marina Access` / `Personal Boat Slips` → `Bay-front`
  - `Beach Club Access` (and none of the above) → `Beach Club Access`
  - `Beach Access` only → `Walk to Beach`
  - None → `Off-water`
- **`priceTiers`** — derived from `priceRange` by `scripts/` re-derivation. Range string is parsed (`$800s` = $800K, `$1M`/`$19M` = millions), then every bucket the range overlaps gets tagged. Buckets: see Filter design.
- **`lat`/`lng`** — condos all have user-supplied real coords; neighborhoods with a polygon store the polygon centroid. The one historical fallback (LBK centerline) is only hit if a community is added without coord or polygon.

## Deployment

- **Firebase project:** `lifeinlongboatkey` → canonical domain `map.lifeinlongboatkey.com` (Firebase's `lifeinlongboatkey.web.app` redirects there)
- **Auto-deploy:** `.github/workflows/deploy.yml` runs on every push to `main`. Requires two GitHub secrets on this repo:
  - `FIREBASE_SERVICE_ACCOUNT` — JSON service-account key (Firebase Console → Project Settings → Service accounts → Generate new private key)
  - `MAPBOX_ACCESS_TOKEN` — public token from mapbox.com
- **Local development:** copy `config.example.js` → `config.js` (gitignored), paste a Mapbox public token, then `npm install && npm run dev`.
- **ClickCease:** the account's click-fraud tag (`https://www.clickcease.com/monitor/stat.js`, inline right after `<body>` in `index.html`) so Google Ads clicks that land on the map are monitored like those on the main site. It arms only on `map.lifeinlongboatkey.com` and only at the top level, never inside the embed iframes (their Wix parent pages already carry the tag).
- **Analytics:** Google Analytics 4, same property as the main Wix site (Google tag `G-F4XCCCJTWW`, inline in `index.html`). The tag only arms on `map.lifeinlongboatkey.com` — local dev and the redirecting Firebase hostnames define `gtag()` but never load the library, so they can't pollute the property. Because `www.` and `map.` share the root domain, the GA cookie is shared and cross-site visits count as one session. Embed iframes fire page_views too (hostname `map.…` + `?embed=` in the URL distinguishes them in reports). On top of the base tag, a custom event layer (`src/assets/js/modules/analytics.js` + one-line `track()` calls at the interaction choke points) instruments the in-app journey: filter usage, zero-result dead-ends, community views with source attribution, listing/community-page click-throughs, and mobile drawer/view events — every event tagged with `app_surface` (full map vs. each embed variant) and the live `result_count`. Event reference + required GA4 console setup (custom dimensions, key events, funnel) in `docs/analytics-events.md`. Interaction events only — nothing fires on load, and map pans/zooms and hovers are deliberately untracked (noise).

## Resolved (moved out of Open decisions)

- **Community photos** — two stand-in photos live at `public/images/placeholder-condo.jpg` and `public/images/placeholder-neighborhood.jpg`. `communityPhotoUrl()` in `utils.js` returns `c.imageUrl` if set, otherwise the type-appropriate placeholder — so dropping in per-community overrides later is a data-only change.
- **Real geocoding (condos)** — all 77 have user-supplied real coords. `scripts/place-condos.mjs` holds the table as source-of-truth; re-run it to re-apply.
- **Real geocoding (neighborhoods)** — 30 of 30 remaining neighborhoods have polygons. `scripts/import-neighborhood-polygons.mjs` normalizes a user-drawn GeoJSON (from geojson.io or similar), dedupes, maps feature names to `communities.json` canonical names, and stamps each match with the polygon centroid + `coordSource: "polygon"`.
- **Campaign deep links** — email/social buttons can pre-filter the full map via URL params: `?community=<slug>` (opens that community focused with its details panel; on phones it lands on the map flown to the community, pin highlighted, since the mobile panel is a fullscreen overlay; if active filters would hide it — e.g. the default 'Currently for sale' toggle and no active listings — it still renders as a temporary highlighted map-only exception (`state.focusException`) that lapses when attention moves to another community — the Wix dynamic pages' "See It On The Map" button target; slug = last segment of the community's `pageUrl`, Velo snippet in `docs/wix-embed-snippet.md`), `?type=condos|neighborhoods` (singular forms accepted; pre-selects the matching Community Type pill — `condos` also seeds the Condominiums Home Type checkbox, uncheckable like any user selection), `?area=north|mid|south` (aliases `north-end`/`mid-key`/`south-end`; checks the Location filter and lands framed on the zone's pins), `?amenity=<slug>[,slug]` (slugified amenity names, e.g. `beach-club-access`), and `?view=map|list` (arrival view — lets `?group=bay-isles&view=map` land on the map instead of the group's list default). On the full map, `?group=` is a **clearable filter**, not a scope: it seeds `state.group` and renders a dismissible "Showing: Bay Isles" chip at the top of the filter rail — the ✕ or Clear All reveals the whole island. (Group *embeds* keep hard working-set scoping; the Bay Isles page's embed stays Bay Isles.) Deep links land on the map unless `?view=list`, and on a fresh navigation they override saved session filters (back/forward returns still restore them, including a cleared group). Param parsing lives in `embed.js` (`getDeepLinkParams`), seeding in `main.js` `bootFull()`.
- **Embed auto-height** — the `<lbk-map-embed>` Wix Custom Element (`public/embed-element.js`) hosts the embed iframe and auto-sizes it from `lbk-embed-height` postMessages emitted by `src/assets/js/modules/embed-height.js`, so the Wix page grows with the content instead of scrolling inside a fixed frame. Setup steps in `docs/wix-embed-snippet.md`. Plain fixed-height iframe snippets keep working unchanged.

## Open decisions (tracked; follow-up plans)

1. **Mobile experience** — MVP has a minimal stack fallback. A real mobile drawer (filter drawer sliding up, map/list toggle, sticky summary) is a separate plan.
2. **Live Wix data fetch** — replace `src/assets/js/modules/data.js` with a `@wix/data` client call, matching Parrish's `api.js`.
3. **Wix-iframe embed** — add `send-url-to-iframe.js` + postMessage listeners when we embed into `/neighborhoods` on the main site.
4. **LBK outline polygon** — optional island silhouette under the pins. Superseded for individual neighborhoods; a full-island polygon would still add context.
5. **Per-community photos** — placeholder in place; real per-community images go in via `imageUrl` on each community record.

## Coding conventions

- Match Parrish's `src/assets/js/modules/` split — one concern per module.
- Plain ES modules, no framework. Functional modules over classes.
- Token lives in `config.js` (gitignored), loaded as `window.config` from a plain `<script>` tag before the app module.
- CSS is token-driven — all colors in `main.css` `:root { ... }`. Match the mockup's palette unless the brand evolves.
- Never invent data — if a required field is missing, flag it and ask. **Especially for LBK coordinates** — don't guess; ask the user to paste from Google Maps.

## Git workflow

- **Push directly to `main`.** The user merged PR #1 to turn on the initial deploy; from that point on everything goes straight to `main`. No PR gate unless explicitly requested.
- Deploy workflow fires on every push to `main` and is the only deploy path.
- **Bulk uploads land in the repo root** when the user drops them in via the GitHub web UI (e.g. `map (10).geojson`, `Condo Example.jpg`). Move them to the correct path in a follow-up commit.

## Working with this project

1. Read this file.
2. Open `docs/longboat-key-map-mockup.html` in a browser to see the target UX.
3. Inspect `src/data/communities.json` for the data shape.
4. Ask clarifying questions on open decisions before starting a big change.

When locking in a new decision, move it out of "Open decisions" and into "Architecture decisions."
