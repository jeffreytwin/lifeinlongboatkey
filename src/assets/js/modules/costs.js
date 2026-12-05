/**
 * "Costs and rules" section of the details panel.
 *
 * Shows the four facts everyone may see (monthly fee, pets, flood zone, year
 * built) and six rows that stay locked until the visitor logs in.
 *
 * Data: `community.facts`, written by scripts/sync-from-wix.mjs from the Wix
 * collection "Building Facts (shown to everyone)" (ID BuildingFacts). A
 * community without facts renders nothing. The six locked details live in a
 * members-only Wix collection and never ship in this app.
 *
 * Two ways to unlock:
 *
 * 1. Default — "Log in to unlock" is a link to the community's page on the
 *    main site (?fs=1&fsOpen=1), where the login popup and the unlocked rows
 *    live.
 *
 * 2. Inline (TEST, switched on with ?unlock=inline and remembered for the
 *    tab) — the button opens a small window over the map that frames
 *    www.lifeinlongboatkey.com/map-unlock. That page runs the login and, once
 *    the visitor is logged in, posts the members-only details back to this
 *    window; the rows then fill in place. On the first panel open the same
 *    page is asked silently whether the visitor is already logged in, so
 *    returning members see the rows without clicking.
 *    The map and the main site share a registrable domain, so the framed page
 *    sees the visitor's normal login session.
 */

import { escapeHtml } from './utils.js';
import { state } from './state.js';
import { track, communityParams } from './analytics.js';

const SITE = 'https://www.lifeinlongboatkey.com';
const UNLOCK_PAGE = `${SITE}/map-unlock`;

/** Locked rows: label + the key of its value in the members-only facts.
 *  Keep in step with the card on the Wix community page. */
const LOCKED_ROWS = [
  ['Minimum rental period', 'rental'],
  ['Property taxes', 'taxes'],
  ['What the fee covers', 'feeCovers'],
  ['Approval and application fees', 'approval'],
  ['Pet and lease details', 'petLease'],
  ['Boat slips and other fees', 'extras'],
];

// The framed login page is always requested in Wix's mobile layout (320 px
// wide) so one frame size fits phones and desktops alike.
const FRAME_W = 320;
// The login popup is 320 x 290 in that layout; the frame is sized to it.
const FRAME_H = 296;
// Used once the visitor moves on from the popup (for example to the email
// sign-up form, which is taller): the frame grows and can scroll.
const FRAME_H_TALL = 560;
// The main site pins a phone bar to the bottom of every mobile page, and it
// shows in the frame until the popup covers it. The frame is made this much
// taller than the window and the extra is clipped away, so the bar is never
// seen.
const FRAME_CROP = 56;
// How long the framed page waits before it opens the popup (its ?delay), and
// how long the popup then takes to draw. The loading cover stays up for both.
const POPUP_DELAY = 500;
const POPUP_DRAW = 700;
// The cover never stays longer than this, whatever the framed page reports.
const COVER_MAX = 8000;

/** Members-only facts by community slug; null until a login is confirmed.
 *  Held in memory only. */
let memberFacts = null;
let silentCheckStarted = false;
let overlayEl = null;
let listening = false;
let coverTimer = null;
let scrollbarW = null;

/** Width a scrollbar takes up in this browser: about 15 px on Windows, 0 on
 *  phones and wherever scrollbars float over the page. The framed page always
 *  has a scrollbar, so the frame is made this much wider and the extra is
 *  clipped away; the page then lays out at exactly 320. (A fixed allowance
 *  pushed the popup off centre on phones, where the scrollbar takes no room.
 *  Telling the frame not to scroll does not help: the main site still sets
 *  the room aside.) */
function scrollbarWidth() {
  if (scrollbarW === null) {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;top:-999px;width:100px;height:100px;overflow:scroll';
    document.body.appendChild(probe);
    scrollbarW = probe.offsetWidth - probe.clientWidth;
    probe.remove();
  }
  return scrollbarW;
}

