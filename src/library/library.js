// Library-only controller. Lectures neither call this code nor look for neighboring files.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const clone = id => byId(id).content.firstElementChild.cloneNode(true);
  const root = document.documentElement;
  const editions = JSON.parse(byId('editions').textContent);
  const sizes = new Set(editions.map(([, size]) => size));
  const trusted = new Set(editions.map(([digest]) => digest));
  const query = byId('query');
  const catalog = byId('catalog');
  const status = byId('status');
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const themeKey = root.dataset.settings + '-theme';
  let courses = new Map();
  const chapters = new Map();
  let selected = '';
  let active, previous;
  let shelfTop = 0;

  function theme(value) {
    const light = value === 'light' || (value === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
    root.dataset.theme = light ? 'light' : 'dark';
    byId('theme').ariaLabel = light ? 'Use dark theme' : 'Use light theme';
  }
  try { theme(localStorage.getItem(themeKey)); } catch { theme('dark'); }
  byId('theme').onclick = () => {
    theme(root.dataset.theme === 'dark' ? 'light' : 'dark');
    try { localStorage.setItem(themeKey, root.dataset.theme); } catch { /* Session only. */ }
    for (const reader of [active, previous]) {
      reader?.frame.contentDocument.querySelector(`[data-theme-choice][value="${root.dataset.theme}"]`)?.click();
    }
  };

  async function inspect(file) {
    let bytes;
    try { bytes = await file.arrayBuffer(); } catch { return; }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (!trusted.has(digest)) return;
    // Keep the exact checked bytes for the session. A file moving or changing on disk
    // cannot introduce a broken resource or replace verified HTML after this point.
    const html = new TextDecoder().decode(bytes);
    // Do not parse embedded fonts, notices or the viewer when building the text index.
    const articleHTML = html.slice(html.indexOf('<article class="sheet"'), html.lastIndexOf('</article>') + 10);
    const page = new DOMParser().parseFromString(articleHTML, 'text/html');
    const text = selector => page.querySelector(selector)?.textContent.trim() || '';
    const code = text('.doc-code');
    const course = text('.doc-course span:last-child');
    let title = [text('.title-text'), text('.title-sub')].filter(Boolean).join(' — ');
    let label = text('.title-label');
    const prefix = title.match(/^((?:Lab|Lecture|Chapter|Practical|Sheet|Topic|Part|Unit|Module|Stage|Block|Appendix)(?: [0-9A-Za-z–]+)?) [—–] (.+)$/i);
    if (!label && prefix) {
      label = prefix[1];
      title = prefix[2];
    }
    const article = page.querySelector('article');
    article.querySelectorAll('button, svg, .katex-mathml').forEach(el => el.remove());
    return {
      code, course, title, label, digest, key: article.dataset.pageKey, body: new Blob([bytes], { type: 'text/html' }),
      search: normalize([code, course, title, label, article.textContent].join(' ')),
    };
  }

  // Repeated titles such as "Summary" need context in search results. Use only
  // selected, verified headings. If there's no distinct heading, use edition order.
  function distinguishTitles(docs) {
    const headings = new Map();
    const duplicates = new Map();
    for (const [index, item] of docs.entries()) {
      if (!headings.has(item.group)) headings.set(item.group, item.title);
      const key = normalize((item.label || 'Notes') + ' ' + item.title);
      if (!duplicates.has(key)) duplicates.set(key, []);
      duplicates.get(key).push({ item, number: index + 1, heading: headings.get(item.group) });
    }
    for (const matches of duplicates.values()) {
      if (matches.length === 1) continue;
      const counts = new Map();
      for (const { heading } of matches) counts.set(heading, (counts.get(heading) || 0) + 1);
      for (const { item, number, heading } of matches) {
        const context = heading !== item.title && counts.get(heading) === 1 ? heading : 'Document ' + number;
        item.title += ' — ' + context;
        item.search += ' ' + normalize(context);
      }
    }
  }

  async function load(files) {
    const candidates = files.filter(file => /\.html$/i.test(file.name) && sizes.has(file.size));
    const found = new Map();
    status.textContent = 'Opening library…';
    catalog.setAttribute('aria-busy', 'true');
    byId('workspace').inert = byId('welcome').inert = document.querySelector('.actions').inert = true;
    try {
      // Bound in-flight reads even for a directory with many unrelated files.
      for (let i = 0; i < candidates.length; i += 4) {
        const batch = await Promise.all(candidates.slice(i, i + 4).map(inspect));
        for (const item of batch) if (item) found.set(item.digest, item);
        status.textContent = 'Checking documents · ' + Math.min(i + 4, candidates.length) + ' / ' + candidates.length;
      }
      active?.frame.remove();
      previous?.frame.remove();
      active = previous = null;
      byId('resume').hidden = true;
      courses = new Map();
      chapters.clear();
      for (const [digest, , dark, light, group] of editions) {
        const item = found.get(digest);
        if (!item) continue;
        if (item.key) chapters.set(item.key, item);
        item.group = group;
        item.color = `light-dark(${light}, ${dark})`;
        if (!courses.has(item.code)) courses.set(item.code, []);
        courses.get(item.code).push(item);
        found.delete(digest);
      }
      for (const docs of courses.values()) distinguishTitles(docs);
      const available = courses.size > 0;
      byId('welcome').hidden = available;
      byId('workspace').hidden = byId('pick-files').hidden = !available;
      byId('change').hidden = !available || !folderSupport;
      status.textContent = available ? '' : 'No matching documents. Choose a folder or files from this edition.';
      byId('courses').replaceChildren();
      byId('results').replaceChildren();
      if (available) {
        buildCourses();
        chooseCourse(courses.size === 1 ? courses.keys().next().value : '');
      }
    } catch {
      status.textContent = 'Could not open the selection. Try selecting the published HTML files.';
    } finally {
      catalog.removeAttribute('aria-busy');
      byId('workspace').inert = byId('welcome').inert = document.querySelector('.actions').inert = false;
      if (courses.size) byId('heading').focus();
    }
  }

  function buildCourses() {
    const list = byId('courses');
    list.parentElement.hidden = courses.size < 2;
    byId('workspace').classList.toggle('single', courses.size === 1);
    if (courses.size < 2) return;
    const add = (code, title, count) => {
      const button = clone('course');
      button.dataset.code = code;
      button.setAttribute('aria-label', code ? code + ' · ' + title : title);
      if (code) {
        button.querySelector('.code').textContent = code;
        button.style.setProperty('--course', courses.get(code)[0].color);
      } else button.querySelector('.code').append(clone('all'));
      button.querySelector('.course-name').textContent = title;
      button.querySelector('.total').textContent = count;
      button.onclick = () => chooseCourse(code);
      list.append(button);
    };
    add('', 'All collections', Array.from(courses.values()).reduce((n, docs) => n + docs.length, 0));
    for (const [code, docs] of courses) add(code, docs[0].course, docs.length);
  }

  function chooseCourse(code) {
    selected = code;
    query.value = '';
    for (const button of byId('courses').children) {
      if (button.dataset.code === code) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    byId('heading').textContent = code ? courses.get(code)[0].course : 'All collections';
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    const results = document.createDocumentFragment();
    const terms = normalize(query.value).split(' ');
    let count = 0;
    for (const [code, docs] of courses) {
      if (selected && selected !== code) continue;
      const matches = docs.filter(item => terms.every(word => item.search.includes(word)));
      if (!matches.length) continue;
      const group = clone('group');
      group.style.setProperty('--course', docs[0].color);
      group.querySelector('span').textContent = code + ' · ' + docs[0].course;
      group.querySelector('small').textContent = matches.length;
      for (const item of matches) {
        const row = clone('row');
        row.querySelector('.name').textContent = item.title;
        const badge = row.querySelector('.badge');
        badge.textContent = item.label || 'Notes';
        row.dataset.key = item.digest;
        row.onclick = () => open(item);
        if (item === active?.item) row.setAttribute('aria-current', 'page');
        group.append(row);
        count++;
      }
      results.append(group);
    }
    const overview = !selected && !query.value ? courses.size + ' collections · ' : '';
    byId('count').textContent = overview + count + (count === 1 ? ' document' : ' documents');
    byId('results').replaceChildren(results);
    byId('empty').hidden = count !== 0;
  }

  // Keep only the current document and the one it came from alive. Visibility, rather
  // than unloading a frame, preserves the exact exercise, folds, scroll and answer state.
  function showReader() {
    if (!active || catalog.hasAttribute('aria-busy')) return;
    if (!catalog.hidden) shelfTop = window.scrollY;
    catalog.hidden = true;
    if (previous) previous.frame.classList.remove('visible');
    const doc = active.frame.contentDocument;
    if (previous) {
      const back = doc.querySelector('[data-previous]') || clone('back-control');
      back.title = 'Return to ' + previous.item.title;
      back.setAttribute('aria-label', back.title);
      back.onclick = () => open(previous.item);
      doc.querySelector('[data-library]').after(back);
    }
    active.frame.classList.add('visible');
    document.title = active.item.title + ' · Study Library';
    active.frame.focus();
  }

  function browse() {
    active.frame.classList.remove('visible');
    document.title = 'Study Library';
    catalog.hidden = false;
    byId('resume').hidden = false;
    byId('resume').title = active.item.title;
    theme(active.frame.contentDocument.documentElement.dataset.theme);
    const results = byId('results');
    results.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const row = results.querySelector(`[data-key="${active.item.digest}"]`);
    row?.setAttribute('aria-current', 'page');
    window.scrollTo(0, shelfTop);
    const current = row?.getClientRects().length ? row : byId('resume');
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: 'nearest' });
  }

  function showChapter(hash) {
    showReader();
    if (!hash) return;
    const view = active.frame.contentWindow;
    view.location.hash = hash;
    view.document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }

  async function open(item, hash) {
    if (catalog.hasAttribute('aria-busy')) return;
    if (item === active?.item) return showChapter(hash);
    if (item === previous?.item) {
      [active, previous] = [previous, active];
      return showChapter(hash);
    }
    catalog.setAttribute('aria-busy', 'true');
    const frame = document.createElement('iframe');
    frame.title = item.title;
    function failed() {
      frame.remove();
      catalog.removeAttribute('aria-busy');
      status.textContent = 'Select the published documents again to continue.';
    }
    frame.onerror = failed;
    frame.onload = () => {
      const doc = frame.contentDocument;
      const bar = doc?.querySelector('.bar-inner');
      if (!bar) return failed();
      frame.onload = null;
      // Resolve cross-document references only against the chosen, verified files.
      for (const link of doc.querySelectorAll('a[data-chapter]')) {
        const target = chapters.get(link.dataset.chapter);
        if (!target) {
          link.replaceWith(...link.childNodes);
          continue;
        }
        const href = link.dataset.destination ?? link.getAttribute('href');
        const hash = new URL(href, document.baseURI).hash || '#top';
        link.setAttribute('href', hash);
        link.addEventListener('click', event => {
          event.preventDefault();
          open(target, hash);
        });
      }
      for (const link of doc.querySelectorAll('a[data-catalog]')) {
        link.setAttribute('href', '#');
        link.onclick = event => {
          event.preventDefault();
          browse();
        };
      }
      for (const link of doc.querySelectorAll('a[data-companion]')) {
        link.setAttribute('href', link.dataset.companion);
      }
      for (const link of doc.querySelectorAll('a[href]:not([href^="#"])')) {
        link.target = '_blank';
        link.rel = 'noopener';
      }
      // srcdoc inherits the catalog's base URL. Keep local jumps in the reader.
      // Its contents menu already handles its own links and prevents the default.
      doc.addEventListener('click', event => {
        const link = event.target.closest('a[href^="#"]');
        if (!link || event.defaultPrevented) return;
        event.preventDefault();
        doc.defaultView.location.hash = link.hash;
      });
      const library = clone('library-control');
      library.onclick = browse;
      doc.head.append(clone('reader-style'));
      bar.prepend(library);
      previous?.frame.remove();
      previous = active;
      active = { item, frame };
      catalog.removeAttribute('aria-busy');
      showChapter(hash);
    };
    try {
      frame.srcdoc = await item.body.text();
      document.body.append(frame);
    } catch { failed(); }
  }

  for (const id of ['folder', 'files']) {
    const input = byId(id);
    input.onchange = () => {
      const selection = Array.from(input.files);
      input.value = '';
      if (selection.length && !catalog.hasAttribute('aria-busy')) load(selection);
    };
  }
  const folderSupport = 'webkitdirectory' in byId('folder');
  byId('choose').hidden = !folderSupport;
  byId('choose').onclick = () => byId('folder').click();
  byId('select').onclick = () => byId('files').click();
  byId('change').onclick = byId('choose').onclick;
  byId('pick-files').onclick = byId('select').onclick;
  byId('resume').onclick = showReader;
  byId('clear').onclick = () => { query.value = ''; render(); query.focus(); };
  query.oninput = render;
  document.addEventListener('keydown', event => {
    if (catalog.hidden || catalog.hasAttribute('aria-busy') || byId('workspace').hidden || event.metaKey || event.ctrlKey) return;
    if (event.altKey && event.key === '/' && event.target !== query) {
      event.preventDefault();
      query.focus();
    } else if (!event.altKey && event.key === 'Escape' && !query.value && active) showReader();
  });
})();
