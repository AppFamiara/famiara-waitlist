(() => {
  'use strict';

  document.documentElement.classList.add('js');

  const PENDING_KEY = 'famiara:pendingAction';
  const PENDING_TTL_MS = 60 * 60 * 1000;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const RESEND_SECONDS = 30;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    header: $('.site-header'),
    memberChip: $('#member-chip'),
    memberEmail: $('#member-email'),
    signoutButton: $('#signout-button'),
    headerJoin: $('#header-join'),
    socialProof: $('#social-proof'),
    socialProofText: $('#social-proof-text'),
    suggestButton: $('#suggest-button'),
    communityHint: $('#community-hint'),
    footnoteJoin: $('#footnote-join'),
    rankingHead: $('#ranking-head'),
    topIdeas: $('#top-ideas'),
    ideasEmpty: $('#ideas-empty'),
    ideasEmptyText: $('#ideas-empty p'),
    moreWrap: $('#more-ideas-wrap'),
    moreCount: $('#more-count'),
    moreIdeas: $('#more-ideas'),
    year: $('#year'),
    toastRegion: $('#toast-region'),
    topTemplate: $('#top-card-template'),
    moreTemplate: $('#more-card-template'),

    waitlistDialog: $('#waitlist-dialog'),
    waitlistFormStep: $('#waitlist-form-step'),
    waitlistSuccess: $('#waitlist-success'),
    waitlistForm: $('#waitlist-form'),
    waitlistEmail: $('#waitlist-email'),
    waitlistError: $('#waitlist-error'),
    waitlistSubmit: $('#waitlist-submit'),
    waitlistEyebrow: $('#waitlist-eyebrow'),
    waitlistTitle: $('#waitlist-title'),
    waitlistCopy: $('#waitlist-copy'),
    waitlistSmall: $('#waitlist-small'),
    waitlistSuccessTitle: $('#waitlist-success-title'),
    waitlistSuccessCopy: $('#waitlist-success-copy'),
    waitlistSuccessError: $('#waitlist-success-error'),
    waitlistSuccessHint: $('#waitlist-success-hint'),
    devLinkBox: $('#dev-link-box'),
    devVerifyLink: $('#dev-verify-link'),
    resendButton: $('#resend-button'),
    changeEmailButton: $('#change-email-button'),

    suggestionDialog: $('#suggestion-dialog'),
    suggestionForm: $('#suggestion-form'),
    suggestionTitle: $('#suggestion-title-input'),
    suggestionDetails: $('#suggestion-details-input'),
    suggestionName: $('#suggestion-name-input'),
    suggestionTitleCount: $('#suggestion-title-count'),
    suggestionDetailsCount: $('#suggestion-details-count'),
    suggestionError: $('#suggestion-error'),
    suggestionSubmit: $('#suggestion-submit'),

    previewSection: $('#preview'),
    meterOverall: $('#meter-overall'),
    meterCount: $('#meter-count'),
    meterNote: $('#meter-note'),
    ratingForm: $('#rating-form'),
    ratingError: $('#rating-error'),
    ratingSubmit: $('#rating-submit'),
    rateFoot: $('#rate-foot'),
    pricing: $('#pricing'),
  };

  const RATING_DIMENSIONS = ['idea', 'experience', 'expectation', 'excitement'];
  const STAR_PATH =
    'M10 1.6l2.47 5.06 5.53.78-4.02 3.9.97 5.5L10 14.24l-4.95 2.6.97-5.5L2 7.44l5.53-.78L10 1.6Z';

  const WAITLIST_COPY = {
    join: {
      eyebrow: 'Founding families',
      title: 'Save your seat at the table.',
      copy: "Enter your email and we'll send a confirmation link. Once confirmed, you're on the waitlist and can help shape what we build next.",
      small:
        "No spam, ever. You'll get one confirmation email now and one launch announcement when Famiara is ready. Unsubscribe anytime.",
      successCopy: 'Click it to confirm your email and save your spot.',
    },
    auth: {
      eyebrow: 'One quick step',
      title: "First, let's confirm it's you.",
      copy: "Enter your email and we'll send a quick confirmation link. New here? The same link saves your spot on the waitlist — then we'll bring you right back to what you were doing.",
      small: "No spam, ever. You'll only hear from us when it matters.",
      successCopy: 'Click it to confirm and pick up where you left off.',
    },
  };

  function emptyRatingSummary() {
    return {
      count: 0,
      averages: { idea: 0, experience: 0, expectation: 0, excitement: 0 },
      overall: 0,
    };
  }

  function normalizeSummary(summary) {
    const fallback = emptyRatingSummary();
    if (!summary || typeof summary !== 'object') return fallback;
    const averages = summary.averages || {};
    return {
      count: Number(summary.count) || 0,
      averages: {
        idea: Number(averages.idea) || 0,
        experience: Number(averages.experience) || 0,
        expectation: Number(averages.expectation) || 0,
        excitement: Number(averages.excitement) || 0,
      },
      overall: Number(summary.overall) || 0,
    };
  }

  const state = {
    user: null,
    stats: { confirmedCount: 0, suggestionCount: 0, voteCount: 0 },
    suggestions: [],
    ratings: { available: true, summary: emptyRatingSummary(), mine: null },
    billing: 'monthly',
    loadFailed: false,
    waitlistIntent: 'join',
    lastWaitlistEmail: '',
    resendTimer: null,
    resendRemaining: 0,
    votingIds: new Set(),
    ratingSaving: false,
  };

  /* ---------- Helpers ---------- */

  async function api(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: 'same-origin',
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      const error = new Error('Network hiccup. Check your connection and try again.');
      error.status = 0;
      throw error;
    }

    if (response.status === 204) return null;

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const error = new Error((data && data.error) || 'Something went wrong. Please try again.');
      error.status = response.status;
      error.retryAfter = Number(response.headers.get('Retry-After')) || 0;
      throw error;
    }
    return data;
  }

  function showError(element, message) {
    element.textContent = message;
    element.hidden = false;
  }

  function hideError(element) {
    element.textContent = '';
    element.hidden = true;
  }

  function setSubmitLoading(button, loading, loadingText) {
    const label = button.querySelector('.btn-label');
    if (!label) return;
    if (!button.dataset.idleLabel) button.dataset.idleLabel = label.textContent;
    if (loading) {
      if (loadingText) label.textContent = loadingText;
      button.classList.add('is-loading');
      button.disabled = true;
    } else {
      label.textContent = button.dataset.idleLabel;
      button.classList.remove('is-loading');
      button.disabled = false;
    }
  }

  function toast(message, { tone = 'info', actionLabel, onAction, duration } = {}) {
    els.toastRegion.replaceChildren();

    const element = document.createElement('div');
    element.className = `toast${tone === 'error' ? ' is-error' : ''}`;
    element.setAttribute('role', tone === 'error' ? 'alert' : 'status');

    const text = document.createElement('span');
    text.className = 'toast-text';
    text.textContent = message;
    element.append(text);

    const remove = () => {
      element.classList.add('is-leaving');
      window.setTimeout(() => element.remove(), 230);
    };

    if (actionLabel && typeof onAction === 'function') {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'toast-action';
      action.textContent = actionLabel;
      action.addEventListener('click', () => {
        remove();
        onAction();
      });
      element.append(action);
    }

    els.toastRegion.append(element);
    window.setTimeout(remove, duration ?? (actionLabel ? 9000 : 5000));
  }

  function truncate(text, max) {
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  }

  /* ---------- Pending action (survives email verification redirect) ---------- */

  function savePendingAction(action) {
    try {
      window.localStorage.setItem(
        PENDING_KEY,
        JSON.stringify({ ...action, createdAt: Date.now() })
      );
    } catch {
      // Private browsing or blocked storage: the user can simply repeat the action.
    }
  }

  function readPendingAction() {
    try {
      const raw = window.localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      const action = JSON.parse(raw);
      if (!action || typeof action !== 'object' || Date.now() - Number(action.createdAt) > PENDING_TTL_MS) {
        window.localStorage.removeItem(PENDING_KEY);
        return null;
      }
      return action;
    } catch {
      return null;
    }
  }

  function clearPendingAction() {
    try {
      window.localStorage.removeItem(PENDING_KEY);
    } catch {
      // Nothing to clean up.
    }
  }

  /* ---------- Dialogs ---------- */

  function syncModalOpenClass() {
    const anyOpen = Boolean(document.querySelector('dialog[open]'));
    document.documentElement.classList.toggle('modal-open', anyOpen);
  }

  function openDialog(dialog) {
    if (!dialog.open) dialog.showModal();
    syncModalOpenClass();
  }

  function setupDialogs() {
    $$('dialog').forEach((dialog) => {
      dialog.addEventListener('close', syncModalOpenClass);
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    document.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-close-dialog]');
      if (closer) closer.closest('dialog')?.close();
    });
  }

  /* ---------- Rendering ---------- */

  function compareSuggestions(a, b) {
    return (
      b.votes - a.votes ||
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      a.id - b.id
    );
  }

  function upsertSuggestion(updated) {
    const index = state.suggestions.findIndex((item) => item.id === updated.id);
    if (index === -1) state.suggestions.push(updated);
    else state.suggestions[index] = updated;
    state.suggestions.sort(compareSuggestions);
  }

  function applyUser() {
    const signedIn = Boolean(state.user);
    els.memberChip.hidden = !signedIn;
    els.headerJoin.hidden = signedIn;
    els.footnoteJoin.hidden = signedIn;
    if (signedIn) {
      els.memberEmail.textContent = state.user.email;
      els.communityHint.textContent = `Voting as ${state.user.email}. One vote per idea — click again to remove it.`;
    } else {
      els.memberEmail.textContent = '';
      els.communityHint.textContent = 'Confirm your email to suggest ideas and vote.';
    }
    els.communityHint.classList.toggle('is-member', signedIn);
  }

  function renderStats() {
    const count = state.stats.confirmedCount || 0;
    els.socialProof.classList.toggle('has-members', count > 0);

    if (count === 0) {
      els.socialProofText.textContent = 'Be one of our first founding families.';
    } else if (state.user) {
      els.socialProofText.textContent =
        count === 1
          ? "You're confirmed and first in line."
          : `You're in — ${count} families are already in line.`;
    } else {
      els.socialProofText.textContent =
        count === 1
          ? 'Join 1 family already in line.'
          : `Join ${count} families already in line.`;
    }
  }

  function configureVoteButton(button, suggestion) {
    const count = suggestion.votes;
    button.dataset.voteId = String(suggestion.id);
    button.classList.toggle('is-voted', suggestion.hasVoted);
    button.setAttribute('aria-pressed', String(suggestion.hasVoted));
    button.setAttribute(
      'aria-label',
      `${suggestion.hasVoted ? 'Remove your vote from' : 'Vote for'} “${suggestion.title}”. ${count} ${
        count === 1 ? 'vote' : 'votes'
      }.`
    );
    $('.vote-count', button).textContent = String(count);
    $('.vote-label', button).textContent = suggestion.hasVoted ? 'Voted' : 'Vote';
  }

  function buildTopCard(suggestion, index) {
    const fragment = els.topTemplate.content.cloneNode(true);
    const card = $('.idea-card', fragment);
    card.dataset.suggestionId = String(suggestion.id);
    card.classList.toggle('is-first', index === 0);

    $('.rank-number', card).textContent = String(index + 1);
    $('.idea-tag', card).textContent = suggestion.isTeam ? 'Team starting point' : 'Community idea';
    $('.idea-title', card).textContent = suggestion.title;
    $('.idea-details', card).textContent = suggestion.details;
    $('.author-avatar', card).textContent = (suggestion.authorName || 'F').trim().charAt(0).toUpperCase();
    $('.author-name', card).textContent = suggestion.authorName || 'Famiara member';
    configureVoteButton($('.vote-button', card), suggestion);
    return fragment;
  }

  function buildMoreRow(suggestion, index) {
    const fragment = els.moreTemplate.content.cloneNode(true);
    const row = $('.idea-row', fragment);
    row.dataset.suggestionId = String(suggestion.id);

    $('.idea-row-rank', row).textContent = `#${index + 4}`;
    $('.idea-tag', row).textContent = suggestion.isTeam ? 'Team starting point' : 'Community idea';
    $('.author-name', row).textContent = suggestion.authorName || 'Famiara member';
    $('.idea-row-title', row).textContent = suggestion.title;
    $('.idea-row-details', row).textContent = suggestion.details;
    configureVoteButton($('.vote-button', row), suggestion);
    return fragment;
  }

  function renderSuggestions() {
    const sorted = [...state.suggestions].sort(compareSuggestions);
    state.suggestions = sorted;

    const hasAny = sorted.length > 0;
    const top = sorted.slice(0, 3);
    const rest = sorted.slice(3);

    els.rankingHead.hidden = !hasAny;
    els.topIdeas.hidden = !hasAny;
    els.ideasEmpty.hidden = hasAny;

    if (!hasAny) {
      els.ideasEmptyText.textContent = state.loadFailed
        ? "We couldn't load the ideas just now. Please refresh the page to try again."
        : 'No ideas have been shared yet. Yours could be the first one.';
      els.topIdeas.replaceChildren();
      els.moreWrap.hidden = true;
      els.moreIdeas.replaceChildren();
      return;
    }

    els.topIdeas.dataset.count = String(top.length);
    els.topIdeas.replaceChildren(...top.map((suggestion, index) => buildTopCard(suggestion, index)));

    els.moreWrap.hidden = rest.length === 0;
    els.moreCount.textContent = `${rest.length} ${rest.length === 1 ? 'idea' : 'ideas'}`;
    els.moreIdeas.replaceChildren(...rest.map((suggestion, index) => buildMoreRow(suggestion, index)));
  }

  function renderAll() {
    applyUser();
    renderStats();
    renderSuggestions();
    renderRatings();
  }

  function highlightSuggestionCard(id, { scroll = 'center', focusVote = false } = {}) {
    window.requestAnimationFrame(() => {
      const card = document.querySelector(`[data-suggestion-id="${id}"]`);
      if (!card) return;

      card.classList.add('is-new');
      if (scroll) {
        card.scrollIntoView({
          behavior: reduceMotion.matches ? 'auto' : 'smooth',
          block: scroll,
        });
      }
      if (focusVote) {
        const voteButton = $('.vote-button', card);
        voteButton?.focus({ preventScroll: true });
      }
      window.setTimeout(() => card.classList.remove('is-new'), 2400);
    });
  }

  /* ---------- Data loading ---------- */

  async function loadBootstrap() {
    try {
      const data = await api('/api/bootstrap');
      state.user = data.user ?? null;
      state.stats = data.stats ?? state.stats;
      state.suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
      state.ratings = {
        available: data.ratings?.available ?? true,
        summary: normalizeSummary(data.ratings?.summary),
        mine: data.ratings?.mine ?? null,
      };
      state.loadFailed = false;
      setRatingDraft(state.ratings.mine || {});
      renderAll();
    } catch {
      if (state.suggestions.length === 0) {
        state.loadFailed = true;
        renderAll();
      }
    }
  }

  function clearUserState() {
    state.user = null;
    state.ratings.mine = null;
    state.suggestions = state.suggestions.map((suggestion) =>
      suggestion.hasVoted ? { ...suggestion, hasVoted: false } : suggestion
    );
    setRatingDraft({});
    applyUser();
    renderSuggestions();
    renderRatings();
  }

  /* ---------- Waitlist flow ---------- */

  function stopResendCooldown() {
    if (state.resendTimer) window.clearInterval(state.resendTimer);
    state.resendTimer = null;
    state.resendRemaining = 0;
  }

  function resetResendButton() {
    stopResendCooldown();
    els.resendButton.disabled = false;
    els.resendButton.textContent = 'Resend email';
  }

  function startResendCooldown(seconds) {
    stopResendCooldown();
    state.resendRemaining = Math.max(1, Math.ceil(seconds || RESEND_SECONDS));
    els.resendButton.disabled = true;
    els.resendButton.textContent = `Resend in ${state.resendRemaining}s`;

    state.resendTimer = window.setInterval(() => {
      state.resendRemaining -= 1;
      if (state.resendRemaining <= 0) {
        stopResendCooldown();
        els.resendButton.disabled = false;
        els.resendButton.textContent = 'Resend email';
      } else {
        els.resendButton.textContent = `Resend in ${state.resendRemaining}s`;
      }
    }, 1000);
  }

  function resetWaitlistToForm() {
    const copy = WAITLIST_COPY[state.waitlistIntent] || WAITLIST_COPY.join;
    els.waitlistForm.reset();
    els.waitlistEmail.removeAttribute('aria-invalid');
    hideError(els.waitlistError);
    hideError(els.waitlistSuccessError);
    setSubmitLoading(els.waitlistSubmit, false);
    resetResendButton();
    els.devLinkBox.hidden = true;
    els.devVerifyLink.removeAttribute('href');

    els.waitlistEyebrow.textContent = copy.eyebrow;
    els.waitlistTitle.textContent = copy.title;
    els.waitlistCopy.textContent = copy.copy;
    els.waitlistSmall.textContent = copy.small;

    els.waitlistFormStep.hidden = false;
    els.waitlistSuccess.hidden = true;
  }

  function openWaitlistDialog({ intent = 'join' } = {}) {
    state.waitlistIntent = intent === 'auth' ? 'auth' : 'join';
    resetWaitlistToForm();
    openDialog(els.waitlistDialog);
    window.setTimeout(() => {
      if (els.waitlistDialog.open) els.waitlistEmail.focus({ preventScroll: true });
    }, 60);
  }

  function showWaitlistSuccess(data) {
    const copy = WAITLIST_COPY[state.waitlistIntent] || WAITLIST_COPY.join;

    els.waitlistFormStep.hidden = true;
    els.waitlistSuccess.hidden = false;

    const strong = document.createElement('strong');
    strong.textContent = state.lastWaitlistEmail;
    els.waitlistSuccessCopy.replaceChildren(
      document.createTextNode('We sent a confirmation link to '),
      strong,
      document.createTextNode(`. ${copy.successCopy}`)
    );

    hideError(els.waitlistSuccessError);

    if (data && data.devVerifyUrl) {
      els.devLinkBox.hidden = false;
      els.devVerifyLink.href = data.devVerifyUrl;
      els.waitlistSuccessHint.textContent =
        'Preview mode is on, so no real email was sent. Use the button above to confirm and continue.';
    } else {
      els.devLinkBox.hidden = true;
      els.devVerifyLink.removeAttribute('href');
      els.waitlistSuccessHint.textContent =
        "Can't find it? Check your spam or promotions folder. The link is valid for 24 hours.";
    }

    startResendCooldown(RESEND_SECONDS);

    els.waitlistSuccessTitle.setAttribute('tabindex', '-1');
    els.waitlistSuccessTitle.focus({ preventScroll: true });
  }

  async function requestWaitlistEmail(email, { isResend = false } = {}) {
    if (isResend) {
      hideError(els.waitlistSuccessError);
      els.resendButton.disabled = true;
      els.resendButton.textContent = 'Sending…';
    } else {
      hideError(els.waitlistError);
      setSubmitLoading(els.waitlistSubmit, true, 'Sending link…');
    }

    try {
      const data = await api('/api/waitlist', { method: 'POST', body: { email } });
      state.lastWaitlistEmail = data.email || email;
      showWaitlistSuccess(data);
    } catch (error) {
      if (isResend) {
        showError(els.waitlistSuccessError, error.message);
        if (error.status === 429) {
          startResendCooldown(error.retryAfter || RESEND_SECONDS);
        } else {
          els.resendButton.disabled = false;
          els.resendButton.textContent = 'Resend email';
        }
      } else {
        showError(els.waitlistError, error.message);
      }
    } finally {
      if (!isResend) setSubmitLoading(els.waitlistSubmit, false);
    }
  }

  function setupWaitlistFlow() {
    els.waitlistForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideError(els.waitlistError);

      const email = els.waitlistEmail.value.trim();
      if (!EMAIL_RE.test(email)) {
        els.waitlistEmail.setAttribute('aria-invalid', 'true');
        showError(els.waitlistError, 'Please enter a valid email address, like you@example.com.');
        els.waitlistEmail.focus();
        return;
      }

      els.waitlistEmail.removeAttribute('aria-invalid');
      await requestWaitlistEmail(email);
    });

    els.waitlistEmail.addEventListener('input', () => {
      els.waitlistEmail.removeAttribute('aria-invalid');
      hideError(els.waitlistError);
    });

    els.resendButton.addEventListener('click', async () => {
      if (!state.lastWaitlistEmail || els.resendButton.disabled) return;
      await requestWaitlistEmail(state.lastWaitlistEmail, { isResend: true });
    });

    els.changeEmailButton.addEventListener('click', () => {
      resetWaitlistToForm();
      els.waitlistEmail.focus({ preventScroll: true });
    });
  }

  /* ---------- Suggestions + voting ---------- */

  function updateSuggestionCounters() {
    els.suggestionTitleCount.textContent = `${els.suggestionTitle.value.length} / 80`;
    els.suggestionDetailsCount.textContent = `${els.suggestionDetails.value.length} / 500`;
  }

  function resetSuggestionForm() {
    els.suggestionForm.reset();
    els.suggestionTitle.removeAttribute('aria-invalid');
    els.suggestionDetails.removeAttribute('aria-invalid');
    els.suggestionName.removeAttribute('aria-invalid');
    hideError(els.suggestionError);
    updateSuggestionCounters();
    setSubmitLoading(els.suggestionSubmit, false);
  }

  function openSuggestionDialog() {
    resetSuggestionForm();
    openDialog(els.suggestionDialog);
    window.setTimeout(() => {
      if (els.suggestionDialog.open) els.suggestionTitle.focus({ preventScroll: true });
    }, 60);
  }

  function startSuggestionFlow() {
    if (!state.user) {
      savePendingAction({ type: 'suggest' });
      openWaitlistDialog({ intent: 'auth' });
      return;
    }
    openSuggestionDialog();
  }

  async function handleVote(id) {
    if (!Number.isSafeInteger(id)) return;

    if (!state.user) {
      savePendingAction({ type: 'vote', suggestionId: id });
      openWaitlistDialog({ intent: 'auth' });
      return;
    }

    if (state.votingIds.has(id)) return;
    state.votingIds.add(id);

    const oldIndex = state.suggestions.findIndex((item) => item.id === id);
    const hadFocus = document.activeElement?.classList.contains('vote-button');
    $$(`.vote-button[data-vote-id="${id}"]`).forEach((button) => {
      button.disabled = true;
    });

    try {
      const data = await api(`/api/suggestions/${id}/vote`, { method: 'POST' });
      upsertSuggestion(data.suggestion);
      state.stats = data.stats;
      renderStats();
      renderSuggestions();

      const newIndex = state.suggestions.findIndex((item) => item.id === id);
      const moved = newIndex !== oldIndex;
      highlightSuggestionCard(id, {
        scroll: moved ? 'center' : null,
        focusVote: hadFocus,
      });

      toast(
        data.suggestion.hasVoted
          ? `Vote counted for “${truncate(data.suggestion.title, 44)}”.`
          : 'Your vote was removed.'
      );
    } catch (error) {
      if (error.status === 401) {
        clearUserState();
        savePendingAction({ type: 'vote', suggestionId: id });
        openWaitlistDialog({ intent: 'auth' });
      } else {
        toast(error.message, { tone: 'error' });
      }
    } finally {
      state.votingIds.delete(id);
      $$(`.vote-button[data-vote-id="${id}"]`).forEach((button) => {
        button.disabled = false;
      });
    }
  }

  function setupSuggestionsFlow() {
    els.suggestButton.addEventListener('click', startSuggestionFlow);

    [els.suggestionTitle, els.suggestionDetails].forEach((input) => {
      input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        hideError(els.suggestionError);
        updateSuggestionCounters();
      });
    });
    els.suggestionName.addEventListener('input', () => {
      els.suggestionName.removeAttribute('aria-invalid');
      hideError(els.suggestionError);
    });

    els.suggestionForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideError(els.suggestionError);

      const title = els.suggestionTitle.value.trim();
      const details = els.suggestionDetails.value.trim();
      const displayName = els.suggestionName.value.trim();

      let firstInvalid = null;
      els.suggestionTitle.removeAttribute('aria-invalid');
      els.suggestionDetails.removeAttribute('aria-invalid');
      els.suggestionName.removeAttribute('aria-invalid');
      let problem = '';

      if (title.length < 4) {
        els.suggestionTitle.setAttribute('aria-invalid', 'true');
        firstInvalid = els.suggestionTitle;
        problem = 'Give your idea a short title of at least 4 characters.';
      }
      if (details.length < 10) {
        els.suggestionDetails.setAttribute('aria-invalid', 'true');
        firstInvalid = firstInvalid || els.suggestionDetails;
        problem = problem || 'Add a little more detail — at least 10 characters helps voters understand.';
      }
      if (displayName && displayName.length < 2) {
        els.suggestionName.setAttribute('aria-invalid', 'true');
        firstInvalid = firstInvalid || els.suggestionName;
        problem = problem || 'Your display name needs at least 2 characters, or leave it blank.';
      }

      if (problem) {
        showError(els.suggestionError, problem);
        firstInvalid?.focus();
        return;
      }

      setSubmitLoading(els.suggestionSubmit, true, 'Sharing…');

      try {
        const data = await api('/api/suggestions', {
          method: 'POST',
          body: { title, details, displayName },
        });

        upsertSuggestion(data.suggestion);
        state.stats = data.stats;
        state.loadFailed = false;
        els.suggestionDialog.close();
        renderStats();
        renderSuggestions();
        highlightSuggestionCard(data.suggestion.id, { scroll: 'center' });
        toast('Your idea is live. Every vote helps it climb.');
      } catch (error) {
        if (error.status === 401) {
          els.suggestionDialog.close();
          clearUserState();
          savePendingAction({ type: 'suggest' });
          openWaitlistDialog({ intent: 'auth' });
        } else {
          showError(els.suggestionError, error.message);
          setSubmitLoading(els.suggestionSubmit, false);
        }
      }
    });

    const onIdeasClick = (event) => {
      const button = event.target.closest('.vote-button');
      if (!button) return;
      event.preventDefault();
      handleVote(Number(button.dataset.voteId));
    };

    els.topIdeas.addEventListener('click', onIdeasClick);
    els.moreIdeas.addEventListener('click', onIdeasClick);
  }

  async function runPendingAction() {
    const action = readPendingAction();
    if (!action) return false;
    clearPendingAction();

    if (action.type === 'vote' && Number.isSafeInteger(Number(action.suggestionId))) {
      const id = Number(action.suggestionId);
      try {
        const data = await api(`/api/suggestions/${id}/vote`, { method: 'POST' });
        upsertSuggestion(data.suggestion);
        state.stats = data.stats;
        renderStats();
        renderSuggestions();
        highlightSuggestionCard(id, { scroll: 'center' });
        toast(
          data.suggestion.hasVoted
            ? 'Email confirmed and your vote is counted.'
            : 'Email confirmed. Your vote was updated.'
        );
      } catch (error) {
        toast(error.message, { tone: 'error' });
      }
      return true;
    }

    if (action.type === 'suggest') {
      window.setTimeout(() => openSuggestionDialog(), 350);
      return true;
    }

    if (action.type === 'rate' && action.ratings && typeof action.ratings === 'object') {
      const values = {};
      for (const dimension of RATING_DIMENSIONS) {
        const value = Number(action.ratings[dimension]);
        if (!Number.isInteger(value) || value < 1 || value > 5) return false;
        values[dimension] = value;
      }
      setRatingDraft(values);
      window.setTimeout(() => saveRatings(values, { fromPending: true }), 250);
      return true;
    }

    return false;
  }

  /* ---------- Preview meter (ratings) ---------- */

  function buildRatingStars() {
    RATING_DIMENSIONS.forEach((dimension) => {
      const group = $(`[data-stars="${dimension}"]`);
      if (!group) return;

      for (let value = 5; value >= 1; value -= 1) {
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `rate-${dimension}`;
        input.id = `rate-${dimension}-${value}`;
        input.value = String(value);
        input.dataset.dimension = dimension;

        const label = document.createElement('label');
        label.htmlFor = input.id;
        label.title = `${value} out of 5`;
        label.setAttribute('aria-label', `${value} out of 5`);

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 20 20');
        svg.setAttribute('aria-hidden', 'true');
        const star = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        star.setAttribute('d', STAR_PATH);
        svg.append(star);

        label.append(svg);
        group.append(input, label);
      }
    });
  }

  function readRatingDraft() {
    const values = {};
    RATING_DIMENSIONS.forEach((dimension) => {
      const checked = $(`input[name="rate-${dimension}"]:checked`, els.ratingForm);
      values[dimension] = checked ? Number(checked.value) : 0;
    });
    return values;
  }

  function syncRatingBadge(dimension) {
    const checked = $(`input[name="rate-${dimension}"]:checked`, els.ratingForm);
    const badge = $(`[data-rate-value="${dimension}"]`, els.ratingForm);
    if (!badge) return;
    const value = checked ? Number(checked.value) : 0;
    badge.textContent = value ? `${value} / 5` : 'Not rated';
    badge.classList.toggle('is-set', value > 0);
  }

  function setRatingDraft(values = {}) {
    RATING_DIMENSIONS.forEach((dimension) => {
      const value = Number(values[dimension]) || 0;
      $$(`input[name="rate-${dimension}"]`, els.ratingForm).forEach((input) => {
        input.checked = Number(input.value) === value && value > 0;
      });
      syncRatingBadge(dimension);
    });
  }

  function renderRatings() {
    const { available, summary, mine } = state.ratings;
    const { count, averages, overall } = summary;
    const hasVotes = available && count > 0;

    els.meterOverall.textContent = hasVotes ? overall.toFixed(1) : '—';
    els.meterCount.textContent = `${count} ${count === 1 ? 'rating' : 'ratings'}`;

    RATING_DIMENSIONS.forEach((dimension) => {
      const score = $(`[data-score="${dimension}"]`, els.previewSection);
      const fill = $(`[data-fill="${dimension}"]`, els.previewSection);
      if (score) score.textContent = hasVotes ? averages[dimension].toFixed(1) : '—';
      if (fill) fill.style.width = hasVotes ? `${((averages[dimension] / 5) * 100).toFixed(1)}%` : '0%';
    });

    if (!available) {
      els.meterNote.textContent = 'The preview meter is switching on. Check back in a moment.';
    } else if (count === 0) {
      els.meterNote.textContent = 'No ratings yet — be the first to score the preview.';
    } else {
      els.meterNote.textContent = 'Live average across the community, updated the moment someone saves.';
    }

    const signedIn = Boolean(state.user);
    els.rateFoot.classList.toggle('is-member', signedIn && available);

    if (!available) {
      els.rateFoot.textContent =
        'Ratings open in a moment — the preview meter is still being switched on.';
    } else if (signedIn && mine) {
      els.rateFoot.textContent = `Saved for ${state.user.email}. Change a score and save again to update the live meter.`;
    } else if (signedIn) {
      els.rateFoot.textContent = `Signed in as ${state.user.email}. Your scores join the community average.`;
    } else {
      els.rateFoot.textContent =
        "Pick your scores now — you'll confirm your email once when you save.";
    }
  }

  async function saveRatings(values, { fromPending = false } = {}) {
    if (state.ratingSaving) return;
    state.ratingSaving = true;
    setSubmitLoading(els.ratingSubmit, true, 'Saving…');

    try {
      const data = await api('/api/ratings', { method: 'POST', body: values });
      state.ratings = {
        available: true,
        summary: normalizeSummary(data.summary),
        mine: data.rating ?? values,
      };
      setRatingDraft(state.ratings.mine);
      renderRatings();
      toast(
        fromPending
          ? 'Email confirmed and your ratings are saved.'
          : 'Your ratings are saved. Thank you for helping shape Famiara.'
      );
      if (fromPending) {
        els.previewSection.scrollIntoView({
          behavior: reduceMotion.matches ? 'auto' : 'smooth',
          block: 'center',
        });
      }
    } catch (error) {
      if (error.status === 401) {
        clearUserState();
        setRatingDraft(values);
        savePendingAction({ type: 'rate', ratings: values });
        openWaitlistDialog({ intent: 'auth' });
      } else if (fromPending) {
        toast(error.message, { tone: 'error' });
      } else {
        showError(els.ratingError, error.message);
      }
    } finally {
      state.ratingSaving = false;
      setSubmitLoading(els.ratingSubmit, false);
    }
  }

  function setupRatingsFlow() {
    buildRatingStars();

    els.ratingForm.addEventListener('change', (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'radio') return;
      hideError(els.ratingError);
      syncRatingBadge(input.dataset.dimension);
    });

    els.ratingForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      hideError(els.ratingError);

      const values = readRatingDraft();
      const missing = RATING_DIMENSIONS.filter((dimension) => !values[dimension]);
      if (missing.length > 0) {
        showError(els.ratingError, 'Pick a score from 1 to 5 for each of the four areas.');
        const firstInput = $(`input[name="rate-${missing[0]}"]`, els.ratingForm);
        firstInput?.focus();
        return;
      }

      if (!state.user) {
        savePendingAction({ type: 'rate', ratings: values });
        openWaitlistDialog({ intent: 'auth' });
        return;
      }

      await saveRatings(values);
    });
  }

  /* ---------- Pricing preview ---------- */

  function setupPricingToggle() {
    const options = $$('.billing-option', els.pricing);
    const priced = $$('[data-monthly][data-yearly]', els.pricing);

    options.forEach((option) => {
      option.addEventListener('click', () => {
        const billing = option.dataset.billing === 'yearly' ? 'yearly' : 'monthly';
        state.billing = billing;

        options.forEach((other) => {
          const active = other === option;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', String(active));
        });

        priced.forEach((element) => {
          element.textContent = element.dataset[billing];
        });
      });
    });
  }

  /* ---------- Sign out ---------- */

  function setupSignOut() {
    els.signoutButton.addEventListener('click', async () => {
      els.signoutButton.disabled = true;
      try {
        await api('/api/auth/signout', { method: 'POST' });
        clearUserState();
        renderStats();
        toast("You're signed out. Your ideas and votes are saved.");
      } catch (error) {
        toast(error.message, { tone: 'error' });
      } finally {
        els.signoutButton.disabled = false;
      }
    });
  }

  /* ---------- Open waitlist triggers ---------- */

  function setupJoinTriggers() {
    document.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-open-waitlist]');
      if (!trigger) return;

      if (state.user) {
        toast(`You're already on the list as ${state.user.email}.`);
        return;
      }
      openWaitlistDialog({ intent: 'join' });
    });
  }

  /* ---------- Returning from email links ---------- */

  async function handleReturnParams() {
    const params = new URLSearchParams(window.location.search);
    const verified = params.get('verified');
    const unsubscribed = params.get('unsubscribed');
    if (verified === null && unsubscribed === null) return;

    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${window.location.hash}`
    );

    if (verified === '1') {
      const handled = await runPendingAction();
      if (!handled) {
        toast("You're on the list — your email is confirmed. We'll write when Famiara launches.");
      }
    } else if (verified === '0') {
      toast('That confirmation link is invalid or has expired. Get a fresh one and try again.', {
        tone: 'error',
        actionLabel: 'New link',
        onAction: () => openWaitlistDialog({ intent: 'join' }),
        duration: 10000,
      });
    }

    if (unsubscribed === '1') {
      toast("You're unsubscribed from launch updates. Your ideas and votes are still here.");
    } else if (unsubscribed === '0') {
      toast("That unsubscribe link didn't match anything.", { tone: 'error' });
    }
  }

  /* ---------- Page polish ---------- */

  function initReveal() {
    const items = $$('.reveal');
    if (!('IntersectionObserver' in window) || reduceMotion.matches) {
      items.forEach((item) => item.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries, instance) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            instance.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -6% 0px' }
    );
    items.forEach((item) => observer.observe(item));
  }

  function initHeader() {
    const update = () => els.header.classList.toggle('is-scrolled', window.scrollY > 12);
    window.addEventListener('scroll', update, { passive: true });
    update();
  }

  async function init() {
    els.year.textContent = String(new Date().getFullYear());

    setupDialogs();
    setupWaitlistFlow();
    setupSuggestionsFlow();
    setupRatingsFlow();
    setupPricingToggle();
    setupSignOut();
    setupJoinTriggers();
    initReveal();
    initHeader();

    await loadBootstrap();
    await handleReturnParams();
  }

  init();
})();
