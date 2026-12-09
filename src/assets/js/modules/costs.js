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
 * 1. Inline (the default on the full map) — the button opens a small window
 *    over the map that frames www.lifeinlongboatkey.com/map-unlock. That page
 *    runs the login and, once the visitor is logged in, posts the
 *    members-only details back to this window; the rows then fill in place.
 *    On a device that has unlocked here before, the same page is asked
 *    silently on the first panel open whether the visitor is still logged in,
 *    so returning members see the rows without clicking.
 *    The map and the main site share a registrable domain, so the framed page
 *    sees the visitor's normal login session.
 *
 * 2. Page — "Log in to unlock" is a plain link to the community's page on the
 *    main site (?fs=1&fsOpen=1), where the login popup and the unlocked rows
 *    live. Used in the embeds (the login window is not sized for an embed),
 *    as the fallback if this script fails, and with ?unlock=page, which turns
 *    the inline window off for the tab (?unlock=inline turns it back on).
 *
 * Once unlocked, the section shows the first two rows and a "Read more"
 * button for the rest. The community the visitor logged in from opens in
 * full straight away.
 *
 * Documents request (logged-in members only): under the unlocked rows sits an
 * "Email me full info" link. Since Dec 9, 2026 it opens the community's page on
 * the main site in a new tab (?fs=1&fsDocs=1), which opens the request form
 * there. Framed in the map, the form ran inside another site's page and Wix's
 * human check (reCAPTCHA) asked every visitor to pick pictures; on the main
 * site it does not. The window code below is no longer used by the button.
 *
 * Before Dec 9, 2026 the button opened the same small window, framing
 * /map-unlock?docs=1, which shows the main site's request form for that
 * community. The framed page reports with { lbk: 'docs', source } messages
 * ('form', 'sent', 'closed', 'logged-out'). Once the form is sent the window
 * says so and closes, and the button reads "Request sent". The button is never
 * rendered for a visitor who is not logged in.
 */

import { escapeHtml } from './utils.js';
import { state } from './state.js';
import { track, communityParams } from './analytics.js';
import { getEmbedParams } from './embed.js';

const SITE = 'https://www.lifeinlongboatkey.com';
const IS_EMBED = getEmbedParams().embed;
const MEMBER_KEY = 'lbkMember';
const UNLOCK_PAGE = `${SITE}/map-unlock`;

/** Locked rows: label + the key of its value in the members-only facts.
 *  Keep in step with the card on the Wix community page. */
const LOCKED_ROWS = [
  ['Minimum rental period', 'rental'],
  ['Est. property taxes', 'taxes'],
  ['What the fee covers', 'feeCovers'],
  ['Approval and application fees', 'approval'],
  ['Pet and lease details', 'petLease'],
  ['Boat slips and other fees', 'extras'],
];
/** Unlocked rows shown before "Read more". */
const ROWS_SHOWN = 2;

// The framed login page is always requested in Wix's mobile layout (320 px
// wide) so one frame size fits phones and desktops alike.
const FRAME_W = 320;
// The frame is made this much taller than the form's box, top and bottom,
// and the extra is clipped away. It hides whatever the main site pins to the
// edges of the frame: its phone bar, and the reCAPTCHA badge of the sign-up
// form (the window shows the reCAPTCHA notice as text instead).
const FRAME_CROP = 56;
// The two forms the framed page can show, in that layout. Each is a box
// centred in the frame: `content` is the height of the box, `h` is how much
// of it, from the top, the window shows.
//   login  — the card-only popup with the Google and Facebook buttons.
//   signup — the email sign-up form. Its box is 429 tall over a photo
//            background, with the fields in the top 312; showing only that
//            part keeps the background and the empty lower half out of view.
//   docs   — the request form ("Email me full info"). Unlike the other
//            two, this popup is not centred in the frame: Wix pins it to the
//            top, 26 px above the frame's edge, whatever the frame's height.
//            It is 604 tall and 280 wide; the white box inside starts 90 down
//            (the room the popup keeps for its own close X, hidden here), so
//            64 from the top of the frame, and is 260 wide, 30 in from the
//            left of the frame, and 514 tall (415 before the optional note
//            box was added on Dec 9, 2026). `top` is 8 because setForm
//            already moves the frame up by FRAME_CROP (56 + 8 = 64).
//   check  — the same page while Wix asks the visitor to confirm they are
//            human (a reCAPTCHA tick box, sometimes a picture puzzle) before
//            it accepts the request. The tick box is 304 wide, wider than the
//            request form's white box, so the window shows the whole width of
//            the frame and all of its height above the main site's phone bar.
// `top`, `x` and `w` are optional: how far down and in the shown part starts,
// and how wide it is (default: the whole frame, from the top of the box).
const FORMS = {
  login: { h: 290, content: 290 },
  signup: { h: 312, content: 429 },
  docs: { h: 514, content: 604, top: 8, x: 30, w: 260 },
  check: { h: 604 + FRAME_CROP, content: 604, top: -FRAME_CROP },
};
// How long the framed page waits before it opens the popup (its ?delay), and
// how long a form then takes to draw. The loading cover stays up for both.
const POPUP_DELAY = 500;
const POPUP_DRAW = 700;
const FORM_DRAW = 400;
// A popup closed and the framed page has not said which form came next: after
// this long, assume the sign-up form.
const FORM_WAIT = 2500;
// The cover never stays longer than this, whatever the framed page reports.
const COVER_MAX = 8000;
// While the login window is open the main site is asked again now and then
// whether the visitor is logged in (see startLoginWatch).
const WATCH_EVERY = 5000;
const WATCH_MAX = 36;

