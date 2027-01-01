// Shared pieces: config, helpers, talking to the Apps Script, the
// once-per-device passcode, and switching between pages.
(function () {
  'use strict';

  var cfg = window.HOUSE_APP_CONFIG || {};
  var DAY = 24 * 60 * 60 * 1000;
  var $ = function (id) { return document.getElementById(id); };

  // ---- text and dates ------------------------------------------------------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function money(n) {
    return '$' + Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
  }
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
  function fmtDate(d) {
    return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  }
  function isoDate(d) {
    return d ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : '';
  }
  function isoToday() { return isoDate(new Date()); }
  function daysBetween(a, b) { return Math.round((b - a) / DAY); }

  // ---- small UI helpers ----------------------------------------------------
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 3000);
  }
  function banner(text, isError) {
    var b = $('banner');
    if (!text) { b.hidden = true; return; }
    b.textContent = text;
    b.className = 'banner' + (isError ? ' error' : '');
    b.hidden = false;
  }
  function formError(form, text) {
    var p = form.querySelector('.form-error');
    p.textContent = text;
    p.hidden = !text;
  }
  function setUpdated() {
    $('updated').textContent = cfg.scriptUrl
      ? 'Updated ' + new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : 'Sample data';
  }
  function needsSheet() {
    if (cfg.scriptUrl) return false;
    toast('Connect your Google Sheet first (see SETUP.md)');
    return true;
  }

  // ---- talking to the Apps Script -----------------------------------------
  function get(params) {
    var qs = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
    }).join('&');
    return fetch(cfg.scriptUrl + (cfg.scriptUrl.indexOf('?') === -1 ? '?' : '&') + qs)
      .then(readJson);
  }

  function post(body) {
    // No Content-Type header, so the browser sends text/plain and skips the
    // CORS preflight that Apps Script can't answer.
    return fetch(cfg.scriptUrl, { method: 'POST', body: JSON.stringify(body) }).then(readJson);
  }

  function readJson(r) {
    return r.json().catch(function () {
      // An HTML error page instead of JSON usually means the script in the
      // sheet is an older version.
      throw new Error('The script in your Google Sheet needs updating. See SETUP.md.');
    }).then(function (data) {
      if (!data.ok) throw new Error(data.error || 'Something went wrong');
      return data;
    });
  }

  // ---- once-per-device passcode -------------------------------------------
  var KEY_PASS = 'houseApp.passcode';
  var KEY_PERSON = 'houseApp.person';
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  // Sends a change with this device's passcode and person. Asks for them
  // first if needed, and again if the saved passcode stops working.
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

  function isUnlocked() { return !!(store.get(KEY_PASS) && store.get(KEY_PERSON)); }

  var unlockWaiter = null;
  function unlock() {
    if (isUnlocked()) return Promise.resolve();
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
      pages[currentPage].onShow(); // drop anything only unlocked devices can see
      toast('This device will ask for the passcode next time');
    };
  }

  // Submits a dialog's form through save(), keeping the dialog open on errors.
  function submitWith(form, dialog, body, doneText, after) {
    var btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    formError(form, '');
    save(body)
      .then(function () {
        dialog.close();
        toast(doneText);
        if (after) after();
      })
      .catch(function (err) {
        if (err.message !== 'cancelled') formError(form, err.message);
      })
      .then(function () { btn.disabled = false; });
  }

  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { b.closest('dialog').close(); });
  });

  // ---- pages ---------------------------------------------------------------
  // Each page registers { title, addLabel, onShow, onAdd }.
  var pages = {};
  var currentPage = null;

  function register(name, page) { pages[name] = page; }

  function show(name) {
    if (!pages[name]) name = 'maintenance';
    currentPage = name;
    Object.keys(pages).forEach(function (n) { $('view-' + n).hidden = n !== name; });
    document.querySelectorAll('.nav a').forEach(function (a) {
      var on = a.getAttribute('href') === '#' + name;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('add-btn').textContent = '+ ' + pages[name].addLabel;
    document.title = pages[name].title + ' · House';
    banner('');
    pages[name].onShow();
  }

  // Sends the weekly summary email right away (same as the Thursday one).
  $('send-email').addEventListener('click', function () {
    if (needsSheet()) return;
    var btn = $('send-email');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    save({ action: 'sendEmail' })
      .then(function () { toast('Update email sent'); })
      .catch(function (err) { if (err.message !== 'cancelled') toast(err.message); })
      .then(function () {
        btn.disabled = false;
        btn.textContent = 'Email the weekly update now';
      });
  });

  function start() {
    $('add-btn').addEventListener('click', function () {
      if (!needsSheet()) pages[currentPage].onAdd();
    });
    window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });
    renderDevice();
    show(location.hash.slice(1));
  }

  window.House = {
    cfg: cfg, $: $, esc: esc, plural: plural, money: money,
    parseDate: parseDate, addMonths: addMonths, today: today, fmtDate: fmtDate,
    isoDate: isoDate, isoToday: isoToday, daysBetween: daysBetween,
    toast: toast, banner: banner, formError: formError, setUpdated: setUpdated, needsSheet: needsSheet,
    get: get, save: save, isUnlocked: isUnlocked, submitWith: submitWith,
    register: register, start: start,
  };
})();
