// Maintenance page: recurring items from the Maintenance tab.
(function () {
  'use strict';

  var H = window.House;
  var $ = H.$, esc = H.esc;
  var DUE_SOON_DAYS = H.cfg.dueSoonDays || 30;

  var state = { items: [], filter: 'all', search: '', loaded: false };

  function intervalText(m) {
    if (!m) return 'No interval set';
    if (m % 12 === 0 && m >= 24) return 'Every ' + (m / 12) + ' years';
    if (m === 12) return 'Every year';
    return 'Every ' + H.plural(m, 'month');
  }
  function relText(days) {
    if (days < 0) {
      var o = -days;
      return o >= 60 ? Math.round(o / 30) + ' months overdue' : H.plural(o, 'day') + ' overdue';
    }
    if (days === 0) return 'Due today';
    if (days <= 60) return 'In ' + H.plural(days, 'day');
    if (days < 730) return 'In ' + Math.round(days / 30) + ' months';
    return 'In ' + Math.round(days / 365) + ' years';
  }

  function enrich(raw) {
    var t = H.today();
    return raw.map(function (it) {
      var last = H.parseDate(it.lastMaintained);
      var next = H.parseDate(it.nextService);
      if (!next && last && it.intervalMonths) next = H.addMonths(last, it.intervalMonths);
      var days = next ? H.daysBetween(t, next) : null;
      var status = days === null ? 'ok' : days < 0 ? 'overdue' : days <= DUE_SOON_DAYS ? 'soon' : 'ok';
      return Object.assign({}, it, { last: last, next: next, days: days, status: status });
    }).sort(function (a, b) {
      if (!a.next) return 1;
      if (!b.next) return -1;
      return a.next - b.next;
    });
  }

  function card(it) {
    var meta = intervalText(it.intervalMonths) + ' · last done ' + H.fmtDate(it.last);
    if (it.estimatedCost) meta += ' · est. ' + H.money(it.estimatedCost);
    return '<div class="card ' + it.status + '">' +
      '<div class="top"><span class="name">' + esc(it.item) + '</span>' +
      '<span class="pill">' + (it.days === null ? 'No date' : relText(it.days)) + '</span></div>' +
      '<div class="meta">Due ' + H.fmtDate(it.next) + ' · ' + esc(meta) + '</div>' +
      (it.diyInstructions ? '<div class="meta">' + esc(it.diyInstructions) + '</div>' : '') +
      '<div class="actions-row">' +
      '<button class="btn primary" type="button" data-action="done" data-row="' + it.row + '">Done</button>' +
      '<button class="btn" type="button" data-action="edit" data-row="' + it.row + '">Edit</button>' +
      '</div></div>';
  }

  var GROUPS = [
    { key: 'overdue', title: 'Past due' },
    { key: 'soon', title: 'Due in the next ' + DUE_SOON_DAYS + ' days' },
    { key: 'ok', title: 'Coming up later' },
  ];

  function render() {
    var counts = { overdue: 0, soon: 0, ok: 0 };
    state.items.forEach(function (it) { counts[it.status]++; });
    Object.keys(counts).forEach(function (k) { $('count-' + k).textContent = counts[k]; });

    document.querySelectorAll('#view-maintenance .chip').forEach(function (c) {
      c.classList.toggle('active', c.dataset.filter === state.filter);
    });

    var q = state.search.trim().toLowerCase();
    var shown = state.items.filter(function (it) {
      return (state.filter === 'all' || it.status === state.filter) &&
        (!q || it.item.toLowerCase().indexOf(q) !== -1);
    });
    if (!shown.length) {
      $('list').innerHTML = '<p class="empty">Nothing here.</p>';
      return;
    }
    var html = '';
    GROUPS.forEach(function (g) {
      var group = shown.filter(function (it) { return it.status === g.key; });
      if (!group.length) return;
      html += '<h2>' + g.title + ' (' + group.length + ')</h2>' + group.map(card).join('');
    });
    $('list').innerHTML = html;
  }

  function setFilter(f) {
    state.filter = state.filter === f && f !== 'all' ? 'all' : f;
    render();
  }

  function load() {
    if (!H.cfg.scriptUrl) {
      H.banner('Showing sample data. This app isn\u2019t connected to your Google Sheet yet.');
      state.items = enrich(window.HOUSE_APP_SAMPLE || []);
      H.setUpdated();
      render();
      return;
    }
    if (!state.loaded) $('list').innerHTML = '<p class="muted">Loading…</p>';
    H.get({ action: 'maintenance' })
      .then(function (data) {
        state.items = enrich(data.items);
        state.loaded = true;
        H.setUpdated();
        render();
      })
      .catch(function (err) {
        H.banner('Couldn\u2019t load your sheet: ' + err.message, true);
        $('list').innerHTML = '';
      });
  }

  // ---- mark done / add / edit ----------------------------------------------
  var current = null;

  function itemByRow(row) {
    return state.items.filter(function (it) { return it.row === row; })[0];
  }

  function openDone(it) {
    current = it;
    var form = $('done-form');
    form.reset();
    H.formError(form, '');
    $('done-name').textContent = it.item;
    form.date.value = H.isoToday();
    form.date.max = H.isoToday();
    $('done-dialog').showModal();
  }

  function openItem(it) {
    current = it || null;
    var form = $('item-form');
    form.reset();
    H.formError(form, '');
    $('item-title').textContent = it ? 'Edit item' : 'Add item';
    form.item.value = it ? it.item : '';
    form.intervalMonths.value = it && it.intervalMonths ? it.intervalMonths : '';
    form.lastMaintained.value = it ? H.isoDate(it.last) : H.isoToday();
    form.estimatedCost.value = it && it.estimatedCost != null ? it.estimatedCost : '';
    form.diyInstructions.value = it && it.diyInstructions ? it.diyInstructions : '';
    $('item-dialog').showModal();
  }

  $('done-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    H.submitWith(f, $('done-dialog'),
      { action: 'done', row: current.row, item: current.item, date: f.date.value, note: f.note.value },
      'Marked ' + current.item + ' done', load);
  });

  $('item-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var body = {
      action: current ? 'edit' : 'add',
      item: f.item.value,
      intervalMonths: f.intervalMonths.value,
      lastMaintained: f.lastMaintained.value,
      estimatedCost: f.estimatedCost.value,
      diyInstructions: f.diyInstructions.value,
    };
    if (current) { body.row = current.row; body.originalItem = current.item; }
    H.submitWith(f, $('item-dialog'), body, current ? 'Saved ' + f.item.value : 'Added ' + f.item.value, load);
  });

  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-action]');
    if (!b || H.needsSheet()) return;
    var it = itemByRow(Number(b.dataset.row));
    if (!it) return;
    if (b.dataset.action === 'done') openDone(it);
    else openItem(it);
  });

  document.querySelectorAll('#view-maintenance [data-filter]').forEach(function (b) {
    b.addEventListener('click', function () { setFilter(b.dataset.filter); });
  });
  $('search').addEventListener('input', function (e) { state.search = e.target.value; render(); });

  H.register('maintenance', {
    title: 'Maintenance',
    addLabel: 'Add item',
    onShow: load,
    onAdd: function () { openItem(null); },
  });
})();