/** Members-only facts by community slug; null until a login is confirmed.
 *  Held in memory only. */
let memberFacts = null;
let firstCheckStarted = false;
let overlayEl = null;
let overlaySlug = '';
let currentForm = 'login';
/** What the window over the map is for: 'login' or 'docs'. */
let overlayMode = 'login';
let sentTimer = null;
// After the request form says its send button was pressed: how long to wait
// for "sent" before taking it that Wix is asking the visitor to confirm they
// are human, and widening the window to show that check whole.
let checkTimer = null;
const CHECK_MS = 1500;
// Whether Wix's human check was shown in the open documents window; counted
// (costs_docs_check, and human_check on costs_docs_sent) to see how often
// real visitors get it.
let checkShown = false;
/** Communities whose documents the visitor has asked for in this visit. */
const docsSent = new Set();
/** How long "Request sent" shows before the window closes. */
const SENT_MS = 2600;
let lastFormAt = 0;
let listening = false;
let coverTimer = null;
let formTimer = null;
let watchTimer = null;
let returnTimer = null;
let watchPolls = 0;
let scrollbarW = null;
/** Communities whose unlocked rows the visitor has expanded. */
const expanded = new Set();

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

/** Whether "Log in to unlock" opens the login window over the map: yes on the
 *  full map, no in the embeds, and off for the tab with ?unlock=page. */
function inlineUnlockOn() {
  if (IS_EMBED) return false;
  try {
    const q = new URLSearchParams(window.location.search).get('unlock');
    if (q === 'page') sessionStorage.setItem('lbkUnlock', 'page');
    if (q === 'inline') sessionStorage.removeItem('lbkUnlock');
    return sessionStorage.getItem('lbkUnlock') !== 'page';
  } catch {
    return true;
  }
}

/** Has this device unlocked the rows here before? Only then is the main site
 *  asked on arrival whether the visitor is logged in: asking loads a hidden
 *  page of the main site, which is not worth doing for every visitor. Anyone
 *  else who is already logged in gets the rows on their first click. */
