// Login screen, account maps and (for exec users) the exec pages with a top nav.
// The server (api/) checks the password and returns only what that password may see.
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
    topnav: document.getElementById('topnav'),
    links: document.getElementById('topnav-links'),
    topSignout: document.getElementById('topnav-signout'),
    mapsView: document.getElementById('view-process-maps'),
    docViews: document.getElementById('doc-views'),
  };

  // ---------- browser details for the activity log ----------
  // Standard details any site can read: no fingerprinting (canvas, WebGL, audio, fonts).
  var clientHeader = '';
  function collectClient() {
    var n = navigator, c = {};
    try {
      c.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      c.langs = (n.languages && n.languages.length ? n.languages : [n.language]).join(', ');
      c.screen = screen.width + '×' + screen.height;
      c.viewport = window.innerWidth + '×' + window.innerHeight;
      c.dpr = window.devicePixelRatio;
      c.colourDepth = screen.colorDepth;
      c.touchPoints = n.maxTouchPoints;
      if (n.hardwareConcurrency) c.cores = n.hardwareConcurrency;
      if (n.deviceMemory) c.memoryGb = n.deviceMemory;
      if (n.connection && n.connection.effectiveType) c.connection = n.connection.effectiveType;
      c.colourScheme = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      c.cookies = n.cookieEnabled;
      c.doNotTrack = n.doNotTrack === '1' || window.doNotTrack === '1';
      if (document.referrer) c.referrer = document.referrer.split('?')[0];
    } catch (e) {}
    var uad = n.userAgentData;
    var more = uad && uad.getHighEntropyValues
      ? uad.getHighEntropyValues(['platformVersion', 'model']).then(function (v) {
        c.platform = uad.platform; c.mobile = uad.mobile;
        if (v.platformVersion) c.platformVersion = v.platformVersion;
        if (v.model) c.model = v.model;
      }, function () {})
      : Promise.resolve();
    return more.then(function () {
      try { clientHeader = btoa(unescape(encodeURIComponent(JSON.stringify(c)))); } catch (e) {}
    });
  }
  // Wait at most a moment for the details, so sign-in is never held up.
  var clientReady = Promise.race([collectClient(), new Promise(function (r) { setTimeout(r, 300); })]);

  function api(path, body) {
    return clientReady.then(function () {
      var headers = body ? { 'Content-Type': 'application/json' } : {};
      if (clientHeader) headers['X-ITG-Client'] = clientHeader;
      return fetch('/api/' + path, {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        headers: headers,
        body: body ? JSON.stringify(body) : undefined,
      });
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
      .catch(function (err) {
        if (window.console) console.error(err);
        setBusy(false);
        showError('Can’t reach the server. Check your connection and try again.');
      });
  });

  function signOut() {
    setHint(false);
    api('logout', {}).then(go, go);
    function go() { location.replace(location.pathname); }
  }
  el.signout.addEventListener('click', signOut);
  el.topSignout.addEventListener('click', signOut);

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
    document.body.classList.remove('locked', 'checking', 'resuming');
    setHint(true);
    el.login.hidden = true;
    el.app.hidden = false;
    initMaps();
    var pages = data.pages && data.pages.length ? data.pages : null;
    if (!pages && data.admin) pages = [{ id: 'process-maps', title: 'Process maps', maps: true }];
    if (pages) initNav(pages, !!data.admin);
    window.scrollTo(0, 0);
  }

  // ---------- exec users: top nav and one view per page ----------
  function initNav(pages, admin) {
    document.body.classList.add('has-nav');
    el.topnav.hidden = false;
    el.signout.hidden = true; // the nav bar has its own
    var views = {};

    pages.forEach(function (p) {
      var a = document.createElement('a');
      a.className = 'topnav-link';
      a.href = '#' + p.id;
      a.textContent = p.title;
      el.links.appendChild(a);
      if (p.maps) { views[p.id] = { page: p, link: a, el: el.mapsView }; return; }

      var v = document.createElement('section');
      v.className = 'doc-view';
      v.id = 'view-' + p.id;
      v.setAttribute('aria-label', p.title);
      v.hidden = true;
      if (!p.ready) {
        var box = document.createElement('div');
        box.className = 'doc-empty';
        var h = document.createElement('h1');
        h.textContent = p.title;
        var t = document.createElement('p');
        t.textContent = 'Not published yet.';
        box.appendChild(h);
        box.appendChild(t);
        v.appendChild(box);
      }
      el.docViews.appendChild(v);
      views[p.id] = { page: p, link: a, el: v };
    });

    // Admin only: the activity log, last in the bar.
    if (admin && window.ITGActivity) {
      var a = document.createElement('a');
      a.className = 'topnav-link topnav-admin';
      a.href = '#activity';
      a.textContent = 'Activity';
      el.links.appendChild(a);
      var av = document.createElement('section');
      av.className = 'doc-view act-view';
      av.id = 'view-activity';
      av.setAttribute('aria-label', 'Activity');
      av.hidden = true;
      el.docViews.appendChild(av);
      views.activity = { page: { id: 'activity', title: 'Activity', activity: true }, link: a, el: av };
    }

    function show() {
      var id = location.hash.slice(1);
      if (!views[id]) id = pages[0].id;
      Object.keys(views).forEach(function (k) {
        var on = k === id;
        views[k].el.hidden = !on;
        if (on) views[k].link.setAttribute('aria-current', 'page'); else views[k].link.removeAttribute('aria-current');
      });
      var cur = views[id];
      // Load a page's frame the first time it is shown, so it is measured at its real width.
      if (cur.page.ready && !cur.frame) cur.frame = mountFrame(cur.el, cur.page);
      // The activity log reloads each time it is opened.
      if (cur.page.activity) (cur.act || (cur.act = window.ITGActivity.mount(cur.el, api))).load();
      document.title = cur.page.title + ' · ITG';
      cur.link.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', show);
    show();
  }

  // Each exec page loads from /api/page/<id> into a sandboxed frame. Its own scripts run
  // there, but on a throwaway origin: it cannot reach the session, the API or this page.
  // A small helper the server adds to the page reports its height (the frame grows to
  // fit, so the window scrolls) and asks the window to scroll for in-page links.
  var frames = [];
  function mountFrame(view, page) {
    var f = document.createElement('iframe');
    f.className = 'doc-frame';
    f.title = page.title;
    f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.src = '/api/page/' + encodeURIComponent(page.id);
    view.appendChild(f);
    frames.push(f);
    return f;
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d.itgPage !== 'string' || typeof d.value !== 'number' || !isFinite(d.value)) return;
    var f = null;
    for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === e.source) f = frames[i];
    if (!f) return;
    if (d.itgPage === 'height') {
      f.style.height = Math.min(Math.max(Math.ceil(d.value), 100), 200000) + 'px';
    } else if (d.itgPage === 'scroll') {
      var top = f.getBoundingClientRect().top + window.pageYOffset + d.value - el.topnav.offsetHeight;
      window.scrollTo(0, Math.max(0, top - (d.value > 0 ? 12 : 0)));
    }
  });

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
  // The session cookie is HttpOnly, so the page cannot see it. A plain marker cookie
  // (no secret in it) says whether this browser signed in recently. Without it, the
  // password box shows straight away instead of waiting for the server, which can take
  // a few seconds to wake up. The session check still runs, which also wakes the server
  // while the password is typed.
  var HINT = 'itg_signed_in';
  function setHint(on) {
    document.cookie = HINT + '=' + (on ? '1' : '') + '; Path=/; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : '') + (on ? '' : '; Max-Age=0');
  }
  var resuming = new RegExp('(?:^|;\\s*)' + HINT + '=1').test(document.cookie);

  function showLogin() {
    setHint(false);
    document.body.classList.remove('checking', 'resuming');
    el.pw.focus();
  }

  if (resuming) document.body.classList.add('resuming');
  else showLogin();

  api('session').then(function (r) {
    if (r.status === 200) {
      // Signed in after all: open the app, unless someone has started typing a password.
      if (resuming || !el.pw.value) enter(r.data);
    } else if (resuming) {
      showLogin();
    }
  }, function () { if (resuming) showLogin(); });
})();
