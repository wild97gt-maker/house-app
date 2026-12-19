// Upgrades and Repairs pages: one-off projects, each list in its own tab.
(function () {
  'use strict';

  var H = window.House;
  var $ = H.$, esc = H.esc;

  var LISTS = {
    upgrades: {
      title: 'Upgrades', noun: 'upgrade', addLabel: 'Add upgrade',
      statuses: ['Idea', 'Planned', 'In progress', 'Done', 'Not doing'],
    },
    repairs: {
      title: 'Repairs', noun: 'repair', addLabel: 'Add repair',
      statuses: ['To do', 'In progress', 'Done', 'Not doing'],
    },
  };
  var CLOSED = ['Done', 'Not doing'];

  function statusClass(s) {
    if (s === 'In progress') return 'st-progress';
    if (s === 'Done') return 'st-done';
    if (s === 'Not doing') return 'st-skip';
    return 'st-open';
  }
  var PRIORITIES = ['Top', 'Medium', 'Low'];
  function prioRank(p) {
    var i = PRIORITIES.indexOf(p);
    return i === -1 ? PRIORITIES.length : i;
  }
  function isOpen(it) { return CLOSED.indexOf(it.status) === -1; }
  function safeLink(url) { return /^https?:\/\//i.test(url || '') ? url : null; }

  function makePage(key) {
    var L = LISTS[key];
    var state = { items: [], filter: 'open', search: '', loaded: false };
    var root = $('view-' + key);

    root.innerHTML =
      '<section class="tiles" aria-label="Summary">' +
      '  <button class="tile tile-open" data-filter="open"><span data-count="open">–</span><small>Open</small></button>' +
      '  <button class="tile tile-soon" data-filter="In progress"><span data-count="progress">–</span><small>In progress</small></button>' +
      '  <button class="tile tile-money" data-filter="open"><span data-count="cost">–</span><small>Est. cost of open</small></button>' +
      '</section>' +
      '<section class="controls">' +
      '  <input type="search" placeholder="Search ' + L.title.toLowerCase() + '" aria-label="Search ' + L.title.toLowerCase() + '">' +
      '  <div class="chips" role="group" aria-label="Filter">' +
      ['open', 'In progress', 'Done', 'Not doing', 'all'].map(function (f) {
        var label = f === 'open' ? 'Open' : f === 'all' ? 'All' : f;
        return '<button class="chip" data-filter="' + f + '">' + label + '</button>';
      }).join('') +
      '  </div>' +
      '</section>' +
      '<main class="plist" aria-live="polite"></main>';

    var list = root.querySelector('.plist');

    function enrich(raw) {
      return raw.map(function (it) {
        return Object.assign({}, it, { done: H.parseDate(it.doneDate) });
      });
    }

    function byPriority(a, b) {
      var pa = prioRank(a.priority), pb = prioRank(b.priority);
      if (pa !== pb) return pa - pb;
      return a.item.localeCompare(b.item);
    }

    function card(it) {
      var meta = [];
      if (it.category) meta.push(esc(it.category));
      if (it.price != null && it.price !== '') meta.push(isNaN(Number(it.price)) ? esc(it.price) : H.money(it.price));
      if (it.done) meta.push('Done ' + H.fmtDate(it.done));
      var link = safeLink(it.link);
      return '<div class="card ' + statusClass(it.status) + '">' +
        '<div class="top"><span class="name">' +
        (it.priority != null ? '<span class="prio prio-' + esc(String(it.priority).toLowerCase()) + '" title="Priority">' + esc(it.priority) + '</span> ' : '') +
        esc(it.item) + '</span>' +
        '<span class="pill">' + esc(it.status) + '</span></div>' +
        (meta.length ? '<div class="meta">' + meta.join(' · ') + '</div>' : '') +
        (it.notes ? '<div class="meta">' + esc(it.notes) + '</div>' : '') +
        (link ? '<div class="meta"><a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">View link \u2197</a></div>' : '') +
        '<div class="actions-row">' +
        '<select class="status-select" data-row="' + it.row + '" aria-label="Status for ' + esc(it.item) + '">' +
        L.statuses.map(function (s) {
          return '<option' + (s === it.status ? ' selected' : '') + '>' + esc(s) + '</option>';
        }).join('') +
        '</select>' +
        '<button class="btn" type="button" data-action="edit" data-row="' + it.row + '">Edit</button>' +
        '</div></div>';
    }

    function render() {
      var open = state.items.filter(isOpen);
      root.querySelector('[data-count=open]').textContent = open.length;
      root.querySelector('[data-count=progress]').textContent =
        state.items.filter(function (it) { return it.status === 'In progress'; }).length;
      var priced = open.filter(function (it) { return it.price !== null && it.price !== '' && !isNaN(Number(it.price)); });
      var cost = priced.reduce(function (sum, it) { return sum + Number(it.price); }, 0);
      root.querySelector('[data-count=cost]').textContent = priced.length ? H.money(cost) : '—';

      root.querySelectorAll('.chip').forEach(function (c) {
        c.classList.toggle('active', c.dataset.filter === state.filter);
      });

      var q = state.search.trim().toLowerCase();
      var shown = state.items.filter(function (it) {
        var f = state.filter;
        var keep = f === 'all' || (f === 'open' ? isOpen(it) : it.status === f);
        var text = (it.item + ' ' + (it.category || '') + ' ' + (it.notes || '')).toLowerCase();
        return keep && (!q || text.indexOf(q) !== -1);
      });

      if (!state.items.length) {
        list.innerHTML = '<p class="empty">No ' + L.title.toLowerCase() + ' yet. Use \u201c+ ' + L.addLabel + '\u201d to add one.</p>';
        return;
      }
      if (!shown.length) {
        list.innerHTML = '<p class="empty">Nothing here.</p>';
        return;
      }
      var html = '';
      L.statuses.forEach(function (s) {
        var group = shown.filter(function (it) { return it.status === s; }).sort(byPriority);
        if (!group.length) return;
        html += '<h2>' + esc(s) + ' (' + group.length + ')</h2>' + group.map(card).join('');
      });
      // Anything with a status typed by hand in the sheet that isn't in the list.
      var other = shown.filter(function (it) { return L.statuses.indexOf(it.status) === -1; }).sort(byPriority);
      if (other.length) html += '<h2>Other (' + other.length + ')</h2>' + other.map(card).join('');
      list.innerHTML = html;
    }

    function load() {
      if (!H.cfg.scriptUrl) {
        H.banner('Connect your Google Sheet to see your ' + L.title.toLowerCase() + '.');
        list.innerHTML = '';
        return;
      }
      if (!state.loaded) list.innerHTML = '<p class="muted">Loading…</p>';
      H.get({ action: 'projects', list: key })
        .then(function (data) {
          state.items = enrich(data.items);
          state.loaded = true;
          H.setUpdated();
          render();
        })
        .catch(function (err) {
          H.banner('Couldn\u2019t load your ' + L.title.toLowerCase() + ': ' + err.message, true);
          list.innerHTML = '';
        });
    }

    function itemByRow(row) {
      return state.items.filter(function (it) { return it.row === row; })[0];
    }

    // Status changes save straight away.
    list.addEventListener('change', function (e) {
      var sel = e.target.closest('.status-select');
      if (!sel) return;
      var it = itemByRow(Number(sel.dataset.row));
      if (!it || H.needsSheet()) { if (it) sel.value = it.status; return; }
      var status = sel.value;
      sel.disabled = true;
      H.save({ action: 'projectStatus', list: key, row: it.row, item: it.item, status: status })
        .then(function () {
          H.toast(it.item + ': ' + status);
          load();
        })
        .catch(function (err) {
          sel.value = it.status;
          sel.disabled = false;
          if (err.message !== 'cancelled') H.toast(err.message);
        });
    });

    list.addEventListener('click', function (e) {
      var b = e.target.closest('[data-action=edit]');
      if (!b || H.needsSheet()) return;
      var it = itemByRow(Number(b.dataset.row));
      if (it) openDialog(key, it, state.items, load);
    });

    root.querySelectorAll('[data-filter]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.filter = b.dataset.filter;
        render();
      });
    });
    root.querySelector('input[type=search]').addEventListener('input', function (e) {
      state.search = e.target.value;
      render();
    });

    H.register(key, {
      title: L.title,
      addLabel: L.addLabel,
      onShow: load,
      onAdd: function () { openDialog(key, null, state.items, load); },
    });
  }

  // ---- add / edit dialog, shared by both lists -----------------------------
  var dlg = { key: null, item: null, after: null };

  function openDialog(key, it, items, after) {
    var L = LISTS[key];
    dlg = { key: key, item: it, after: after };
    var form = $('project-form');
    form.reset();
    H.formError(form, '');
    $('project-title').textContent = (it ? 'Edit ' : 'Add ') + L.noun;
    form.status.innerHTML = L.statuses.map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('');
    var cats = {};
    items.forEach(function (x) { if (x.category) cats[x.category] = true; });
    $('project-categories').innerHTML = Object.keys(cats).sort().map(function (c) {
      return '<option value="' + esc(c) + '">';
    }).join('');

    form.item.value = it ? it.item : '';
    form.priority.value = it ? (PRIORITIES.indexOf(it.priority) === -1 ? '' : it.priority) : 'Medium';
    form.category.value = it && it.category ? it.category : '';
    form.status.value = it ? it.status : L.statuses[0];
    form.price.value = it && it.price != null ? it.price : '';
    form.link.value = it && it.link ? it.link : '';
    form.notes.value = it && it.notes ? it.notes : '';
    $('project-dialog').showModal();
  }

  $('project-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var body = {
      action: dlg.item ? 'projectEdit' : 'projectAdd',
      list: dlg.key,
      item: f.item.value,
      priority: f.priority.value,
      category: f.category.value,
      status: f.status.value,
      price: f.price.value,
      link: f.link.value,
      notes: f.notes.value,
    };
    if (dlg.item) { body.row = dlg.item.row; body.originalItem = dlg.item.item; }
    H.submitWith(f, $('project-dialog'), body, (dlg.item ? 'Saved ' : 'Added ') + f.item.value, dlg.after);
  });

  makePage('upgrades');
  makePage('repairs');
})();
