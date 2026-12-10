// Login screen and account maps. The server (api/) checks the password and
// returns only the accounts that password may see.
(function () {
  'use strict';

  var el = {
    login: document.getElementById('login'),
    card: document.querySelector('.login-card'),
    form: document.getElementById('login-form'),
    pw: document.getElementById('login-pw'),
    reveal: document.getElementById('login-reveal'),
    btn: document.getElementById('login-btn'),
    msg: document.getElementById('login-msg'),
    app: document.getElementById('app'),
    header: document.getElementById('page-header'),
    pick: document.getElementById('acct-pick'),
    select: document.getElementById('acct-select'),
    accounts: document.getElementById('accounts'),
    signout: document.getElementById('signout'),
  };

  function api(path, body) {
    return fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, data: data }; });
    });
  }

  // ---------- login UI ----------
  function setBusy(on) {
    el.btn.disabled = on;
    el.btn.querySelector('.login-btn-txt').textContent = on ? 'Checking…' : 'Unlock';
  }
  function showError(text) {
    el.msg.textContent = text;
    el.pw.setAttribute('aria-invalid', 'true');
    el.card.classList.remove('shake');
    void el.card.offsetWidth;
    el.card.classList.add('shake');
    el.pw.select();
  }

  el.reveal.addEventListener('click', function () {
    var show = el.pw.type === 'password';
    el.pw.type = show ? 'text' : 'password';
    el.reveal.textContent = show ? 'Hide' : 'Show';
    el.reveal.setAttribute('aria-pressed', String(show));
    el.reveal.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    el.pw.focus();
  });
  el.pw.addEventListener('input', function () {
    el.pw.removeAttribute('aria-invalid');
    el.msg.textContent = '';
  });

  el.form.addEventListener('submit', function (e) {
    e.preventDefault();
    var pw = el.pw.value.trim();
    if (!pw) { showError('Enter your password.'); return; }
    setBusy(true);
    el.msg.textContent = '';
    api('login', { password: pw })
      .then(function (r) {
        if (r.status === 200) { el.pw.value = ''; enter(r.data); return; }
        setBusy(false);
        if (r.status === 401) showError('That password didn’t work. Check it and try again.');
        else if (r.status === 429) showError('Too many attempts. Try again in ' + (r.data.minutes || 15) + ' minute' + (r.data.minutes === 1 ? '' : 's') + '.');
        else if (r.data.error === 'config') showError('Site setup problem: ' + r.data.detail + '.');
        else showError('Something went wrong. Please try again shortly.');
      })
      .catch(function () {
        setBusy(false);
        showError('Can’t reach the server. Check your connection and try again.');
      });
  });

  el.signout.addEventListener('click', function () {
    api('logout', {}).then(go, go);
    function go() { location.replace(location.pathname); }
  });

  // ---------- unlocked app ----------
  function enter(data) {
    var style = document.createElement('style');
    style.textContent = data.style;
    document.head.insertBefore(style, document.head.querySelector('link[href="app.css"]'));
    el.header.outerHTML = data.header;
    el.accounts.innerHTML = data.accounts.map(function (a) { return a.html; }).join('');
    el.select.innerHTML = '';
    data.accounts.forEach(function (a) {
      var o = document.createElement('option');
      o.value = a.domId;
      o.textContent = a.label;
      el.select.appendChild(o);
    });
    el.pick.hidden = data.accounts.length < 2;
    document.body.classList.remove('locked', 'checking');
    el.login.hidden = true;
    el.app.hidden = false;
    initMaps();
    window.scrollTo(0, 0);
  }

  // Ported from the original page script: account picker, service-line tabs, expand/collapse.
  function initMaps() {
    function keyNav(list, fn) {
      list.forEach(function (t, i) {
        t.addEventListener('click', function () { fn(t); });
        t.addEventListener('keydown', function (e) {
          var d = e.key === 'ArrowRight' ? 1 : (e.key === 'ArrowLeft' ? -1 : 0);
          if (!d) return;
          e.preventDefault();
          var j = (i + d + list.length) % list.length;
          fn(list[j]);
          list[j].focus();
        });
      });
    }
    function show(p, on) {
      if (!p) return;
      p.classList.toggle('on', on);
      if (on) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
    }
    var accts = [].slice.call(el.accounts.querySelectorAll('section.acct'));
    function selAcct(id) {
      if (!document.getElementById(id)) return;
      accts.forEach(function (x) { show(x, x.id === id); });
      if (el.select.value !== id) el.select.value = id;
    }
    el.select.addEventListener('change', function () { selAcct(el.select.value); });
    selAcct(el.select.value);

    accts.forEach(function (acct) {
      var usable = [].slice.call(acct.querySelectorAll('.proc .tab.used'));
      function sel(t) {
        usable.forEach(function (x) {
          var on = x === t;
          x.setAttribute('aria-selected', on ? 'true' : 'false');
          x.tabIndex = on ? 0 : -1;
          show(document.getElementById(x.getAttribute('aria-controls')), on);
        });
      }
      if (usable.length) { keyNav(usable, sel); sel(usable[0]); }
    });

    [].slice.call(el.accounts.querySelectorAll('.panel')).forEach(function (p) {
      var btn = p.querySelector('.xall');
      if (!btn) return;
      var boxes = [].slice.call(p.querySelectorAll('details.box'));
      function sync() {
        btn.textContent = (boxes.length && boxes.every(function (b) { return b.open; })) ? 'Collapse all' : 'Expand all';
      }
      btn.addEventListener('click', function () {
        var all = boxes.every(function (b) { return b.open; });
        boxes.forEach(function (b) { b.open = !all; });
        sync();
      });
      boxes.forEach(function (b) { b.addEventListener('toggle', sync); });
    });
  }

  // ---------- start: reuse an existing session if there is one ----------
  function showLogin() {
    document.body.classList.remove('checking');
    el.pw.focus();
  }
  api('session').then(function (r) {
    if (r.status === 200) enter(r.data); else showLogin();
  }, showLogin);
})();
