(function () {
  'use strict';

  var cfg = window.HOUSE_APP_CONFIG || {};
  var DUE_SOON_DAYS = cfg.dueSoonDays || 30;
  var DAY = 24 * 60 * 60 * 1000;

  var state = { items: [], filter: 'all', search: '' };
  var $ = function (id) { return document.getElementById(id); };

  // ---- dates -------------------------------------------------------------
  function parseDate(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    var d = new Date(s);
    return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function addMonths(d, n) {
    var r = new Date(d.getFullYear(), d.getMonth() + n, 1);
    var last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
    r.setDate(Math.min(d.getDate(), last));
    return r;
  }
  function today() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  function fmt(d) {
    return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  }
  function daysBetween(a, b) { return Math.round((b - a) / DAY); }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function intervalText(m) {
    if (!m) return 'No interval set';
    if (m % 12 === 0 && m >= 24) return 'Every ' + (m / 12) + ' years';
    if (m === 12) return 'Every year';
    return 'Every ' + plural(m, 'month');
  }
  function relText(days) {
    if (days < 0) {
      var o = -days;
      return o >= 60 ? Math.round(o / 30) + ' months overdue' : plural(o, 'day') + ' overdue';
    }
    if (days === 0) return 'Due today';
    if (days <= 60) return 'In ' + plural(days, 'day');
    if (days < 730) return 'In ' + Math.round(days / 30) + ' months';
    return 'In ' + Math.round(days / 365) + ' years';
  }

  // ---- status ------------------------------------------------------------
  function enrich(raw) {
    var t = today();
    return raw.map(function (it) {
      var last = parseDate(it.lastMaintained);
      var next = parseDate(it.nextService);
      if (!next && last && it.intervalMonths) next = addMonths(last, it.intervalMonths);
      var days = next ? daysBetween(t, next) : null;
      var status = days === null ? 'ok' : days < 0 ? 'overdue' : days <= DUE_SOON_DAYS ? 'soon' : 'ok';
      return Object.assign({}, it, { last: last, next: next, days: days, status: status });
    }).sort(function (a, b) {
      if (!a.next) return 1;
      if (!b.next) return -1;
      return a.next - b.next;
    });
  }

  // ---- render ------------------------------------------------------------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function card(it) {
    var meta = intervalText(it.intervalMonths) + ' · last done ' + fmt(it.last);
    if (it.estimatedCost) meta += ' · est. $' + esc(it.estimatedCost);
    return '<div class="card ' + it.status + '">' +
      '<div class="top"><span class="name">' + esc(it.item) + '</span>' +
      '<span class="pill">' + (it.days === null ? 'No date' : relText(it.days)) + '</span></div>' +
      '<div class="meta">Due ' + fmt(it.next) + ' · ' + esc(meta) + '</div>' +
      (it.diyInstructions ? '<div class="meta">' + esc(it.diyInstructions) + '</div>' : '') +
      '</div>';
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

    document.querySelectorAll('.chip').forEach(function (c) {
      c.classList.toggle('active', c.dataset.filter === state.filter);
    });
  }

  function setFilter(f) {
    state.filter = state.filter === f && f !== 'all' ? 'all' : f;
    render();
  }

  function banner(text, isError) {
    var b = $('banner');
    b.textContent = text;
    b.className = 'banner' + (isError ? ' error' : '');
    b.hidden = false;
  }

  // ---- load --------------------------------------------------------------
  function load() {
    if (!cfg.scriptUrl) {
      banner('Showing sample data. This app isn\u2019t connected to your Google Sheet yet.');
      state.items = enrich(window.HOUSE_APP_SAMPLE || []);
      $('updated').textContent = 'Sample data';
      render();
      return;
    }
    var url = cfg.scriptUrl + (cfg.scriptUrl.indexOf('?') === -1 ? '?' : '&') + 'action=maintenance';
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data.ok) throw new Error(data.error || 'Unknown error');
        state.items = enrich(data.items);
        $('updated').textContent = 'Updated ' + new Date().toLocaleString(undefined,
          { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        render();
      })
      .catch(function (err) {
        banner('Couldn\u2019t load your sheet: ' + err.message, true);
        $('list').innerHTML = '';
      });
  }

  document.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () { setFilter(b.dataset.filter); });
  });
  $('search').addEventListener('input', function (e) { state.search = e.target.value; render(); });

  load();
})();
