(function startReader(createViewer) {
  'use strict';
  var root = document.documentElement;
  var settingsKey = root.dataset.settings;
  var THEME_KEY = settingsKey + '-theme';
  var SCALE_KEY = settingsKey + '-scale';
  var ANSWERS_KEY = settingsKey + '-answers';
  var SCALES = [80, 90, 100, 110, 120, 135, 150];

  root.setAttribute('data-reader', '');

  function $(selector, scope) {
    return (scope || document).querySelector(selector);
  }

  function $all(selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }

  function save(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
    } catch (e) {
      /* Storage can be unavailable for file:// pages; the choice then lasts for this visit. */
    }
  }

  function announce(text) {
    var status = $('[data-status]');
    if (status) status.textContent = text;
  }

  // Theme: Auto follows the system; Light and Dark are kept across visits ----------------------

  var systemDark = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

  function applyTheme(pref, persist) {
    if (pref !== 'light' && pref !== 'dark') pref = 'auto';
    var theme = pref === 'auto' ? (systemDark && systemDark.matches ? 'dark' : 'light') : pref;
    root.setAttribute('data-theme-pref', pref);
    root.setAttribute('data-theme', theme);
    $all('[data-theme-choice]').forEach(function (input) {
      input.checked = input.value === pref;
    });
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', meta.getAttribute('data-' + theme));
    if (persist) {
      save(THEME_KEY, pref === 'auto' ? null : pref);
      announce('Theme: ' + pref);
    }
  }

  if (systemDark) {
    var onSystem = function () {
      if (root.getAttribute('data-theme-pref') === 'auto') applyTheme('auto', false);
    };
    if (systemDark.addEventListener) systemDark.addEventListener('change', onSystem);
    else if (systemDark.addListener) systemDark.addListener(onSystem);
  }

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
  var INSPECT_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function markOverflow() {
    $all(PANNABLE).forEach(function (el) {
      var tex = el.classList.contains('math') ? el.querySelector(':scope > .katex') : null;
      var inspect = tex && el.nextElementSibling && el.nextElementSibling.classList.contains('math-inspect') ? el.nextElementSibling : null;
      if (tex) tex.style.fontSize = '';
      if (inspect) inspect.hidden = true;
      var over = el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1;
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
          inspect = document.createElement('button');
          inspect.type = 'button';
          inspect.className = 'math-inspect';
          inspect.setAttribute('data-inspect-math', '');
          inspect.setAttribute('aria-haspopup', 'dialog');
          inspect.innerHTML = INSPECT_ICON + '<span>Inspect equation</span>';
          el.parentNode.insertBefore(inspect, el.nextSibling);
        }
        inspect.hidden = false;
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

  var pending = false;
  function relayout() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      markOverflow();
      indexSections();
      var pop = $('.pop:popover-open');
      if (pop) positionPopover(pop);
      if (viewer.open) viewer.refit();
      onScroll();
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
      try {
        if (document.execCommand('copy')) done();
      } finally {
        document.body.removeChild(area);
      }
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

  // Printing always includes every answer.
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
  var sections = $all('.doc h2[id]');
  var lastY = window.scrollY;

  var toc = $('#contents');
  var links = toc ? $all('.toc-list > li > a', toc) : [];
  var activeLink = null;
  var percent = $('[data-percent]');
  var visibleSections = [];

  function indexSections() {
    visibleSections = sections.map(function (heading, index) {
      return { heading: heading, link: links[index] };
    }).filter(function (item) {
      return item.heading.getClientRects().length;
    });
  }

  // Section positions change with text size and media. Read only log2(n) live positions per frame.
  function currentSection(atEnd) {
    if (atEnd) {
      // Several short sections can share the same final scroll position.
      var focused = document.activeElement;
      if (focused && focused.matches('.doc h2[id]:focus')) {
        var rect = focused.getBoundingClientRect();
        if (rect.top >= 0 && rect.bottom <= innerHeight) {
          return visibleSections.find(function (item) { return item.heading === focused; });
        }
      }
      return visibleSections[visibleSections.length - 1];
    }
    var line = (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + 8;
    var low = 0;
    var high = visibleSections.length;
    while (low < high) {
      var mid = (low + high) >>> 1;
      if (visibleSections[mid].heading.getBoundingClientRect().top <= line) low = mid + 1;
      else high = mid;
    }
    return visibleSections[low - 1];
  }

  function markSection(item) {
    var link = item && item.link;
    if (activeLink === link) return;
    if (activeLink) activeLink.removeAttribute('aria-current');
    activeLink = link;
    if (!link) return;
    link.setAttribute('aria-current', 'true');
    if (!toc.hasAttribute('popover') && !toc.contains(document.activeElement)) {
      var offset = link.getBoundingClientRect().top - toc.getBoundingClientRect().top;
      if (offset < 50 || offset + link.offsetHeight > toc.clientHeight) {
        toc.scrollTop += offset - toc.clientHeight / 2;
      }
    }
  }

  // Popovers open below the bar, aligned with its right edge.
  function positionPopover(pop) {
    var r = bar.getBoundingClientRect();
    pop.style.setProperty('--pop-top', Math.max(8, r.bottom + 8) + 'px');
    pop.style.setProperty('--pop-right', Math.max(8, root.clientWidth - r.right) + 'px');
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
    // Reuse one navigation landmark and one set of links in both layouts.
    var wide = matchMedia('(min-width: 85rem)');
    var trigger = $('[data-contents]');
    function placeContents() {
      var focused = toc.contains(document.activeElement);
      if (toc.matches(':popover-open')) toc.hidePopover();
      root.toggleAttribute('data-index', wide.matches);
      if (wide.matches) {
        toc.removeAttribute('popover');
        if (document.activeElement === trigger) (activeLink || links[0]).focus();
      } else {
        toc.setAttribute('popover', 'auto');
        if (focused) trigger.focus({ preventScroll: true });
      }
      relayout();
    }
    wide.addEventListener('change', placeContents);
    placeContents();
    toc.addEventListener('click', function (e) {
      var link = e.target.closest && e.target.closest('a');
      if (!link) return;
      e.preventDefault();
      var id = decodeURIComponent(link.getAttribute('href').slice(1));
      var target = document.getElementById(id);
      if (toc.matches(':popover-open')) toc.hidePopover();
      if (!target) return;
      try {
        history.pushState(null, '', '#' + encodeURIComponent(id));
      } catch {
        location.hash = id;
      }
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
      var current = currentSection(max > 0 && y >= max - 1);
      if (bar && !popOpen) {
        if (y > lastY + 4 && y > 240) bar.setAttribute('data-away', '');
        else if (y < lastY - 4 || y <= 240) bar.removeAttribute('data-away');
      }
      lastY = y;
      if (progress) progress.style.setProperty('--progress', ratio.toFixed(4));
      var label = Math.round(ratio * 100) + '%';
      if (percent && percent.textContent !== label) percent.textContent = label;
      markSection(current);
      if (barTitle) {
        var sec = current && current.heading;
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
    if (input.hasAttribute && input.hasAttribute('data-theme-choice')) applyTheme(input.value, true);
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
    } else if (button.hasAttribute('data-scale')) {
      var next = stepScale(button.getAttribute('data-scale'));
      showScale(next);
      save(SCALE_KEY, next);
      announce('Text size ' + next + '%');
      relayout();
    } else if (button.hasAttribute('data-copy')) {
      copy(button);
    } else if (button.hasAttribute('data-answers-toggle')) {
      showAnswers(root.getAttribute('data-answers') !== 'hidden', true);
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
  markOverflow();
  indexSections();
  onScroll();
})
