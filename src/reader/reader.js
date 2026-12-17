(function startReader(createViewer) {
  'use strict';
  var root = document.documentElement;
  var settingsKey = root.dataset.settings;
  var THEME_KEY = settingsKey + '-theme';
  var SCALE_KEY = settingsKey + '-scale';
  var ANSWERS_KEY = root.dataset.answerKey;
  var CONTENTS_KEY = settingsKey + '-contents';
  var SCALES = [80, 90, 100, 110, 120, 135, 150];

  root.setAttribute('data-reader', '');

  function $(selector, scope) {
    return (scope || document).querySelector(selector);
  }

  function $all(selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }

  // Cross-document links belong to the optional library shell. A standalone file must stay
  // portable when its neighboring pages are absent, so remove those links from its layout until
  // the library controller verifies and enables them in its reader frame.
  $all('a[data-chapter]').forEach(function (link) { link.hidden = true; });

  function save(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch (e) {
      /* Storage can be unavailable for file:// pages; the choice then lasts for this visit. */
    }
  }

  function saved(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function announce(text) {
    var status = $('[data-status]');
    if (status) status.textContent = text;
  }

  // Interface labels are English in every document.
  if (!/^en\b/i.test(root.lang)) {
    $all('button, summary, .skip, .pop-title, .pop-meta, .figure-pan-hint').forEach(function (el) {
      el.lang = 'en';
    });
  }

  // Changes to what is shown ---------------------------------------------------------------------

  var reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  // Cross-fade a change where the browser can and the reader accepts motion.
  function smoothly(change) {
    if (!document.startViewTransition || reducedMotion.matches) return change();
    var transition = document.startViewTransition(change);
    // A second change skips the first animation; both changes still apply.
    transition.ready.catch(function () {});
  }

  // Lay out again around the line being read, so showing, hiding or resizing things above it never
  // moves the reader to another place.
  var readingBlocks = '.doc :is(h2, h3, h4, p, li, .math, .code, .figure, .table-scroll)';
  function keepPlace(change) {
    if (window.scrollY <= 0) {
      change();
      return measure();
    }
    var line = readingLine();
    var blocks = $all(readingBlocks);
    var at = blocks.findIndex(function (el) {
      return el.getBoundingClientRect().bottom > line;
    });
    var anchor = blocks[at];
    var top = anchor ? anchor.getBoundingClientRect().top : 0;
    root.style.overflowAnchor = 'none';
    change();
    measure();
    if (anchor) {
      if (!isShown(anchor)) {
        // The line itself is now hidden: go to the heading it was folded under, or to what follows.
        var body = anchor.closest('.section[hidden]');
        anchor = body ? body.previousElementSibling : blocks.slice(at).find(isShown);
        top = line;
      }
      if (anchor) window.scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: 'instant' });
    }
    lastY = window.scrollY;
    requestAnimationFrame(function () {
      root.style.overflowAnchor = '';
    });
  }

  function readingLine() {
    return (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + 8;
  }

  function isShown(el) {
    return el.getClientRects().length > 0 && !el.closest('.section[hidden], details:not([open]) > .reveal-content');
  }

  // Theme: Dark unless the reader chose Light, or Auto to follow the system ----------------------

  var systemDark = matchMedia('(prefers-color-scheme: dark)');

  function applyTheme(pref, persist) {
    var theme = pref === 'auto' ? (systemDark.matches ? 'dark' : 'light') : pref;
    root.setAttribute('data-theme-pref', pref);
    root.setAttribute('data-theme', theme);
    $all('[data-theme-choice]').forEach(function (input) {
      input.checked = input.value === pref;
    });
    var switcher = $('[data-switch-theme]');
    var label = 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme';
    switcher.title = label;
    switcher.setAttribute('aria-label', label);
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', meta.getAttribute('data-' + theme));
    if (persist) {
      save(THEME_KEY, pref);
      announce('Theme: ' + pref);
    }
  }

  systemDark.addEventListener('change', function () {
    if (root.getAttribute('data-theme-pref') === 'auto') applyTheme('auto', false);
  });

  // Text size ------------------------------------------------------------------------------------

  function currentScale() {
    var s = Math.round(parseFloat(getComputedStyle(root).getPropertyValue('--scale')) * 100);
    return s >= SCALES[0] && s <= SCALES[SCALES.length - 1] ? s : 100;
  }

  function showScale(scale) {
    root.style.setProperty('--scale', String(scale / 100));
    var readout = $('[data-scale-readout]');
    if (readout) {
      readout.textContent = scale + '%';
      readout.setAttribute('aria-label', 'Reset text size, now ' + scale + '%');
    }
    var down = $('[data-scale="down"]');
    var up = $('[data-scale="up"]');
    if (down) down.disabled = scale <= SCALES[0];
    if (up) up.disabled = scale >= SCALES[SCALES.length - 1];
  }

  function stepScale(direction) {
    var now = currentScale();
    if (direction === 'reset') return 100;
    var next = now;
    for (var i = 0; i < SCALES.length; i++) {
      if (direction === 'up' && SCALES[i] > now) {
        next = SCALES[i];
        break;
      }
      if (direction === 'down' && SCALES[i] < now) next = SCALES[i];
    }
    return next;
  }

  // Blocks that still overflow after reflow pan on their own and become keyboard-reachable ------

  var PANNABLE = '.math, .code-body, .table-scroll, .figure-frame, .doc :not(.math) > .katex';
  var LABELS = { math: 'Equation', katex: 'Equation', 'code-body': 'Code', 'table-scroll': 'Table', 'figure-frame': 'Figure' };
  // An equation only slightly too wide is set up to 12% smaller to fit; beyond that it pans and
  // offers the inspector.
  var MIN_FIT = 0.88;

  function inspectorOf(el) {
    var next = el.nextElementSibling;
    return next && next.classList.contains('math-inspect') ? next : null;
  }

  function markOverflow() {
    var blocks = $all(PANNABLE).filter(function (el) {
      return !el.closest('.section[hidden]');
    });
    // Undo every earlier fit, then measure every block: alternating would lay the page out each time.
    blocks.forEach(function (el) {
      var tex = el.querySelector(':scope > .katex[style]');
      if (tex) tex.style.fontSize = '';
      var inspect = inspectorOf(el);
      if (inspect) inspect.hidden = true;
    });
    var wide = new Set(blocks.filter(function (el) {
      return el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1;
    }));
    blocks.forEach(function (el) {
      var over = wide.has(el);
      var tex = over && el.classList.contains('math') ? el.querySelector(':scope > .katex') : null;
      var inspect = inspectorOf(el);
      if (over && tex) {
        var cs = getComputedStyle(el);
        var pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        var base = parseFloat(getComputedStyle(tex).fontSize);
        var size = base;
        // KaTeX does not scale perfectly linearly (borders, rounding), so approach the fit in steps.
        for (var i = 0; i < 4 && over; i++) {
          size *= ((el.clientWidth - pad) / (el.scrollWidth - pad)) * 0.99;
          if (size < base * MIN_FIT) break;
          tex.style.fontSize = size + 'px';
          over = el.scrollWidth > el.clientWidth + 1;
        }
        if (over) tex.style.fontSize = '';
      }
      if (over && tex && viewer.available) {
        if (!inspect) {
          inspect = $('[data-inspect-template]').content.firstElementChild.cloneNode(true);
          if (!/^en\b/i.test(root.lang)) inspect.lang = 'en';
          el.parentNode.insertBefore(inspect, el.nextSibling);
        }
        inspect.hidden = false;
      }
      if (el.classList.contains('table-scroll')) {
        var key = el.querySelector('tr > :first-child');
        el.toggleAttribute('data-pin', !!(over && key && key.offsetWidth <= el.clientWidth * 0.4));
      }
      if (over === el.hasAttribute('data-overflow')) return;
      if (over) {
        var kind = Object.keys(LABELS).find(function (k) {
          return el.classList.contains(k);
        });
        el.setAttribute('data-overflow', '');
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'region');
        el.setAttribute('aria-label', LABELS[kind] + ', scroll sideways to see all of it');
      } else {
        el.removeAttribute('data-overflow');
        el.removeAttribute('tabindex');
        el.removeAttribute('role');
        el.removeAttribute('aria-label');
      }
    });
  }

  function measure() {
    markOverflow();
    indexHeadings();
    var pop = $('.pop:popover-open');
    if (pop) positionPopover(pop);
    if (viewer.open) viewer.refit();
    onScroll();
  }

  var pending = false;
  function relayout() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      measure();
    });
  }

  // Copy -----------------------------------------------------------------------------------------

  function copy(button) {
    var code = button.closest('.code').querySelector('pre code');
    var text = code ? code.textContent : '';
    var label = button.querySelector('[data-copy-label]') || button;
    function done() {
      announce('Code copied');
      label.textContent = 'Copied';
      button.setAttribute('data-copied', '');
      setTimeout(function () {
        label.textContent = 'Copy';
        button.removeAttribute('data-copied');
      }, 1600);
    }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {
        // Local file viewers may block both clipboard APIs.
      } finally {
        area.remove();
        button.focus({ preventScroll: true });
      }
      if (copied) return done();
      var range = document.createRange();
      range.selectNodeContents(code);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      label.textContent = 'Selected';
      announce('Clipboard unavailable. Code selected. Use the Copy command.');
      setTimeout(function () { label.textContent = 'Copy'; }, 2500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  var viewer = createViewer ? createViewer($, $all) : {};

  // Answers: the reader may hide answers and solutions to test themselves -----------------------

  var answersButton = $('[data-answers-toggle]');
  var reveals = $all('details.reveal');
  reveals.forEach(function (details) {
    details.addEventListener('toggle', relayout);
  });

  // Each multiple-choice question with a marked answer gets its own reveal button.
  $all('.choices[data-answer]').forEach(function (list) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'reveal-choice';
    b.setAttribute('data-reveal-choice', '');
    b.textContent = 'Show answer';
    list.parentNode.insertBefore(b, list.nextSibling);
  });

  function showAnswers(hidden, persist) {
    if (hidden) root.setAttribute('data-answers', 'hidden');
    else root.removeAttribute('data-answers');
    reveals.forEach(function (d) {
      d.open = !hidden;
    });
    $all('.choices[data-shown]').forEach(function (l) {
      l.removeAttribute('data-shown');
    });
    if (answersButton) {
      answersButton.setAttribute('aria-pressed', String(hidden));
      answersButton.title = hidden ? 'Answers are hidden. Select to show them.' : 'Hide answers to test yourself';
    }
    if (persist) {
      save(ANSWERS_KEY, hidden ? 'hidden' : 'shown');
      announce(hidden ? 'Answers hidden' : 'Answers shown');
    }
    relayout();
  }

  // Sections: each folds under its heading ------------------------------------------------------

  var sectionToggles = $all('[data-section-toggle]');
  var foldAll = $('[data-fold-all]');

  function isFolded(toggle) {
    return toggle.getAttribute('aria-expanded') === 'false';
  }

  // A folded section stays findable: the browser's own search can open it (see beforematch).
  function fold(toggle, folded) {
    var body = document.getElementById(toggle.getAttribute('aria-controls'));
    toggle.setAttribute('aria-expanded', String(!folded));
    toggle.title = folded ? 'Expand section' : 'Collapse section';
    if (folded) body.setAttribute('hidden', 'until-found');
    else body.removeAttribute('hidden');
  }

  function updateFoldAll() {
    // The collapsed page height cannot measure a position in the full document.
    var paused = sectionToggles.some(isFolded);
    progress.hidden = paused;
    percent.title = paused ? 'Expand all sections to see reading progress' : '';
    var all = sectionToggles.every(isFolded);
    var label = all ? 'Expand all sections' : 'Collapse all sections';
    foldAll.toggleAttribute('data-folded', all);
    foldAll.setAttribute('aria-label', label);
    foldAll.title = label;
  }

  function unfoldAround(target) {
    if (!target) return false;
    var body = target.matches('.section-head > h2')
      ? target.parentElement.nextElementSibling
      : target.closest('.section[hidden]');
    if (!body || !body.hasAttribute('hidden')) return false;
    fold($('[data-section-toggle]', body.previousElementSibling), false);
    updateFoldAll();
    measure();
    return true;
  }

  document.addEventListener('beforematch', function (event) {
    unfoldAround(event.target);
  });

  function hashTarget() {
    try {
      return document.getElementById(decodeURIComponent(location.hash.slice(1)));
    } catch (e) {
      return null;
    }
  }

  window.addEventListener('hashchange', function () {
    var target = hashTarget();
    if (unfoldAround(target)) target.scrollIntoView({ block: 'start' });
  });

  // Printing always includes every answer; the print styles include every section.
  window.addEventListener('beforeprint', function () {
    root.setAttribute('data-printing', '');
    reveals.forEach(function (d) {
      if (!d.hasAttribute('data-print-was')) d.setAttribute('data-print-was', d.open ? 'open' : '');
      d.open = true;
    });
  });
  window.addEventListener('afterprint', function () {
    root.removeAttribute('data-printing');
    reveals.forEach(function (d) {
      if (!d.hasAttribute('data-print-was')) return;
      d.open = d.getAttribute('data-print-was') === 'open';
      d.removeAttribute('data-print-was');
    });
  });

  // Running head and popovers ------------------------------------------------------------------

  var bar = $('.bar');
  var barTitle = $('[data-bar-title]');
  var progress = $('[data-progress]');
  var lastY = window.scrollY;

  var toc = $('#contents');
  var links = new Map($all('.toc-list a').map(function (link) {
    return [decodeURIComponent(link.getAttribute('href').slice(1)), link];
  }));
  var activeLink = null;
  var percent = $('[data-percent]');

  // Every heading in page order, with the section it belongs to and its entry in the contents.
  var section = null;
  var headings = $all('.doc :is(h2, h3)[id]').map(function (el) {
    var entry = { el: el, link: links.get(el.id), section: section };
    if (el.localName === 'h2') entry.section = section = entry;
    return entry;
  });
  var shownHeadings = [];

  function indexHeadings() {
    shownHeadings = headings.filter(function (entry) {
      return isShown(entry.el);
    });
  }

  // Heading positions change with text size and media. Read only log2(n) live positions per frame.
  function currentHeading(atEnd) {
    if (atEnd) {
      // Several short sections can share the same final scroll position.
      var focused = shownHeadings.find(function (entry) { return entry.el === document.activeElement; });
      var rect = focused && focused.el.getBoundingClientRect();
      if (rect && rect.top >= 0 && rect.bottom <= innerHeight) return focused;
      return shownHeadings[shownHeadings.length - 1];
    }
    var line = readingLine();
    var low = 0;
    var high = shownHeadings.length;
    while (low < high) {
      var mid = (low + high) >>> 1;
      if (shownHeadings[mid].el.getBoundingClientRect().top <= line) low = mid + 1;
      else high = mid;
    }
    return shownHeadings[low - 1];
  }

  // The contents open the branch being read and close it afterwards. A branch the reader opened or
  // closed stays as they left it.
  var followed = null;
  function followBranch(link) {
    var toggle = link && $('[data-toc-toggle]', link.parentNode);
    if (toggle === followed) return;
    if (followed && !followed.hasAttribute('data-chosen') && !followed.closest('li').contains(document.activeElement)) {
      followed.setAttribute('aria-expanded', 'false');
    }
    followed = toggle;
    if (toggle && !toggle.hasAttribute('data-chosen')) toggle.setAttribute('aria-expanded', 'true');
  }

  function showActiveLink() {
    if (!activeLink || toc.hasAttribute('data-filtering') || toc.hasAttribute('popover') || toc.contains(document.activeElement)) return;
    var offset = activeLink.getBoundingClientRect().top - toc.getBoundingClientRect().top;
    if (offset < 50 || offset + activeLink.offsetHeight > toc.clientHeight) {
      toc.scrollTop += offset - toc.clientHeight / 2;
    }
  }

  function markHeading(entry) {
    var link = entry && entry.link;
    if (activeLink === link) return;
    if (activeLink) activeLink.removeAttribute('aria-current');
    activeLink = link;
    if (!toc) return;
    followBranch(entry && entry.section && entry.section.link);
    if (!link) return;
    link.setAttribute('aria-current', 'true');
    showActiveLink();
  }

  // Popovers open below the bar, on the side of the control that opens them.
  function positionPopover(pop) {
    var edge = bar.getBoundingClientRect();
    var opener = $('[popovertarget="' + pop.id + '"]').getBoundingClientRect();
    var atLeft = opener.left + opener.right < edge.left + edge.right;
    pop.style.setProperty('--pop-top', Math.max(8, edge.bottom + 8) + 'px');
    pop.style.setProperty('--pop-left', atLeft ? Math.max(8, edge.left) + 'px' : 'auto');
    pop.style.setProperty('--pop-right', atLeft ? 'auto' : Math.max(8, root.clientWidth - edge.right) + 'px');
  }

  $all('.pop[popover]').forEach(function (pop) {
    var invoker = $('[popovertarget="' + pop.id + '"]');
    pop.addEventListener('beforetoggle', function (e) {
      if (e.newState !== 'open') return;
      positionPopover(pop);
    });
    pop.addEventListener('toggle', function (e) {
      var open = e.newState === 'open';
      if (invoker) invoker.setAttribute('aria-expanded', String(open));
      if (!open) return;
      var first = $('a[aria-current]', pop) || $('a, input:checked, button', pop);
      if (first) {
        first.focus({ preventScroll: true });
        if (first.scrollIntoView) first.scrollIntoView({ block: 'nearest' });
      }
    });
  });

  if (toc) {
    var find = $('[data-find]', toc);
    var sections = $all('.toc-list > li', toc);
    function filterSections() {
      var query = find.value.trim().toLowerCase();
      toc.toggleAttribute('data-filtering', Boolean(query));
      var count = 0;
      sections.forEach(function (row) {
        var parentMatches = $('a', row).textContent.toLowerCase().includes(query);
        var found = parentMatches;
        $all('.toc-branch li', row).forEach(function (child) {
          child.hidden = !parentMatches && !child.textContent.toLowerCase().includes(query);
          if (!child.hidden) found = true;
        });
        row.hidden = !found;
        if (found) count++;
      });
      $('.toc-empty', toc).hidden = count > 0;
      toc.scrollTop = 0;
    }
    find.addEventListener('input', filterSections);
    find.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && find.value) {
        event.preventDefault();
        find.value = '';
        filterSections();
      } else if (event.key === 'Enter' && find.value.trim()) {
        var match = $all('a', toc).find(function (a) {
          return !a.closest('[hidden]') && a.textContent.toLowerCase().includes(find.value.trim().toLowerCase());
        });
        if (match) {
          find.value = '';
          filterSections();
          match.click();
        }
      }
    });

    // One list serves both layouts: docked beside the sheet on wide screens, where the reader can
    // put it away, and a popover on the others.
    var wide = matchMedia('(min-width: 85rem)');
    var trigger = $('[data-contents]');
    var docked = saved(CONTENTS_KEY) !== 'hidden';
    function placeContents() {
      var beside = wide.matches && docked;
      var focused = toc.contains(document.activeElement);
      if (toc.matches(':popover-open')) toc.hidePopover();
      root.toggleAttribute('data-index', beside);
      toc.hidden = wide.matches && !docked;
      if (wide.matches) toc.removeAttribute('popover');
      else toc.setAttribute('popover', 'auto');
      trigger.setAttribute('aria-expanded', String(beside));
      trigger.title = wide.matches ? (docked ? 'Hide contents' : 'Show contents') : '';
      if (focused && !beside) trigger.focus({ preventScroll: true });
    }
    wide.addEventListener('change', function () {
      keepPlace(placeContents);
    });
    placeContents();

    // The sheet slides to its new place instead of jumping there.
    trigger.addEventListener('click', function () {
      if (!wide.matches) return;
      var moving = [bar, $('.sheet')];
      var centre = function (el) {
        var rect = el.getBoundingClientRect();
        return (rect.left + rect.right) / 2;
      };
      var before = moving.map(centre);
      docked = !docked;
      save(CONTENTS_KEY, docked ? 'shown' : 'hidden');
      keepPlace(placeContents);
      showActiveLink();
      announce(docked ? 'Contents shown' : 'Contents hidden');
      if (reducedMotion.matches) return;
      var timing = { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
      moving.forEach(function (el, i) {
        el.animate({ translate: [before[i] - centre(el) + 'px', '0px'] }, timing);
      });
      if (docked) toc.animate({ opacity: [0, 1] }, timing);
    });

    toc.addEventListener('transitionend', function (event) {
      if (event.target.classList.contains('toc-branch')) showActiveLink();
    });
    // Keep a block, not a pixel offset. A reference may be read at another text size.
    var returnButton = $('[data-return]');
    var origin;
    returnButton.addEventListener('click', function () {
      if (!origin) return;
      if (!isShown(origin.block)) unfoldAround(origin.block);
      var block = isShown(origin.block) ? origin.block : origin.block.closest('details') || $('.doc');
      if (!block.hasAttribute('tabindex')) block.tabIndex = -1;
      block.focus({ preventScroll: true });
      var offset = block === origin.block ? origin.fraction * block.getBoundingClientRect().height : 0;
      window.scrollBy({ top: block.getBoundingClientRect().top + offset - readingLine(), behavior: 'instant' });
      try { history.replaceState(null, '', origin.url); } catch (e) { /* Local viewer. */ }
      returnButton.hidden = true;
      origin = null;
      lastY = window.scrollY;
      bar.removeAttribute('data-away');
    });
    window.addEventListener('popstate', function () {
      origin = null;
      returnButton.hidden = true;
    });

    toc.addEventListener('click', function (e) {
      var link = e.target.closest && e.target.closest('a');
      if (!link) return;
      e.preventDefault();
      var id = decodeURIComponent(link.getAttribute('href').slice(1));
      var target = document.getElementById(id);
      if (toc.matches(':popover-open')) toc.hidePopover();
      if (!target) return;
      if (window.scrollY > 0) {
        var line = readingLine();
        var block = $all(readingBlocks).find(function (el) {
          return el.getBoundingClientRect().bottom > line && isShown(el);
        });
        if (block) {
          var rect = block.getBoundingClientRect();
          var distance = line - rect.top;
          origin = { block: block, url: location.href, fraction: distance / (rect.height || 1) };
          returnButton.hidden = false;
        }
      }
      unfoldAround(target);
      // A relative fragment can resolve against an embedding document's URL.
      // If history is read-only, keep the jump local without firing popstate.
      try {
        history.pushState(null, '', location.href.split('#')[0] + '#' + encodeURIComponent(id));
      } catch { /* Focus and scroll still provide in-page navigation. */ }
      target.setAttribute('tabindex', '-1');
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
      onScroll();
    });
  }

  var scrolling = false;
  function onScroll() {
    if (scrolling) return;
    scrolling = true;
    requestAnimationFrame(function () {
      scrolling = false;
      var y = window.scrollY;
      var popOpen = !!$('.pop:popover-open');
      var max = root.scrollHeight - window.innerHeight;
      var ratio = max > 0 ? Math.max(0, Math.min(1, y / max)) : 1;
      var current = currentHeading(max > 0 && y >= max - 1);
      if (bar && !popOpen) {
        if (y > lastY + 4 && y > 240) bar.setAttribute('data-away', '');
        else if (y < lastY - 4 || y <= 240) bar.removeAttribute('data-away');
      }
      lastY = y;
      if (progress) progress.style.setProperty('--progress', ratio.toFixed(4));
      var label = progress.hidden ? '—' : Math.round(ratio * 100) + '%';
      if (percent && percent.textContent !== label) percent.textContent = label;
      markHeading(current);
      if (barTitle) {
        var sec = current && current.section && current.section.el;
        var text = sec ? sec.getAttribute('data-section-title') || sec.textContent : barTitle.getAttribute('data-collection');
        if (barTitle.textContent !== text) barTitle.textContent = text;
      }
    });
  }

  // Wiring ---------------------------------------------------------------------------------------

  applyTheme(root.getAttribute('data-theme-pref'), false);
  showScale(currentScale());
  if (root.getAttribute('data-answers') === 'hidden') showAnswers(true, false);
  else if (answersButton) answersButton.title = 'Hide answers to test yourself';

  document.addEventListener('change', function (event) {
    var input = event.target;
    if (input.hasAttribute && input.hasAttribute('data-theme-choice')) smoothly(function () { applyTheme(input.value, true); });
  });

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;
    var button = target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-expand') && viewer.openFigure) {
      viewer.openFigure(button.closest('.figure'), button);
    } else if (button.hasAttribute('data-inspect-math') && viewer.openMath) {
      viewer.openMath(button.previousElementSibling, button);
    } else if (button.hasAttribute('data-switch-theme')) {
      smoothly(function () { applyTheme(root.dataset.theme === 'light' ? 'dark' : 'light', true); });
    } else if (button.hasAttribute('data-scale')) {
      var next = stepScale(button.getAttribute('data-scale'));
      keepPlace(function () { showScale(next); });
      save(SCALE_KEY, next);
      announce('Text size ' + next + '%');
    } else if (button.hasAttribute('data-copy')) {
      copy(button);
    } else if (button.hasAttribute('data-answers-toggle')) {
      keepPlace(function () { showAnswers(root.getAttribute('data-answers') !== 'hidden', true); });
    } else if (button.hasAttribute('data-section-toggle')) {
      smoothly(function () {
        fold(button, !isFolded(button));
        updateFoldAll();
        measure();
      });
    } else if (button === foldAll) {
      var folding = !sectionToggles.every(isFolded);
      smoothly(function () {
        keepPlace(function () {
          sectionToggles.forEach(function (toggle) { fold(toggle, folding); });
          updateFoldAll();
        });
      });
      announce(folding ? 'All sections collapsed' : 'All sections expanded');
    } else if (button.hasAttribute('data-toc-toggle')) {
      button.setAttribute('data-chosen', '');
      button.setAttribute('aria-expanded', String(isFolded(button)));
    } else if (button.hasAttribute('data-reveal-choice')) {
      var list = button.previousElementSibling;
      list.setAttribute('data-shown', '');
      var correct = $('.choice-correct', list);
      announce(correct ? 'Answer: ' + correct.textContent.trim() : 'Answer shown');
      list.setAttribute('tabindex', '-1');
      list.focus();
    }
  });

  window.addEventListener('resize', relayout);
  window.addEventListener('scroll', onScroll, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout);
  measure();
})