/** Inline unlock is a test: on with ?unlock=inline, off with ?unlock=page. */
function inlineUnlockOn() {
  try {
    const q = new URLSearchParams(window.location.search).get('unlock');
    if (q === 'inline') sessionStorage.setItem('lbkUnlock', 'inline');
    if (q === 'page') sessionStorage.removeItem('lbkUnlock');
    return sessionStorage.getItem('lbkUnlock') === 'inline';
  } catch {
    return false;
  }
}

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

/** Address of the framed login page. */
function unlockFrameUrl(slug, silent) {
  const p = new URLSearchParams({ showMobileView: 'true', fs: '1' });
  if (slug) p.set('slug', slug);
  if (silent) p.set('silent', '1');
  else p.set('delay', String(POPUP_DELAY));
  return `${UNLOCK_PAGE}?${p.toString()}`;
}

/** HTML for the section, or '' when the community has no facts. */
export function costsHtml(c) {
  const f = c.facts;
  const url = costsUnlockUrl(c);
  if (!f || !f.fee || !url) return '';

  const inline = inlineUnlockOn();
  if (inline) ensureMessageListener();
  const unlocked = inline && memberFacts ? memberFacts[communitySlug(c)] : null;
  if (inline && !memberFacts) startSilentCheck();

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

  const rows = LOCKED_ROWS.map(([label, key]) => {
    const value = unlocked
      ? `<span class="costs-open">${escapeHtml(unlocked[key] || 'Not listed')}</span>`
      : '<span class="costs-blur">Log in to see this detail</span>';
    return `<li class="costs-row">
        <span class="costs-label">${escapeHtml(label)}</span>
        ${value}
      </li>`;
  }).join('');

  const gate = unlocked
    ? ''
    : `<div class="costs-gate">
          <p>Six more costs and rules for this community</p>
          <a class="detail-link detail-link-primary detail-costs-cta" href="${escapeHtml(url)}" target="_top">Log in to unlock</a>
        </div>`;

  return `
    <section class="detail-costs${unlocked ? ' is-unlocked' : ''}" aria-label="Costs and rules">
      <h3 class="detail-costs-title">Costs and rules</h3>
      ${f.asOf ? `<div class="detail-costs-asof">As of ${escapeHtml(f.asOf)}</div>` : ''}
      <div class="detail-costs-tiles">${tiles}</div>
      <div class="detail-costs-locked">
        <ul class="costs-rows"${unlocked ? '' : ' aria-hidden="true"'}>${rows}</ul>
        ${gate}
      </div>
      ${f.sourceNote ? `<p class="detail-costs-src">${escapeHtml(f.sourceNote)}</p>` : ''}
    </section>`;
}

/**
 * Click on "Log in to unlock". Returns true when the click was handled here
 * (inline test: the login window opened) and the link must not navigate.
 */
export function handleCostsUnlockClick(event, community) {
  if (!inlineUnlockOn()) return false;
  event.preventDefault();
  openLoginWindow(community);
  return true;
}

// ---------------------------------------------------------------------------
// Inline unlock (test)
// ---------------------------------------------------------------------------

/** Messages from the framed login page on the main site. */
function ensureMessageListener() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (e) => {
    if (e.origin !== SITE) return;
    const d = e.data;
    if (!d || d.lbk !== 'costs') return;
    if (d.loggedIn && d.facts && typeof d.facts === 'object') {
      const firstTime = !memberFacts;
      memberFacts = d.facts;
      const wasOpen = !!overlayEl;
      closeLoginWindow();
      refreshOpenSection();
      if (firstTime && state.selectedCommunity) {
        track('costs_unlocked', {
          ...communityParams(state.selectedCommunity),
          unlock_source: wasOpen ? 'login_window' : 'already_logged_in',
        });
      }
    }
    // The framed page is up and the visitor is not logged in: its popup opens
    // shortly, so the loading cover can come off once it has had time to draw.
    if (!d.loggedIn && d.source === 'ready' && overlayEl &&
        e.source === overlayEl.querySelector('iframe').contentWindow) {
      scheduleCoverOff(POPUP_DELAY + POPUP_DRAW);
    }
    // The popup inside the frame closed without a login. The visitor may have
    // moved on to the sign-up form, so keep the window and give it room.
    if (!d.loggedIn && d.source === 'popup-closed' && overlayEl) {
      sizeLoginWindow(FRAME_H_TALL);
      scheduleCoverOff(0);
    }
    removeSilentFrame();
  });
}

