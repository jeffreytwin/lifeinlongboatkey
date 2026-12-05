/**
 * "Costs and rules" section of the details panel.
 *
 * Shows the four facts everyone may see (monthly fee, pets, flood zone, year
 * built) and six locked rows with a "Log in to unlock" button. The map is a
 * separate site from the Wix site and cannot tell who is logged in, so the
 * locked details never ship in this app: the button opens the community's
 * page on the main site, where the login popup and the unlocked rows live.
 *
 * Data: `community.facts`, written by scripts/sync-from-wix.mjs from the Wix
 * collection "Building Facts (shown to everyone)" (ID BuildingFacts). A
 * community without facts renders nothing.
 */

import { escapeHtml } from './utils.js';

const SITE = 'https://www.lifeinlongboatkey.com';

/** Labels of the rows that stay locked until the visitor logs in on the main
 *  site. Keep in step with the card on the Wix community page. */
const LOCKED_ROWS = [
  'Minimum rental period',
  'Property taxes',
  'What the fee covers',
  'Approval and application fees',
  'Pet and lease details',
  'Boat slips and other fees',
];

/** Last path segment of the community's page URL, e.g. "the-water-club". */
function communitySlug(c) {
  return String(c.pageUrl || '').split('/').filter(Boolean).pop() || '';
}

/** Community page on the main site, opened at the costs card.
 *  fs=1 switches the card on; fsOpen=1 asks the page to open the login. */
export function costsUnlockUrl(c) {
  const slug = communitySlug(c);
  if (!slug) return '';
  return `${SITE}/neighborhood-homes-for-sale/${encodeURIComponent(slug)}?fs=1&fsOpen=1`;
}

/** HTML for the section, or '' when the community has no facts. */
export function costsHtml(c) {
  const f = c.facts;
  const url = costsUnlockUrl(c);
  if (!f || !f.fee || !url) return '';

  const tiles = [
    ['Monthly condo fee', f.fee],
    ['Pets', f.pets],
    ['Flood zone', f.flood],
    ['Year built', f.built],
  ]
    .filter(([, v]) => v)
    .map(
      ([label, v]) => `<div class="costs-tile">
        <span class="costs-label">${escapeHtml(label)}</span>
        <span class="costs-val">${escapeHtml(v)}</span>
      </div>`,
    )
    .join('');

  const rows = LOCKED_ROWS.map(
    (label) => `<li class="costs-row">
        <span class="costs-label">${escapeHtml(label)}</span>
        <span class="costs-blur">Log in to see this detail</span>
      </li>`,
  ).join('');

  return `
    <section class="detail-costs" aria-label="Costs and rules">
      <h3 class="detail-costs-title">Costs and rules</h3>
      ${f.asOf ? `<div class="detail-costs-asof">As of ${escapeHtml(f.asOf)}</div>` : ''}
      <div class="detail-costs-tiles">${tiles}</div>
      <div class="detail-costs-locked">
        <ul class="costs-rows" aria-hidden="true">${rows}</ul>
        <div class="costs-gate">
          <p>Six more costs and rules for this community</p>
          <a class="detail-link detail-link-primary detail-costs-cta" href="${escapeHtml(url)}" target="_top">Log in to unlock</a>
        </div>
      </div>
      ${f.sourceNote ? `<p class="detail-costs-src">${escapeHtml(f.sourceNote)}</p>` : ''}
    </section>`;
}