function unlockedBefore() {
  try {
    return localStorage.getItem(MEMBER_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberUnlocked(yes) {
  try {
    if (yes) localStorage.setItem(MEMBER_KEY, '1');
    else localStorage.removeItem(MEMBER_KEY);
  } catch {
    // Storage unavailable: the visitor just clicks once next time.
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

/** Community page on the main site, opened with its documents request form
 *  (fsDocs=1; the page logs the visitor in first if needed). */
function docsPageUrl(c) {
  const slug = communitySlug(c);
  if (!slug) return '';
  return `${SITE}/neighborhood-homes-for-sale/${encodeURIComponent(slug)}?fs=1&fsDocs=1`;
}

/** Address of the framed documents request form (no longer used by the button). */
function docsFrameUrl(slug) {
  const p = new URLSearchParams({ showMobileView: 'true', fs: '1', docs: '1', slug, delay: String(POPUP_DELAY) });
  return `${UNLOCK_PAGE}?${p.toString()}`;
}

/** HTML for the section, or '' when the community has no facts. */
export function costsHtml(c) {
  const f = c.facts;
  const url = costsUnlockUrl(c);
  if (!f || !f.fee || !url) return '';

  const slug = communitySlug(c);
  const inline = inlineUnlockOn();
  if (inline) ensureMessageListener();
  const unlocked = inline && memberFacts ? memberFacts[slug] : null;
  if (inline && !memberFacts && !firstCheckStarted && unlockedBefore()) {
    firstCheckStarted = true;
    runSilentCheck();
  }
  const open = expanded.has(slug);

  const tiles = [
    // Fees are estimates (listings, budgets), so the label says "Est.".
    // Neighborhoods have a yearly, monthly or no HOA fee rather than a monthly
    // condo fee; their fee text says the period. Labels kept short to fit a tile.
    [c.type === 'neighborhood' ? 'Est. HOA fee' : 'Est. monthly fee', f.fee],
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

  const rows = LOCKED_ROWS.map(([label, key], i) => {
    const value = unlocked
      ? `<span class="costs-open">${escapeHtml(unlocked[key] || 'Not listed')}</span>`
      : '<span class="costs-blur">Log in to see this detail</span>';
    const extra = unlocked && i >= ROWS_SHOWN ? ' costs-row-extra' : '';
    return `<li class="costs-row${extra}">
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
  const more = unlocked
    ? `<button type="button" class="costs-more" aria-expanded="${open}">${open ? 'Show less' : 'Read more'}</button>`
    : '';
  // Logged-in members only: never rendered while the rows are locked.
  const docs = !unlocked
    ? ''
    : `<div class="costs-docs-wrap"><a class="detail-link detail-link-primary costs-docs" href="${escapeHtml(docsPageUrl(c))}" target="_blank" rel="noopener">Email me full info</a></div>`;

  return `
    <section class="detail-costs${unlocked ? ' is-unlocked' : ''}${unlocked && open ? ' is-expanded' : ''}" aria-label="Costs and rules">
      <h3 class="detail-costs-title">Costs and rules</h3>
      ${f.asOf ? `<div class="detail-costs-asof">As of ${escapeHtml(f.asOf)}</div>` : ''}
      <div class="detail-costs-tiles">${tiles}</div>
      <div class="detail-costs-locked">
        <ul class="costs-rows"${unlocked ? '' : ' aria-hidden="true"'}>${rows}</ul>
        ${gate}
      </div>
      ${more}
      ${f.sourceNote ? `<p class="detail-costs-src">${escapeHtml(f.sourceNote)}</p>` : ''}
      ${docs}
    </section>`;
}

/**
 * Click inside the section. Returns what was clicked, so the caller can
 * record it: 'unlock-inline' (the login window opened and the link must not
 * navigate), 'unlock-page' (the link goes to the main site), 'more' or 'less'
 * (the unlocked rows were expanded or collapsed), 'docs' (the documents
 * link, which opens the community page in a new tab), or '' (nothing of ours).
 */
export function handleCostsClick(event, community) {
  const moreBtn = event.target.closest('.costs-more');
  if (moreBtn) {
    const slug = communitySlug(community);
    const section = moreBtn.closest('.detail-costs');
    const open = !expanded.has(slug);
    if (open) expanded.add(slug);
    else expanded.delete(slug);
    section.classList.toggle('is-expanded', open);
    moreBtn.setAttribute('aria-expanded', String(open));
    moreBtn.textContent = open ? 'Show less' : 'Read more';
    return open ? 'more' : 'less';
  }
  // The link does the work (new tab on the main site); just report the click.
  if (event.target.closest('.costs-docs')) return 'docs';
  if (!event.target.closest('.detail-costs-cta')) return '';
  if (!inlineUnlockOn()) return 'unlock-page';
  event.preventDefault();
  openLoginWindow(community);
  return 'unlock-inline';
}

// ---------------------------------------------------------------------------
// Inline unlock
// ---------------------------------------------------------------------------

/** Messages from the framed pages on the main site. */
function ensureMessageListener() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (e) => {
    if (e.origin !== SITE) return;
    const d = e.data;
    if (d && d.lbk === 'docs') {
      onDocsMessage(e, d);
      return;
    }
    if (!d || d.lbk !== 'costs') return;

    const silent = document.querySelector('.costs-silent-frame');
    if (silent && e.source === silent.contentWindow) {
      removeSilentFrame();
      // Logged out since the last visit: stop asking on arrival.
      if (!d.loggedIn && !overlayEl) rememberUnlocked(false);
    }

    // Logged in, with the members-only details: unlock, whichever frame said so.
    if (d.loggedIn) {
      if (d.facts && typeof d.facts === 'object' && Object.keys(d.facts).length) unlockRows(d.facts);
      return;
    }

    // The rest is about what the login window is showing (not the documents
    // window, which has its own messages).
    const frame = overlayEl?.querySelector('iframe');
    if (overlayMode !== 'login' || !frame || e.source !== frame.contentWindow) return;
    if (d.source === 'ready') {
      // The page is up; its popup opens after POPUP_DELAY.
      setForm('login');
      scheduleCoverOff(POPUP_DELAY + POPUP_DRAW);
    } else if (d.source === 'form') {
      // A form has opened and says which one it is.
      clearTimeout(formTimer);
      lastFormAt = Date.now();
      setForm(d.form === 'signup' ? 'signup' : 'login');
      scheduleCoverOff(FORM_DRAW);
    } else if (d.source === 'popup-closed') {
      // The login popup closed without a login: the visitor moved on to the
      // sign-up form. That form normally announces itself (above), sometimes
      // before this message; if it has not, cover the frame and wait a moment.
      if (Date.now() - lastFormAt < 1500) return;
      showCover();
      clearTimeout(formTimer);
      formTimer = setTimeout(() => {
        setForm('signup');
        scheduleCoverOff(0);
      }, FORM_WAIT);
    }
  });
}

/** The visitor is logged in: keep the details, close the login window and
 *  fill in the rows. */
function unlockRows(facts) {
  const firstTime = !memberFacts;
  memberFacts = facts;
  rememberUnlocked(true);
  // The documents window is not a login: leave it alone.
  const wasOpen = !!overlayEl && overlayMode === 'login';
  // Just logged in from the login window: show that community's rows in full
  // rather than behind "Read more".
  if (wasOpen && overlaySlug) expanded.add(overlaySlug);
  if (overlayMode === 'login') closeLoginWindow();
  refreshOpenSection();
  if (firstTime && state.selectedCommunity) {
    track('costs_unlocked', {
      ...communityParams(state.selectedCommunity),
      unlock_source: wasOpen ? 'login_window' : 'already_logged_in',
    });
  }
}

/** Re-render the section of the community that is open in the panel. */
function refreshOpenSection() {
  const c = state.selectedCommunity;
  const el = document.querySelector('#detailContent .detail-costs');
  if (!c || !el) return;
  const html = costsHtml(c);
  if (html) el.outerHTML = html;
}

/** Ask the main site, invisibly, whether the visitor is logged in. It answers
 *  with a message; a logged-in answer carries the details and unlocks the
 *  rows. The frame has to be on screen for Wix to run it, so it is
 *  transparent and click-through rather than hidden. One check at a time. */
function runSilentCheck() {
  if (memberFacts || document.querySelector('.costs-silent-frame')) return;
  ensureMessageListener();
  const frame = document.createElement('iframe');
  frame.className = 'costs-silent-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.title = '';
  frame.src = unlockFrameUrl('', true);
  document.body.appendChild(frame);
  setTimeout(() => {
    if (frame.isConnected) frame.remove();
  }, 15000);
}

function removeSilentFrame() {
  document.querySelector('.costs-silent-frame')?.remove();
}

/**
 * While the login window is open, keep asking the main site whether the
 * visitor is logged in yet. A Google or Facebook login runs in its own tab or
 * window, and the framed page is not always told when it finishes (on phones
 * it usually is not), so the login window would otherwise stay up with the
 * rows still locked until the map was reloaded. Asked when the visitor comes
 * back to this tab, and every few seconds while the Google and Facebook
 * buttons are showing.
 */
function startLoginWatch() {
  stopLoginWatch();
  watchPolls = 0;
  watchTimer = setInterval(() => {
    if (!overlayEl || ++watchPolls > WATCH_MAX) {
      stopLoginWatch();
      return;
    }
    if (document.hidden || currentForm !== 'login') return;
    runSilentCheck();
  }, WATCH_EVERY);
  document.addEventListener('visibilitychange', onReturnToMap);
  window.addEventListener('focus', onReturnToMap);
  window.addEventListener('pageshow', onReturnToMap);
}

function stopLoginWatch() {
  clearInterval(watchTimer);
  clearTimeout(returnTimer);
  document.removeEventListener('visibilitychange', onReturnToMap);
  window.removeEventListener('focus', onReturnToMap);
  window.removeEventListener('pageshow', onReturnToMap);
}

function onReturnToMap() {
  if (!overlayEl || document.hidden) return;
  runSilentCheck();
  // And once more shortly after, in case the login was still settling.
  clearTimeout(returnTimer);
  returnTimer = setTimeout(runSilentCheck, 3000);
}

function onOverlayKey(e) {
  if (e.key === 'Escape') closeLoginWindow();
}

/** Small window over the map that frames the main site's login. */
function openLoginWindow(community) {
  ensureMessageListener();
  closeLoginWindow();
  removeSilentFrame();

  overlayMode = 'login';
  overlaySlug = communitySlug(community);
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
                src="${escapeHtml(unlockFrameUrl(overlaySlug, false))}"></iframe>
      </div>
      <div class="costs-login-foot">
        <button type="button" class="costs-login-back">Use Google or Facebook instead</button>
        <p>This site is protected by reCAPTCHA and the Google
          <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Privacy Policy</a> and
          <a href="https://policies.google.com/terms" target="_blank" rel="noopener">Terms of Service</a> apply.</p>
      </div>
    </div>`;
  showCover();
  setForm('login');
  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl || e.target.closest('.costs-login-close')) closeLoginWindow();
    else if (e.target.closest('.costs-login-back')) backToLogin();
  });
  document.addEventListener('keydown', onOverlayKey);
  document.body.appendChild(overlayEl);
  overlayEl.querySelector('.costs-login-close').focus();
  startLoginWatch();
}

// ---------------------------------------------------------------------------
// Documents request
// ---------------------------------------------------------------------------

/** Small window over the map that frames the main site's request form,
 *  filled in as a documents request for this community. */
function openDocsWindow(community) {
  ensureMessageListener();
  closeLoginWindow();
  removeSilentFrame();

  overlayMode = 'docs';
  overlaySlug = communitySlug(community);
  overlayEl = document.createElement('div');
  overlayEl.className = 'costs-login-overlay';
  overlayEl.setAttribute('role', 'dialog');
  overlayEl.setAttribute('aria-modal', 'true');
  overlayEl.setAttribute('aria-label', 'Email me full info');
  overlayEl.innerHTML = `
    <div class="costs-login-box">
      <button type="button" class="costs-login-close" aria-label="Close">&times;</button>
      <div class="costs-login-frame">
        <iframe title="Email me full info"
                src="${escapeHtml(docsFrameUrl(overlaySlug))}"></iframe>
      </div>
    </div>`;
  showCover();
  setForm('docs');
  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl || e.target.closest('.costs-login-close')) closeLoginWindow();
  });
  document.addEventListener('keydown', onOverlayKey);
  document.body.appendChild(overlayEl);
  overlayEl.querySelector('.costs-login-close').focus();
}

/** Messages from the framed request form. Only the frame in the open
 *  documents window is listened to. */
function onDocsMessage(e, d) {
  const frame = overlayEl?.querySelector('iframe');
  if (overlayMode !== 'docs' || !frame || e.source !== frame.contentWindow) return;
  const community = state.selectedCommunity;
  if (d.source === 'form') {
    // The form is up.
    setForm('docs');
    scheduleCoverOff(FORM_DRAW);
  } else if (d.source === 'sending') {
    // The send button was pressed with the form filled in. A request that
    // goes straight through says "sent" within a second. If it does not,
    // Wix is showing its "confirm you're human" check, which is wider than
    // the form: show the whole frame so the visitor can tick it.
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => {
      checkTimer = null;
      if (overlayEl && overlayMode === 'docs' && !sentTimer) {
        setForm('check');
        if (!checkShown && community) track('costs_docs_check', communityParams(community));
        checkShown = true;
      }
    }, CHECK_MS);
  } else if (d.source === 'sent') {
    // Sent: say so here (the form's own message is cropped differently),
    // then close.
    clearTimeout(checkTimer);
    checkTimer = null;
    if (currentForm !== 'docs') setForm('docs');
    docsSent.add(overlaySlug);
    showSent();
    if (community) track('costs_docs_sent', { ...communityParams(community), human_check: checkShown ? 'yes' : 'no' });
    clearTimeout(sentTimer);
    sentTimer = setTimeout(() => {
      closeLoginWindow();
      refreshOpenSection();
    }, SENT_MS);
  } else if (d.source === 'closed') {
    // The form closed. After a send, let "Request sent" finish showing.
    if (d.sent) docsSent.add(overlaySlug);
    if (sentTimer) return;
    closeLoginWindow();
    refreshOpenSection();
  } else if (d.source === 'logged-out') {
    // No longer logged in on the main site: lock the rows again.
    memberFacts = null;
    rememberUnlocked(false);
    closeLoginWindow();
    refreshOpenSection();
  }
}

/** "Request sent" over the frame. */
function showSent() {
  if (!overlayEl) return;
  clearTimeout(coverTimer);
  const frame = overlayEl.querySelector('.costs-login-frame');
  frame.querySelector('.costs-login-loading')?.remove();
  const done = document.createElement('div');
  done.className = 'costs-login-loading costs-docs-sent';
  done.setAttribute('role', 'status');
  done.innerHTML =
    '<span class="costs-docs-tick" aria-hidden="true">&#10003;</span>' +
    '<strong>Request sent</strong>' +
    '<span>Thank you. We will email the documents shortly.</span>';
  frame.appendChild(done);
}

/** From the sign-up form back to the Google and Facebook buttons: load the
 *  framed page afresh. */
function backToLogin() {
  if (!overlayEl) return;
  clearTimeout(formTimer);
  showCover();
  setForm('login');
  overlayEl.querySelector('iframe').src = unlockFrameUrl(overlaySlug, false);
}

/** Put the loading cover over the frame. It comes off when the framed page
 *  reports a form, or after COVER_MAX at the latest. */
function showCover() {
  if (!overlayEl) return;
  const frame = overlayEl.querySelector('.costs-login-frame');
  if (!frame.querySelector('.costs-login-loading')) {
    const cover = document.createElement('div');
    cover.className = 'costs-login-loading';
    cover.setAttribute('role', 'status');
    cover.innerHTML = '<span class="costs-login-spinner" aria-hidden="true"></span><span>One moment&hellip;</span>';
    frame.appendChild(cover);
  }
  scheduleCoverOff(COVER_MAX);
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

/** Size the login window for the form the framed page is showing. The page
 *  is laid out at 320 px wide and scaled to fit the screen. */
function setForm(form) {
  if (!overlayEl) return;
  currentForm = form;
  overlayEl.dataset.form = form;
  const { h, content, top = 0, x = 0, w: shown = FRAME_W } = FORMS[form];
  // Room kept clear around the window: the close button above it and, for the
  // sign-up form, the notice below it.
  const around = form === 'signup' ? 200 : 110;
  const scale = Math.min(1.25, (window.innerWidth - 24) / shown, (window.innerHeight - around) / h);
  const w = Math.round(shown * scale);
  const box = overlayEl.querySelector('.costs-login-box');
  const frame = overlayEl.querySelector('.costs-login-frame');
  const iframe = overlayEl.querySelector('iframe');
  box.style.width = `${w}px`;
  frame.style.width = `${w}px`;
  frame.style.height = `${Math.round(h * scale)}px`;
  iframe.style.width = `${FRAME_W + scrollbarWidth()}px`;
  // The form's box sits in the middle of the frame, so a frame taller than
  // the box by FRAME_CROP top and bottom, moved up by FRAME_CROP, puts the top
  // of the box at the top of the window.
  iframe.style.height = `${content + FRAME_CROP * 2}px`;
  // `top` and `x` move the frame further up and left, so the shown part
  // starts at the form's white box rather than at the edge of its popup.
  iframe.style.transform = `scale(${scale.toFixed(4)}) translate(-${x}px, -${FRAME_CROP + top}px)`;
}

function closeLoginWindow() {
  if (!overlayEl) return;
  clearTimeout(coverTimer);
  clearTimeout(formTimer);
  clearTimeout(sentTimer);
  sentTimer = null;
  clearTimeout(checkTimer);
  checkTimer = null;
  checkShown = false;
  stopLoginWatch();
  overlayEl.remove();
  overlayEl = null;
  overlayMode = 'login';
  document.removeEventListener('keydown', onOverlayKey);
}
