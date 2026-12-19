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
    $('banner').hidden = true;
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

  // ---- writes (Stage 2) --------------------------------------------------
  var KEY_PASS = 'houseApp.passcode';
  var KEY_PERSON = 'houseApp.person';
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  function isoToday() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function isoDate(d) {
    return d ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : '';
  }

  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 3000);
  }

  function post(body) {
    return fetch(cfg.scriptUrl, { method: 'POST', body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () {
          // An HTML error page instead of JSON usually means the script in the
          // sheet is an older version without doPost.
          throw new Error('The script in your Google Sheet needs updating. See SETUP.md.');
        });
      })
      .then(function (data) {
        if (!data.ok) throw new Error(data.error || 'Something went wrong');
        return data;
      });
  }

  // Sends a change with this device's passcode. Asks for it first if needed,
  // and again if the saved one stops working (e.g. it was changed).
  function save(body) {
    return unlock().then(function () {
      return post(Object.assign({ passcode: store.get(KEY_PASS), by: store.get(KEY_PERSON) }, body));
    }).catch(function (err) {
      if (err.message === 'Wrong passcode') {
        store.del(KEY_PASS);
        renderDevice();
        throw new Error('The saved passcode no longer works. Try again to enter the new one.');
      }
      throw err;
    });
  }

  var unlockWaiter = null;
  function unlock() {
    if (store.get(KEY_PASS) && store.get(KEY_PERSON)) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      unlockWaiter = { resolve: resolve, reject: reject };
      var form = $('unlock-form');
      form.reset();
      formError(form, '');
      var people = cfg.people || [];
      var current = store.get(KEY_PERSON);
      $('people').innerHTML = people.map(function (p, i) {
        var checked = current ? current === p : i === 0;
        return '<label><input type="radio" name="person" value="' + esc(p) + '"' + (checked ? ' checked' : '') + ' required> ' + esc(p) + '</label>';
      }).join('');
      $('unlock-dialog').showModal();
    });
  }

  $('unlock-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target;
    var passcode = form.passcode.value.trim();
    var person = (form.querySelector('input[name=person]:checked') || {}).value;
    var btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    formError(form, '');
    post({ action: 'check', passcode: passcode })
      .then(function () {
        store.set(KEY_PASS, passcode);
        store.set(KEY_PERSON, person);
        renderDevice();
        $('unlock-dialog').close('ok');
        if (unlockWaiter) unlockWaiter.resolve();
        unlockWaiter = null;
      })
      .catch(function (err) { formError(form, err.message); })
      .then(function () { btn.disabled = false; });
  });
  $('unlock-dialog').addEventListener('close', function () {
    if (unlockWaiter) { unlockWaiter.reject(new Error('cancelled')); unlockWaiter = null; }
  });

  function formError(form, text) {
    var p = form.querySelector('.form-error');
    p.textContent = text;
    p.hidden = !text;
  }

  function renderDevice() {
    var person = store.get(KEY_PERSON);
    var f = $('device');
    if (!cfg.scriptUrl || !person || !store.get(KEY_PASS)) { f.innerHTML = ''; return; }
    f.innerHTML = 'This device: ' + esc(person) + ' · <button type="button" id="switch-person">Switch person</button>' +
      ' · <button type="button" id="forget-device">Forget this device</button>';
    $('switch-person').onclick = function () {
      var people = cfg.people || [];
      var next = people[(people.indexOf(person) + 1) % people.length] || person;
      store.set(KEY_PERSON, next);
      renderDevice();
      toast('This device is now ' + next);
    };
    $('forget-device').onclick = function () {
      store.del(KEY_PASS);
      store.del(KEY_PERSON);
      renderDevice();
      toast('This device will ask for the passcode next time');
    };
  }

  function itemByRow(row) {
    return state.items.filter(function (it) { return it.row === row; })[0];
  }

  var current = null; // item being marked done or edited

  function openDone(it) {
    current = it;
    var form = $('done-form');
    form.reset();
    formError(form, '');
    $('done-name').textContent = it.item;
    form.date.value = isoToday();
    form.date.max = isoToday();
    $('done-dialog').showModal();
  }

  function openItem(it) {
    current = it || null;
    var form = $('item-form');
    form.reset();
    formError(form, '');
    $('item-title').textContent = it ? 'Edit item' : 'Add item';
    form.item.value = it ? it.item : '';
    form.intervalMonths.value = it && it.intervalMonths ? it.intervalMonths : '';
    form.lastMaintained.value = it ? isoDate(it.last) : isoToday();
    form.estimatedCost.value = it && it.estimatedCost != null ? it.estimatedCost : '';
    form.diyInstructions.value = it && it.diyInstructions ? it.diyInstructions : '';
    $('item-dialog').showModal();
  }

  function submitWith(form, dialog, body, doneText) {
    var btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    formError(form, '');
    save(body)
      .then(function () {
        dialog.close();
        toast(doneText);
        load();
      })
      .catch(function (err) {
        if (err.message !== 'cancelled') formError(form, err.message);
      })
      .then(function () { btn.disabled = false; });
  }

  $('done-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    submitWith(f, $('done-dialog'),
      { action: 'done', row: current.row, item: current.item, date: f.date.value, note: f.note.value },
      'Marked ' + current.item + ' done');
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
    submitWith(f, $('item-dialog'), body, current ? 'Saved ' + f.item.value : 'Added ' + f.item.value);
  });

  function needsSheet() {
    if (cfg.scriptUrl) return false;
    toast('Connect your Google Sheet first (see SETUP.md)');
    return true;
  }

  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-action]');
    if (!b || needsSheet()) return;
    var it = itemByRow(Number(b.dataset.row));
    if (!it) return;
    if (b.dataset.action === 'done') openDone(it);
    else openItem(it);
  });
  $('add-btn').addEventListener('click', function () { if (!needsSheet()) openItem(null); });
  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { b.closest('dialog').close(); });
  });

  // ---- wiring ------------------------------------------------------------
  document.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () { setFilter(b.dataset.filter); });
  });
  $('search').addEventListener('input', function (e) { state.search = e.target.value; render(); });

  renderDevice();
  load();
})();
