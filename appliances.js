// Appliances page: appliances and key systems from the Appliances tab.
// Serial numbers only arrive on devices where the passcode has been entered.
(function () {
  'use strict';

  var H = window.House;
  var $ = H.$, esc = H.esc;
  var SOON_YEARS = 3;
  var FIELDS = ['item', 'make', 'model', 'serial', 'bought', 'lifespanYears', 'warrantyEnds', 'price', 'source', 'parts', 'link', 'notes'];

  var state = { items: [], filter: 'all', search: '', loaded: false, request: 0 };
  var root = $('view-appliances');

  var GROUPS = [
    { key: 'overdue', title: 'Past expected lifespan', tile: 'Past lifespan' },
    { key: 'soon', title: 'Likely to need replacing within ' + SOON_YEARS + ' years', tile: 'Within ' + SOON_YEARS + ' years' },
    { key: 'ok', title: 'Plenty of life left', tile: 'Later' },
    { key: 'nodate', title: 'Needs a date or lifespan' },
  ];

  root.innerHTML =
    '<section class="tiles" aria-label="Summary">' +
    GROUPS.filter(function (g) { return g.tile; }).map(function (g) {
      return '<button class="tile tile-' + g.key + '" type="button" data-filter="' + g.key + '" aria-pressed="false">' +
        '<span data-count="' + g.key + '">–</span><small>' + g.tile + '</small></button>';
    }).join('') +
    '</section>' +
    '<section class="controls"><input type="search" placeholder="Search appliances" aria-label="Search appliances"></section>' +
    '<main class="alist" aria-live="polite"></main>';
  var list = root.querySelector('.alist');

  function enrich(raw) {
    var t = H.today();
    return raw.map(function (it) {
      var bought = H.parseDate(it.bought);
      var replace = bought && it.lifespanYears ? H.addMonths(bought, Math.round(it.lifespanYears * 12)) : null;
      var status = !replace ? 'nodate' : replace < t ? 'overdue'
        : replace <= H.addMonths(t, SOON_YEARS * 12) ? 'soon' : 'ok';
      return Object.assign({}, it, { boughtDate: bought, replace: replace, status: status, warranty: H.parseDate(it.warrantyEnds) });
    }).sort(function (a, b) {
      if (a.replace && b.replace) return a.replace - b.replace;
      if (a.replace || b.replace) return a.replace ? -1 : 1;
      return a.item.localeCompare(b.item);
    });
  }

  function ageText(bought) {
    var t = H.today();
    var months = (t.getFullYear() - bought.getFullYear()) * 12 + t.getMonth() - bought.getMonth() - (t.getDate() < bought.getDate() ? 1 : 0);
    if (months < 1) return 'new';
    return months < 12 ? H.plural(months, 'month') + ' old' : H.plural(Math.floor(months / 12), 'year') + ' old';
  }

  function serialLine(it) {
    if (it.serial) return 'Serial: <span class="serial">' + esc(it.serial) + '</span>';
    if (it.hasSerial) return 'Serial: <button type="button" class="linkish" data-action="unlock">enter passcode to show</button>';
    return '';
  }

  function card(it) {
    var lines = [];
    var add = function (parts) {
      parts = parts.filter(Boolean);
      if (parts.length) lines.push(parts.join(' · '));
    };
    add([it.make && esc(it.make), it.model && 'Model ' + esc(it.model)]);
    add([serialLine(it)]);
    add([it.boughtDate && 'Bought or installed ' + H.fmtDate(it.boughtDate), it.boughtDate && ageText(it.boughtDate),
      it.lifespanYears && 'lasts about ' + H.plural(it.lifespanYears, 'year')]);
    add([it.warranty && (it.warranty < H.today() ? 'Warranty ended ' : 'Under warranty until ') + H.fmtDate(it.warranty)]);
    add([it.price != null && H.money(it.price), it.source && esc(it.source)]);
    add([it.parts && 'Parts: ' + esc(it.parts)]);
    add([it.notes && esc(it.notes)]);
    if (/^https?:\/\//i.test(it.link || '')) {
      lines.push('<a href="' + esc(it.link) + '" target="_blank" rel="noopener noreferrer">Manual \u2197</a>');
    }
    return '<div class="card ' + it.status + '">' +
      '<div class="top"><span class="name">' + esc(it.item) + '</span>' +
      '<span class="pill">' + (it.replace ? 'Replace ~' + it.replace.getFullYear() : 'Add details') + '</span></div>' +
      lines.map(function (l) { return '<div class="meta">' + l + '</div>'; }).join('') +
      '<div class="actions-row"><button class="btn" type="button" data-action="edit" data-row="' + it.row + '">Edit</button></div></div>';
  }

  function render() {
    GROUPS.forEach(function (g) {
      var tile = root.querySelector('[data-count=' + g.key + ']');
      if (tile) tile.textContent = state.items.filter(function (it) { return it.status === g.key; }).length;
    });
    root.querySelectorAll('[data-filter]').forEach(function (b) {
      var on = b.dataset.filter === state.filter;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
    if (!state.items.length) {
      list.innerHTML = '<p class="empty">No appliances yet. Use \u201c+ Add appliance\u201d to add one.</p>';
      return;
    }
    var q = state.search.trim().toLowerCase();
    var html = '';
    GROUPS.forEach(function (g) {
      if (state.filter !== 'all' && state.filter !== g.key) return;
      var group = state.items.filter(function (it) {
        var text = [it.item, it.make, it.model, it.serial, it.source, it.parts, it.notes].join(' ').toLowerCase();
        return it.status === g.key && text.indexOf(q) !== -1;
      });
      if (group.length) html += '<h2>' + g.title + ' (' + group.length + ')</h2>' + group.map(card).join('');
    });
    list.innerHTML = html || '<p class="empty">Nothing here.</p>';
  }

  // Takes the newest answer only, so a slow locked one can't replace an unlocked one.
  function receive(promise) {
    var id = ++state.request;
    return promise.then(function (data) {
      if (id !== state.request) return;
      state.items = enrich(data.items);
      state.loaded = true;
      H.setUpdated();
      render();
    });
  }

  function load() {
    if (!H.cfg.scriptUrl) {
      H.banner('Connect your Google Sheet to see your appliances.');
      list.innerHTML = '';
      return;
    }
    if (!state.loaded) list.innerHTML = '<p class="muted">Loading…</p>';
    var open = function () { return H.get({ action: 'appliances' }); };
    receive(H.isUnlocked()
      // An out-of-date passcode gets cleared by save(); show the page without serials then.
      ? H.save({ action: 'appliances' }).catch(function (err) { if (H.isUnlocked()) throw err; return open(); })
      : open()
    ).catch(function (err) {
      var old = /^Unknown action/.test(err.message);
      H.banner(old ? 'The script in your Google Sheet needs updating before this page works. See SETUP.md.'
        : 'Couldn\u2019t load your appliances: ' + err.message, true);
      list.innerHTML = '';
      state.loaded = false;
    });
  }

  // ---- add / edit ------------------------------------------------------------
  var current = null;

  function openDialog(it) {
    current = it;
    var form = $('appliance-form');
    form.reset();
    H.formError(form, '');
    $('appliance-title').textContent = it ? 'Edit ' + it.item : 'Add appliance';
    FIELDS.forEach(function (k) { form[k].value = it && it[k] != null ? it[k] : ''; });
    $('appliance-dialog').showModal();
  }

  $('appliance-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var body = { action: current ? 'applianceEdit' : 'applianceAdd' };
    FIELDS.forEach(function (k) { body[k] = f[k].value; });
    // Only send a serial that was changed here, so a save can't undo one added elsewhere.
    if (current && body.serial === (current.serial || '')) delete body.serial;
    if (current) { body.row = current.row; body.originalItem = current.item; }
    H.submitWith(f, $('appliance-dialog'), body, (current ? 'Saved ' : 'Added ') + f.item.value, load);
  });

  list.addEventListener('click', function (e) {
    var b = e.target.closest('[data-action]');
    if (!b || H.needsSheet()) return;
    var row = Number(b.dataset.row);
    var find = function () { return state.items.filter(function (it) { return it.row === row; })[0]; };
    var it = find();
    // Edit needs the real serial in the form, or saving would blank it out.
    if (b.dataset.action === 'edit' && it && (!it.hasSerial || it.serial)) { openDialog(it); return; }
    b.disabled = true;
    receive(H.save({ action: 'appliances' })).then(function () {
      var fresh = find();
      if (b.dataset.action === 'edit' && fresh && it && fresh.item === it.item) openDialog(fresh);
    }).catch(function (err) {
      b.disabled = false;
      if (err.message !== 'cancelled') H.toast(err.message);
    });
  });

  root.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.filter = state.filter === b.dataset.filter ? 'all' : b.dataset.filter;
      render();
    });
  });
  root.querySelector('input[type=search]').addEventListener('input', function (e) {
    state.search = e.target.value;
    render();
  });

  H.register('appliances', {
    title: 'Appliances',
    addLabel: 'Add appliance',
    onShow: load,
    onAdd: function () { openDialog(null); },
  });
})();
