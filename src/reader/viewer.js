function createViewer($, $all) {
  'use strict';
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
    canvas.setAttribute('data-kind', figure.dataset.kind);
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
}