/** Re-render the section of the community that is open in the panel. */
function refreshOpenSection() {
  const c = state.selectedCommunity;
  const el = document.querySelector('#detailContent .detail-costs');
  if (!c || !el) return;
  const html = costsHtml(c);
  if (html) el.outerHTML = html;
}

/** Ask the main site once, invisibly, whether the visitor is already logged
 *  in. The frame has to be on screen for Wix to run it, so it is transparent
 *  and click-through rather than hidden. */
function startSilentCheck() {
  if (silentCheckStarted) return;
  silentCheckStarted = true;
  const frame = document.createElement('iframe');
  frame.className = 'costs-silent-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.title = '';
  frame.src = unlockFrameUrl('', true);
  document.body.appendChild(frame);
  setTimeout(removeSilentFrame, 25000);
}

function removeSilentFrame() {
  document.querySelector('.costs-silent-frame')?.remove();
}

function onOverlayKey(e) {
  if (e.key === 'Escape') closeLoginWindow();
}

/** Small window over the map that frames the main site's login. */
function openLoginWindow(community) {
  ensureMessageListener();
  closeLoginWindow();
  removeSilentFrame();

  overlayEl = document.createElement('div');
  overlayEl.className = 'costs-login-overlay';
  overlayEl.setAttribute('role', 'dialog');
  overlayEl.setAttribute('aria-modal', 'true');
  overlayEl.setAttribute('aria-label', 'Log in to unlock');
  overlayEl.innerHTML = `
    <div class="costs-login-box">
      <button type="button" class="costs-login-close" aria-label="Close">&times;</button>
      <div class="costs-login-frame">
        <iframe title="Log in to unlock"
                src="${escapeHtml(unlockFrameUrl(communitySlug(community), false))}"></iframe>
        <div class="costs-login-loading" role="status">
          <span class="costs-login-spinner" aria-hidden="true"></span>
          <span>Opening log in&hellip;</span>
        </div>
      </div>
    </div>`;
  sizeLoginWindow(FRAME_H);
  scheduleCoverOff(COVER_MAX);
  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl || e.target.closest('.costs-login-close')) closeLoginWindow();
  });
  document.addEventListener('keydown', onOverlayKey);
  document.body.appendChild(overlayEl);
  overlayEl.querySelector('.costs-login-close').focus();
}

/** Take the loading cover off the login window after `ms`. A later call
 *  replaces an earlier one. */
function scheduleCoverOff(ms) {
  clearTimeout(coverTimer);
  coverTimer = setTimeout(() => {
    const cover = overlayEl?.querySelector('.costs-login-loading');
    if (!cover) return;
    cover.classList.add('is-off');
    setTimeout(() => cover.remove(), 250);
  }, ms);
}

/** Size the login window: the framed page is laid out at 320 px wide and
 *  scaled to fit the screen. */
function sizeLoginWindow(frameH) {
  if (!overlayEl) return;
  const scale = Math.min(1.25, (window.innerWidth - 24) / FRAME_W, (window.innerHeight - 110) / frameH);
  const w = Math.round(FRAME_W * scale);
  const h = Math.round(frameH * scale);
  const box = overlayEl.querySelector('.costs-login-box');
  const frame = overlayEl.querySelector('.costs-login-frame');
  const iframe = overlayEl.querySelector('iframe');
  box.style.width = `${w}px`;
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  iframe.style.width = `${FRAME_W + scrollbarWidth()}px`;
  const tall = frameH > FRAME_H;
  // The popup sits in the middle of the frame, so the small window crops the
  // frame evenly top and bottom. The tall window shows a form that starts at
  // the top, so only the bottom is cropped.
  iframe.style.height = `${frameH + (tall ? FRAME_CROP : FRAME_CROP * 2)}px`;
  iframe.style.transform = `scale(${scale.toFixed(4)})${tall ? '' : ` translateY(-${FRAME_CROP}px)`}`;
}

function closeLoginWindow() {
  if (!overlayEl) return;
  clearTimeout(coverTimer);
  overlayEl.remove();
  overlayEl = null;
  document.removeEventListener('keydown', onOverlayKey);
}
