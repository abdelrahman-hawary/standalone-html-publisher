(function () {
  'use strict';
  var root = document.documentElement;
  var settingsKey = root.dataset.settings;
  var THEME_KEY = settingsKey + '-theme';
  var SCALE_KEY = settingsKey + '-scale';
  var ANSWERS_KEY = settingsKey + '-answers';
  var MIN = 85;
  var MAX = 135;
  var STEP = 5;

  function $(selector, scope) {
    return (scope || document).querySelector(selector);
  }

  function $all(selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch (e) {
      /* Storage can be unavailable for file:// pages; the choice then lasts for this visit. */
    }
  }

  function announce(text) {
    var status = $('[data-status]');
    if (status) status.textContent = text;
  }

  // Reading settings ----------------------------------------------------------------------

  function currentScale() {
    var s = Math.round(parseFloat(getComputedStyle(root).getPropertyValue('--scale')) * 100);
    return s >= MIN && s <= MAX ? s : 100;
  }

  function showTheme(theme) {
    var toggle = $('[data-theme-toggle]');
    if (toggle) toggle.setAttribute('aria-pressed', String(theme === 'dark'));
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', meta.getAttribute('data-' + theme));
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
    if (down) down.disabled = scale <= MIN;
    if (up) up.disabled = scale >= MAX;
  }

  // Blocks that still overflow after reflow pan on their own and become keyboard-reachable.

  var PANNABLE = '.math, .code-body, .table-scroll, .figure-frame, .doc :not(.math) > .katex';
  var LABELS = { math: 'Equation', katex: 'Equation', 'code-body': 'Code', 'table-scroll': 'Table', 'figure-frame': 'Figure' };
  // An equation only slightly too wide is set up to 15% smaller to fit; beyond that it pans.
  var MIN_FIT = 0.85;

  function markOverflow() {
    $all(PANNABLE).forEach(function (el) {
      var tex = el.classList.contains('math') ? el.querySelector('.katex') : null;
      if (tex) tex.style.fontSize = '';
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
    });
  }

  // Copy -----------------------------------------------------------------------------------

  function copy(button) {
    var code = button.closest('.code').querySelector('pre code');
    var text = code ? code.textContent : '';
    function done() {
      announce('Code copied');
      button.textContent = 'Copied';
      button.setAttribute('data-copied', '');
      setTimeout(function () {
        button.textContent = 'Copy';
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

  // Figure viewer: pan and zoom with pointer, wheel, pinch, keyboard or buttons -------------------

  var viewer = (function () {
    var dialog = $('.viewer');
    var api = { open: false, refit: function () {} };
    if (!dialog || typeof dialog.showModal !== 'function') {
      $all('.expand-figure').forEach(function (b) {
        b.hidden = true;
      });
      return api;
    }
    var stage = $('.viewer-stage', dialog);
    var canvas = $('.viewer-canvas', dialog);
    var title = $('.viewer-title', dialog);
    var panButtons = $all('[data-pan]', dialog);
    var zoomOut = $('[data-zoom="out"]', dialog);
    var zoomIn = $('[data-zoom="in"]', dialog);
    var fitButton = $('[data-zoom="fit"]', dialog);
    var trigger = null;
    var w = 1;
    var h = 1;
    var scale = 1;
    var fit = 1;
    var x = 0;
    var y = 0;
    var raster = false;
    var pointers = new Map();

    function limit() {
      return Math.max(fit * 8, raster ? 2 : 4);
    }

    function available(button, canAct) {
      button.setAttribute('aria-disabled', String(!canAct));
    }

    function draw() {
      var sw = stage.clientWidth;
      var sh = stage.clientHeight;
      var cw = w * scale;
      var ch = h * scale;
      // Keep the figure in view: centred when smaller than the stage, edge-bounded when larger.
      x = cw <= sw ? (sw - cw) / 2 : Math.min(0, Math.max(sw - cw, x));
      y = ch <= sh ? (sh - ch) / 2 : Math.min(0, Math.max(sh - ch, y));
      // Size, not a CSS scale, so vector figures are re-laid out and stay sharp.
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
      canvas.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      stage.toggleAttribute('data-pannable', cw > sw + 1 || ch > sh + 1);
      var directions = {
        left: cw > sw + 1 && x < -1,
        right: cw > sw + 1 && x > sw - cw + 1,
        up: ch > sh + 1 && y < -1,
        down: ch > sh + 1 && y > sh - ch + 1
      };
      panButtons.forEach(function (button) {
        available(button, directions[button.dataset.pan]);
      });
      available(zoomOut, scale > fit + 0.001);
      available(fitButton, scale > fit + 0.001);
      available(zoomIn, scale < limit() - 0.001);
    }

    function panBy(direction) {
      var step = 0.1 * Math.min(stage.clientWidth, stage.clientHeight);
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
      var pad = Math.min(24, stage.clientWidth * 0.08, stage.clientHeight * 0.08);
      return Math.min(
        Math.max(1, stage.clientWidth - pad) / w,
        Math.max(1, stage.clientHeight - pad) / h,
        raster ? 1 : Infinity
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

    function open(figure, from) {
      var graphic = figure.querySelector('.figure-frame > svg, .figure-frame > img');
      if (!graphic) return;
      var copyNode = graphic.cloneNode(true);
      raster = graphic.localName === 'img';
      if (!raster) {
        w = graphic.viewBox.baseVal.width;
        h = graphic.viewBox.baseVal.height;
        copyNode.removeAttribute('aria-labelledby');
        scopeGraphic(copyNode);
      } else {
        w = graphic.naturalWidth || graphic.width;
        h = graphic.naturalHeight || graphic.height;
        copyNode.setAttribute('draggable', 'false');
      }
      copyNode.setAttribute('aria-hidden', 'true');
      canvas.textContent = '';
      canvas.appendChild(copyNode);
      var caption = figure.querySelector('.figure-caption');
      var num = figure.querySelector('.fig-num');
      title.textContent = (num ? num.textContent + '  ' : '') + (caption ? caption.textContent : '');
      trigger = from;
      dialog.showModal();
      api.open = true;
      toFit();
      var detail = raster ? 0.8 : (parseFloat(figure.style.getPropertyValue('--fig-floor')) || 0) * 1.16 / w;
      if (detail > fit * 1.25) zoomTo(detail);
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

    api.openFigure = open;
    api.refit = function () {
      var fitted = scale <= fit + 0.001;
      fit = fitScale();
      scale = fitted ? fit : Math.max(fit, Math.min(limit(), scale));
      draw();
    };
    return api;
  })();

  // Answers: the reader may hide answers and solutions to test themselves ---------------------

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
      answersButton.setAttribute('aria-label', hidden ? 'Show answers' : 'Hide answers');
      answersButton.title = hidden ? 'Show answers' : 'Hide answers to test yourself';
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

  // Contents -----------------------------------------------------------------------------------

  var toc = $('dialog.toc');
  var tocTrigger = null;
  var tocTarget = null;
  if (toc) {
    toc.addEventListener('click', function (e) {
      var link = e.target.closest && e.target.closest('a');
      if (link) {
        tocTarget = document.getElementById(decodeURIComponent(link.getAttribute('href').slice(1)));
        toc.close();
      } else if (e.target === toc || (e.target.closest && e.target.closest('[data-toc-close]'))) {
        toc.close();
      }
    });
    // After a jump, focus moves to the chosen section; otherwise it returns to the button.
    toc.addEventListener('close', function () {
      var target = tocTarget;
      tocTarget = null;
      setTimeout(function () {
        if (target) {
          target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        } else if (tocTrigger) {
          tocTrigger.focus();
        }
      }, 0);
    });
  }

  function openContents(from) {
    tocTrigger = from;
    var current = currentSection();
    $all('a', toc).forEach(function (a) {
      if (current && a.getAttribute('href') === '#' + current.id) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    toc.showModal();
    var active = $('a[aria-current]', toc) || $('a', toc);
    if (active) active.focus();
  }

  // Running head: shows the current section, slides away while reading down the page and
  // returns on the way up. Keyboard focus inside it keeps it in place (CSS :focus-within).

  var bar = $('.bar');
  var barTitle = $('[data-bar-title]');
  var sections = $all('.doc h2[id]');
  var lastY = window.scrollY;

  function currentSection() {
    var line = (bar ? bar.offsetHeight : 48) + 24;
    var found = null;
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].getBoundingClientRect().top <= line) found = sections[i];
      else break;
    }
    return found;
  }

  var scrolling = false;
  function onScroll() {
    if (scrolling) return;
    scrolling = true;
    requestAnimationFrame(function () {
      scrolling = false;
      var y = window.scrollY;
      if (bar) {
        if (y > lastY + 4 && y > 240) bar.setAttribute('data-away', '');
        else if (y < lastY - 4 || y <= 240) bar.removeAttribute('data-away');
      }
      lastY = y;
      if (barTitle) {
        var sec = currentSection();
        var text = sec ? sec.getAttribute('data-section-title') || sec.textContent : barTitle.getAttribute('data-collection');
        if (barTitle.textContent !== text) barTitle.textContent = text;
      }
    });
  }

  // Wiring -------------------------------------------------------------------------------------

  showTheme(root.getAttribute('data-theme'));
  showScale(currentScale());
  if (bar) {
    var updateBarOffset = function () {
      root.style.setProperty('--bar-offset', bar.offsetHeight + 'px');
    };
    updateBarOffset();
    new ResizeObserver(updateBarOffset).observe(bar);
  }
  if (root.getAttribute('data-answers') === 'hidden') showAnswers(true, false);

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;
    var button = target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-expand') && viewer.openFigure) {
      viewer.openFigure(button.closest('.figure'), button);
    } else if (button.hasAttribute('data-theme-toggle')) {
      var theme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', theme);
      showTheme(theme);
      save(THEME_KEY, theme);
    } else if (button.hasAttribute('data-scale')) {
      var action = button.getAttribute('data-scale');
      var next = action === 'reset' ? 100 : currentScale() + (action === 'up' ? STEP : -STEP);
      next = Math.max(MIN, Math.min(MAX, next));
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
    } else if (button.hasAttribute('data-contents') && toc) {
      openContents(button);
    }
  });

  window.addEventListener('resize', relayout);
  window.addEventListener('scroll', onScroll, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout);
  markOverflow();
})();
