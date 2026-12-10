// Client-side unlock for the ITG account maps.
// See tools/build.mjs for how the vault is produced.
(function () {
  'use strict';

  var SESSION_KEY = 'itg-maps-session';
  var vault = JSON.parse(document.getElementById('vault').textContent);
  var subtle = window.crypto && window.crypto.subtle;

  var el = {
    login: document.getElementById('login'),
    card: document.querySelector('.login-card'),
    form: document.getElementById('login-form'),
    pw: document.getElementById('login-pw'),
    reveal: document.getElementById('login-reveal'),
    btn: document.getElementById('login-btn'),
    msg: document.getElementById('login-msg'),
    app: document.getElementById('app'),
    pick: document.getElementById('acct-pick'),
    select: document.getElementById('acct-select'),
    accounts: document.getElementById('accounts'),
    signout: document.getElementById('signout'),
  };

  // ---------- crypto helpers ----------
  function fromB64(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function decrypt(key, box) {
    return subtle
      .decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct))
      .then(function (buf) { return new TextDecoder().decode(buf); });
  }
  function deriveKey(password) {
    var k = vault.kdf;
    return subtle
      .importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return subtle.deriveKey(
          { name: 'PBKDF2', hash: k.hash, salt: fromB64(k.salt), iterations: k.iterations },
          base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      });
  }
  // Try each slot in turn; AES-GCM rejects any slot not made for this password.
  function openSlot(key) {
    var i = 0;
    function next() {
      if (i >= vault.slots.length) return Promise.reject(new Error('bad-password'));
      return decrypt(key, vault.slots[i++]).then(JSON.parse, next);
    }
    return next();
  }
  function importAccountKey(b64) {
    return subtle.importKey('raw', fromB64(b64), 'AES-GCM', false, ['decrypt']);
  }
  // Account blobs carry no ids in clear: find each one by trying the key.
  function openAccount(grant) {
    return importAccountKey(grant.key).then(function (key) {
      var i = 0;
      function next() {
        if (i >= vault.accounts.length) return Promise.reject(new Error('missing-account'));
        return decrypt(key, vault.accounts[i++]).then(JSON.parse, next);
      }
      return next();
    });
  }
  function unlock(grants) {
    return Promise.all(grants.map(openAccount));
  }

  // ---------- session (this tab only; cleared on sign out or tab close) ----------
  function saveSession(grants) {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ build: vault.build, accounts: grants })); } catch (e) {}
  }
  function loadSession() {
    try {
      var s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      return s && s.build === vault.build ? s.accounts : null;
    } catch (e) { return null; }
  }
  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  // ---------- login UI ----------
  function setBusy(on) {
    el.btn.disabled = on;
    el.btn.querySelector('.login-btn-txt').textContent = on ? 'Unlocking…' : 'Unlock';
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
    var pw = el.pw.value;
    if (!pw) { showError('Enter your password.'); return; }
    if (!subtle) { showError('This browser cannot decrypt the page. Try an up-to-date Chrome, Edge, Safari or Firefox.'); return; }
    setBusy(true);
    el.msg.textContent = '';
    deriveKey(pw)
      .then(openSlot)
      .then(function (slot) {
        return unlock(slot.accounts).then(function (accts) {
          saveSession(slot.accounts);
          el.pw.value = '';
          enter(accts);
        });
      })
      .catch(function (err) {
        setBusy(false);
        showError(err && err.message === 'bad-password'
          ? 'That password didn’t work. Check it and try again.'
          : 'Something went wrong while unlocking. Please refresh and try again.');
      });
  });

  el.signout.addEventListener('click', function () {
    clearSession();
    // Reload so no decrypted content stays in memory or the DOM.
    location.replace(location.pathname);
  });

  // ---------- unlocked app ----------
  function enter(accts) {
    el.accounts.innerHTML = accts.map(function (a) { return a.html; }).join('');
    el.select.innerHTML = '';
    accts.forEach(function (a) {
      var o = document.createElement('option');
      o.value = a.domId;
      o.textContent = a.label;
      el.select.appendChild(o);
    });
    el.pick.hidden = accts.length < 2;
    document.body.classList.remove('locked');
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

  // ---------- start ----------
  var saved = loadSession();
  if (saved && subtle) {
    unlock(saved).then(enter, function () { clearSession(); el.pw.focus(); });
  } else {
    el.pw.focus();
  }
})();
