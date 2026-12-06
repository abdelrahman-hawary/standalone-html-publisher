(function () {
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

  // Viewer: figures and equations, with pan and zoom by pointer, wheel, pinch, keyboard or buttons

  var viewer = (function () {
    var dialog = $('.viewer');
    var api = { open: false, available: false, refit: function () {} };
    if (!dialog || typeof dialog.showModal !== 'function') {
      $all('.expand-figure').forEach(function (b) {
        b.hidden = true;
      });
      return api;
    }
    api.available = true;
    var stage = $('.viewer-stage', dialog);
    var canvas = $('.viewer-canvas', dialog);
    var title = $('.viewer-title', dialog);
    var readout = $('[data-zoom-readout]', dialog);
    var panButtons = $all('[data-pan]', dialog);
    var zoomOut = $('[data-zoom="out"]', dialog);
    var zoomIn = $('[data-zoom="in"]', dialog);
    var fitButton = $('[data-zoom="fit"]', dialog);
    var trigger = null;
    var w = 1;
    var h = 1;
    var scale = 1;
    var fit = 1;
    var natural = 1;
    var x = 0;
    var y = 0;
    var kind = 'svg';
    var pointers = new Map();

    function limit() {
      return Math.max(fit * 8, kind === 'img' ? 2 : 4);
    }

    function available(button, canAct) {
      button.setAttribute('aria-disabled', String(!canAct));
    }

    function draw() {
      var sw = stage.clientWidth;
      var sh = stage.clientHeight;
      var cw = w * scale;
      var ch = h * scale;
      // Keep the content in view: centred when smaller than the stage; when larger, panning stops
      // a small inset past each edge, so the reader can see where the content ends.
      var inset = 16;
      x = cw <= sw ? (sw - cw) / 2 : Math.min(inset, Math.max(sw - cw - inset, x));
      y = ch <= sh ? (sh - ch) / 2 : Math.min(inset, Math.max(sh - ch - inset, y));
      // Size, not a CSS scale, so vector figures are laid out again and stay sharp; equations
      // change their font size for the same reason.
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
      if (kind === 'math') canvas.style.fontSize = 16 * scale + 'px';
      canvas.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      stage.toggleAttribute('data-pannable', cw > sw + 1 || ch > sh + 1);
      dialog.toggleAttribute('data-pannable', cw > sw + 1 || ch > sh + 1);
      var directions = {
        left: cw > sw + 1 && x < inset - 1,
        right: cw > sw + 1 && x > sw - cw - inset + 1,
        up: ch > sh + 1 && y < inset - 1,
        down: ch > sh + 1 && y > sh - ch - inset + 1
      };
      panButtons.forEach(function (button) {
        available(button, directions[button.dataset.pan]);
      });
      available(zoomOut, scale > fit + 0.001);
      available(fitButton, Math.abs(scale - fit) > 0.001);
      available(zoomIn, scale < limit() - 0.001);
      if (readout) readout.textContent = Math.round((scale / natural) * 100) + '%';
    }

    function panBy(direction) {
      var step = 0.12 * Math.min(stage.clientWidth, stage.clientHeight);
      if (direction === 'left') x += step;
      else if (direction === 'right') x -= step;
      else if (direction === 'up') y += step;
      else y -= step;
      draw();
    }

    function zoomTo(next, cx, cy, dx, dy) {
      next = Math.max(fit, Math.min(limit(), next));
      if (cx === undefined) {
        cx = stage.clientWidth / 2;
        cy = stage.clientHeight / 2;
      }
      x = cx - ((cx - x) * next) / scale + (dx || 0);
      y = cy - ((cy - y) * next) / scale + (dy || 0);
      scale = next;
      draw();
    }

    function fitScale() {
      var pad = Math.min(72, stage.clientWidth * 0.1, stage.clientHeight * 0.1);
      return Math.min(
        Math.max(1, stage.clientWidth - pad) / w,
        Math.max(1, stage.clientHeight - pad) / h,
        kind === 'img' ? 1 : kind === 'math' ? 3 : Infinity
      );
    }

    function toFit() {
      fit = fitScale();
      scale = fit;
      draw();
    }

    function scopeGraphic(svg) {
      var nodes = [svg].concat($all('*', svg));
      var ids = Object.create(null);
      nodes.forEach(function (node) {
        if (!node.id) return;
        ids[node.id] = 'viewer-' + node.id;
        node.id = ids[node.id];
      });
      function references(value) {
        return value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, function (match, quote, id) {
          return ids[id] ? 'url(#' + ids[id] + ')' : match;
        });
      }
      nodes.forEach(function (node) {
        Array.prototype.forEach.call(node.attributes, function (attr) {
          if (attr.localName === 'href' && attr.value[0] === '#' && ids[attr.value.slice(1)]) {
            attr.value = '#' + ids[attr.value.slice(1)];
          } else if (attr.value.includes('url(')) {
            attr.value = references(attr.value);
          }
        });
        if (node.localName === 'style') {
          node.textContent = references(node.textContent.replace(/#((?:[\w-]|\\[.])+)/g, function (match, selector) {
            var id = selector.replace(/\\\./g, '.');
            return ids[id] ? '#' + CSS.escape(ids[id]) : match;
          }));
        }
      });
    }

    function show(from, heading) {
      title.textContent = heading;
      trigger = from;
      if (!dialog.open) dialog.showModal();
      api.open = true;
      toFit();
    }

    function openFigure(figure, from) {
      var graphic = figure.querySelector('.figure-frame > svg, .figure-frame > img');
      if (!graphic) return;
      var copyNode = graphic.cloneNode(true);
      kind = graphic.localName === 'img' ? 'img' : 'svg';
      canvas.removeAttribute('data-kind');
      canvas.style.fontSize = '';
      if (kind === 'svg') {
        w = graphic.viewBox.baseVal.width;
        h = graphic.viewBox.baseVal.height;
        copyNode.removeAttribute('aria-labelledby');
        scopeGraphic(copyNode);
      } else {
        w = graphic.naturalWidth || graphic.width;
        h = graphic.naturalHeight || graphic.height;
        copyNode.setAttribute('draggable', 'false');
      }
      natural = kind === 'img' ? 1 : graphic.getBoundingClientRect().width / w || 1;
      copyNode.setAttribute('aria-hidden', 'true');
      canvas.textContent = '';
      canvas.appendChild(copyNode);
      var caption = figure.querySelector('.figure-caption');
      var num = figure.querySelector('.fig-num');
      show(from, (num ? num.textContent + '  ' : '') + (caption ? caption.textContent : ''));
      var detail = kind === 'img' ? 0.8 : (parseFloat(figure.style.getPropertyValue('--fig-floor')) || 0) * 1.16 / w;
      if (detail > fit * 1.25) zoomTo(detail);
      stage.focus({ preventScroll: true });
    }

    function openMath(block, from) {
      var tex = block.querySelector(':scope > .katex');
      if (!tex) return;
      kind = 'math';
      canvas.setAttribute('data-kind', 'math');
      canvas.textContent = '';
      canvas.style.width = '';
      canvas.style.height = '';
      canvas.style.fontSize = '16px';
      var copyNode = tex.cloneNode(true);
      copyNode.style.fontSize = '';
      copyNode.setAttribute('aria-hidden', 'true');
      canvas.appendChild(copyNode);
      // Measure at 16px, once the dialog is open and laid out, with some breathing room; zoom
      // then scales the type.
      dialog.showModal();
      var box = copyNode.getBoundingClientRect();
      w = Math.ceil(box.width) + 48;
      h = Math.ceil(box.height) + 40;
      natural = parseFloat(getComputedStyle(tex).fontSize) / 16 || 1;
      show(from, 'Equation');
      // Fitting a long derivation can shrink it past reading size: open it at its size in the
      // text instead, from the start of its lines, and let the reader pan or zoom out.
      if (natural > fit * 1.25) zoomTo(natural, x, stage.clientHeight / 2);
      stage.focus({ preventScroll: true });
    }

    function close() {
      if (dialog.open) dialog.close();
    }

    dialog.addEventListener('close', function () {
      api.open = false;
      canvas.textContent = '';
      pointers.clear();
      if (trigger) trigger.focus();
      trigger = null;
    });

    dialog.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.getAttribute('aria-disabled') === 'true') return;
      if (b.hasAttribute('data-viewer-close')) close();
      var z = b.getAttribute('data-zoom');
      var direction = b.getAttribute('data-pan');
      if (direction) panBy(direction);
      if (z === 'in') zoomTo(scale * 1.4);
      else if (z === 'out') zoomTo(scale / 1.4);
      else if (z === 'fit') toFit();
    });

    stage.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var handled = true;
      if (e.key === '+' || e.key === '=') zoomTo(scale * 1.25);
      else if (e.key === '-' || e.key === '_') zoomTo(scale / 1.25);
      else if (e.key === '0') toFit();
      else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) panBy(e.key.slice(5).toLowerCase());
      else handled = false;
      if (handled) e.preventDefault();
    });

    stage.addEventListener(
      'wheel',
      function (e) {
        if (e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        var r = stage.getBoundingClientRect();
        zoomTo(scale * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false }
    );

    stage.addEventListener('dblclick', function (e) {
      var r = stage.getBoundingClientRect();
      if (scale > fit + 0.001) toFit();
      else zoomTo(scale * 2, e.clientX - r.left, e.clientY - r.top);
    });

    function position(e) {
      return { x: e.clientX, y: e.clientY };
    }

    function gesture() {
      if (pointers.size !== 2) return null;
      var pair = Array.from(pointers.values());
      return {
        x: (pair[0].x + pair[1].x) / 2,
        y: (pair[0].y + pair[1].y) / 2,
        distance: Math.max(1, Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y))
      };
    }

    stage.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || pointers.size >= 2) return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, position(e));
    });

    stage.addEventListener('pointermove', function (e) {
      var previous = pointers.get(e.pointerId);
      if (!previous) return;
      var before = gesture();
      pointers.set(e.pointerId, position(e));
      if (before) {
        var after = gesture();
        var r = stage.getBoundingClientRect();
        zoomTo(scale * after.distance / before.distance, before.x - r.left, before.y - r.top, after.x - before.x, after.y - before.y);
        return;
      }
      x += e.clientX - previous.x;
      y += e.clientY - previous.y;
      draw();
    });

    function release(e) {
      pointers.delete(e.pointerId);
    }
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    stage.addEventListener('lostpointercapture', release);

    api.openFigure = openFigure;
    api.openMath = openMath;
    api.refit = function () {
      var fitted = Math.abs(scale - fit) < 0.001;
      fit = fitScale();
      scale = fitted ? fit : Math.max(fit, Math.min(limit(), scale));
      draw();
    };
    return api;
  })();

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

  function currentSection() {
    // A heading is current once it reaches the reading line: just below the bar, and no lower than
    // where a contents link places it (the root scroll padding), so a jump names the section it opened.
    var line = Math.max((bar ? bar.getBoundingClientRect().bottom : 64) + 24,
      (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + 8);
    var found = null;
    for (var i = 0; i < sections.length; i++) {
      // A heading that is not rendered (in a closed dialog, for example) never names the section.
      if (!sections[i].getClientRects().length) continue;
      if (sections[i].getBoundingClientRect().top <= line) found = sections[i];
      else break;
    }
    return found;
  }

  // Popovers open below the bar, aligned with its right edge.
  $all('.pop[popover]').forEach(function (pop) {
    var invoker = $('[popovertarget="' + pop.id + '"]');
    pop.addEventListener('beforetoggle', function (e) {
      if (e.newState !== 'open') return;
      var r = (bar || invoker).getBoundingClientRect();
      pop.style.setProperty('--pop-top', Math.max(8, r.bottom + 8) + 'px');
      pop.style.setProperty('--pop-right', Math.max(8, document.documentElement.clientWidth - r.right) + 'px');
      if (pop.id === 'contents') {
        var current = currentSection();
        $all('a', pop).forEach(function (a) {
          if (current && a.getAttribute('href') === '#' + current.id) a.setAttribute('aria-current', 'true');
          else a.removeAttribute('aria-current');
        });
      }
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

  var toc = $('#contents');
  if (toc) {
    toc.addEventListener('click', function (e) {
      var link = e.target.closest && e.target.closest('a');
      if (!link) return;
      e.preventDefault();
      var id = decodeURIComponent(link.getAttribute('href').slice(1));
      var target = document.getElementById(id);
      toc.hidePopover();
      if (!target) return;
      history.pushState(null, '', '#' + encodeURIComponent(id));
      target.setAttribute('tabindex', '-1');
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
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
      if (bar && !popOpen) {
        if (y > lastY + 4 && y > 240) bar.setAttribute('data-away', '');
        else if (y < lastY - 4 || y <= 240) bar.removeAttribute('data-away');
      }
      lastY = y;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      if (progress) progress.parentNode.style.setProperty('--progress', max > 0 ? Math.min(1, y / max).toFixed(4) : '0');
      if (barTitle) {
        var sec = currentSection();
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
  onScroll();
})();
