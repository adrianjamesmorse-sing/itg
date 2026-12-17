// Activity page (admin users only; the server refuses the data to anyone else).
// Shows sign-ins, returns, sign-outs and failed attempts with IP, place and device.
(function () {
  'use strict';

  var EVENTS = {
    'sign-in': 'Signed in',
    'returned': 'Returned',
    'sign-out': 'Signed out',
    'failed': 'Wrong password',
    'blocked': 'Blocked',
  };
  var EVENT_HELP = {
    'returned': 'Opened the site while still signed in (at most one entry per 30 minutes)',
    'failed': 'Someone typed a password that matches no one',
    'blocked': 'Too many wrong passwords from this IP address',
  };
  var PAGE_SIZE = 100;
  var TZ = 'Europe/London';

  // ---------- small DOM helper ----------
  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  // ---------- formatting ----------
  var fmtDate = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  var fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }); // yyyy-mm-dd
  function when(iso) { return fmtDate.format(new Date(iso)); }
  function dayOf(iso) { return fmtDay.format(new Date(iso)); }
  function ago(iso) {
    var s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 60) return 'just now';
    var m = s / 60, hrs = m / 60, d = hrs / 24;
    if (m < 60) return Math.round(m) + ' min ago';
    if (hrs < 24) return Math.round(hrs) + ' hour' + (Math.round(hrs) === 1 ? '' : 's') + ' ago';
    if (d < 30) return Math.round(d) + ' day' + (Math.round(d) === 1 ? '' : 's') + ' ago';
    return 'on ' + fmtDate.format(new Date(iso)).split(',')[0];
  }
  function place(e) {
    var parts = [e.city, e.region, e.country || e.countryCode].filter(Boolean);
    return parts.filter(function (p, i) { return parts.indexOf(p) === i; }).join(', ');
  }
  function deviceLine(e) { return [e.browser, e.os].filter(Boolean).join(' · '); }
  function who(e) { return e.user || '—'; }

  function details(e) {
    var c = e.client || {};
    return [
      ['Time (UK)', when(e.time)],
      ['Time (UTC)', e.time.replace('T', ' ').slice(0, 19)],
      ['Who', who(e) + (e.admin ? ' (admin)' : '')],
      ['Event', (EVENTS[e.event] || e.event) + (EVENT_HELP[e.event] ? ' — ' + EVENT_HELP[e.event] : '')],
      ['IP address', e.ip],
      ['Location', place(e)],
      ['Network', [e.network, e.asn].filter(Boolean).join(' · ')],
      ['Host name', e.hostname],
      ['Privacy flags', e.privacy],
      ['IP time zone', e.ipTimezone],
      ['Browser', e.browser],
      ['Operating system', e.os],
      ['Device', e.device],
      ['Browser time zone', c.tz],
      ['Languages', c.langs || e.acceptLanguage],
      ['Screen', c.screen && (c.screen + (c.dpr ? ' @' + c.dpr + 'x' : '') + (c.colourDepth ? ', ' + c.colourDepth + '-bit colour' : ''))],
      ['Window', c.viewport],
      ['Touch points', c.touchPoints != null ? String(c.touchPoints) : ''],
      ['CPU cores', c.cores != null ? String(c.cores) : ''],
      ['Memory', c.memoryGb != null ? c.memoryGb + ' GB or more' : ''],
      ['Connection', c.connection],
      ['Colour scheme', c.colourScheme],
      ['Do Not Track', c.doNotTrack ? 'On' : ''],
      ['Came from', c.referrer],
      ['User agent', e.userAgent],
    ].filter(function (r) { return r[1]; });
  }

  // ---------- CSV ----------
  function csv(rows) {
    var cols = ['Time (UTC)', 'Who', 'Event', 'IP address', 'City', 'Region', 'Country', 'Network', 'ASN', 'Browser', 'OS', 'Device', 'Browser time zone', 'Languages', 'Screen', 'User agent'];
    function q(v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var lines = [cols.join(',')];
    rows.forEach(function (e) {
      var c = e.client || {};
      lines.push([e.time, e.user, EVENTS[e.event] || e.event, e.ip, e.city, e.region, e.country || e.countryCode, e.network, e.asn,
        e.browser, e.os, e.device, c.tz, c.langs || e.acceptLanguage, c.screen, e.userAgent].map(q).join(','));
    });
    return lines.join('\r\n');
  }
  function download(name, text) {
    var url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------- the page ----------
  function mount(root, api) {
    var state = { data: null, shown: PAGE_SIZE, open: {} };
    var f = {}; // filter controls

    var status = h('p', { class: 'act-status', role: 'status', 'aria-live': 'polite' });
    var cards = h('div', { class: 'act-cards' });
    var count = h('p', { class: 'act-count' });
    var tbody = h('tbody');
    var more = h('button', { type: 'button', class: 'act-btn act-more', hidden: true, text: 'Show more', onclick: function () { state.shown += PAGE_SIZE; render(); } });
    var foot = h('p', { class: 'act-foot' });

    function control(label, input) { return h('label', { class: 'act-field' }, [h('span', { text: label }), input]); }
    f.q = h('input', { type: 'search', placeholder: 'Search IP, place, device, anything…', 'aria-label': 'Search' });
    f.user = h('select');
    f.event = h('select');
    f.country = h('select');
    f.from = h('input', { type: 'date' });
    f.to = h('input', { type: 'date' });
    f.admin = h('input', { type: 'checkbox' });
    [f.q, f.from, f.to].forEach(function (x) { x.addEventListener('input', reset); });
    [f.user, f.event, f.country, f.admin].forEach(function (x) { x.addEventListener('change', reset); });
    function reset() { state.shown = PAGE_SIZE; render(); }

    var toolbar = h('div', { class: 'act-toolbar' }, [
      h('div', { class: 'act-search' }, [f.q]),
      control('Who', f.user),
      control('Event', f.event),
      control('Country', f.country),
      control('From', f.from),
      control('To', f.to),
      h('label', { class: 'act-check' }, [f.admin, h('span', { text: 'Include admin (Singulier)' })]),
      h('div', { class: 'act-actions' }, [
        h('button', { type: 'button', class: 'act-btn act-ghost', text: 'Clear', onclick: function () {
          f.q.value = ''; f.user.value = ''; f.event.value = ''; f.country.value = ''; f.from.value = ''; f.to.value = ''; f.admin.checked = false; reset();
        } }),
        h('button', { type: 'button', class: 'act-btn act-ghost', text: 'Refresh', onclick: load }),
        h('button', { type: 'button', class: 'act-btn', text: 'Export CSV', onclick: function () {
          download('itg-activity-' + dayOf(new Date().toISOString()) + '.csv', csv(filtered()));
        } }),
      ]),
    ]);

    var table = h('table', { class: 'act-table' }, [
      h('thead', null, [h('tr', null, ['When', 'Who', 'Event', 'IP address', 'Location', 'Network', 'Device'].map(function (t) { return h('th', { scope: 'col', text: t }); }))]),
      tbody,
    ]);

    root.appendChild(h('div', { class: 'shell act' }, [
      h('header', { class: 'act-head' }, [
        h('div', null, [
          h('h1', { class: 'title', text: 'Activity' }),
          h('p', { class: 'act-sub', text: 'Sign-ins and visits, newest first. Times are UK time.' }),
        ]),
      ]),
      status,
      h('h2', { class: 'act-h2', text: 'Last seen' }),
      cards,
      h('h2', { class: 'act-h2', text: 'Log' }),
      toolbar,
      count,
      h('div', { class: 'act-tablewrap' }, [table]),
      more,
      foot,
    ]));

    function options(sel, values, allLabel) {
      var cur = sel.value;
      sel.innerHTML = '';
      sel.appendChild(h('option', { value: '', text: allLabel }));
      values.forEach(function (v) { sel.appendChild(h('option', { value: v[0], text: v[1] })); });
      sel.value = values.some(function (v) { return v[0] === cur; }) ? cur : '';
    }

    function filtered() {
      if (!state.data) return [];
      var q = f.q.value.trim().toLowerCase();
      var from = f.from.value, to = f.to.value;
      return state.data.items.filter(function (e) {
        if (e.admin && !f.admin.checked && f.user.value !== e.user) return false;
        if (f.user.value === '(none)' ? e.user : (f.user.value && e.user !== f.user.value)) return false;
        if (f.event.value && e.event !== f.event.value) return false;
        if (f.country.value && (e.country || e.countryCode) !== f.country.value) return false;
        var d = dayOf(e.time);
        if (from && d < from) return false;
        if (to && d > to) return false;
        if (q) {
          var hay = [when(e.time), who(e), EVENTS[e.event], e.ip, place(e), e.network, e.asn, e.hostname, deviceLine(e), e.device, e.userAgent]
            .concat(Object.keys(e.client || {}).map(function (k) { return e.client[k]; })).join(' ').toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });
    }

    function renderCards() {
      cards.innerHTML = '';
      var items = state.data.items;
      // Everyone with a password, plus anyone in the log who has since been removed.
      var adminNames = {};
      (state.data.admins || []).forEach(function (n) { adminNames[n] = true; });
      items.forEach(function (e) { if (e.admin) adminNames[e.user] = true; });
      var names = (state.data.users || []).concat(state.data.admins || []);
      items.forEach(function (e) { if (e.user && names.indexOf(e.user) < 0) names.push(e.user); });
      names.filter(function (n) { return f.admin.checked || !adminNames[n]; }).forEach(function (n) {
        var last = null;
        for (var i = 0; i < items.length; i++) if (items[i].user === n && items[i].event !== 'sign-out') { last = items[i]; break; }
        var card = h('button', { type: 'button', class: 'act-card' + (last ? '' : ' never'), onclick: function () {
          f.user.value = n; reset(); table.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } }, [
          h('span', { class: 'act-card-name', text: n }),
          h('span', { class: 'act-card-when', text: last ? ago(last.time) : 'No visits in this period' }),
          last ? h('span', { class: 'act-card-meta', text: [place(last) || last.ip, deviceLine(last)].filter(Boolean).join(' · ') }) : null,
        ]);
        cards.appendChild(card);
      });
    }

    function render() {
      if (!state.data) return;
      var rows = filtered();
      renderCards();
      count.textContent = 'Showing ' + Math.min(rows.length, state.shown) + ' of ' + rows.length + ' matching entr' + (rows.length === 1 ? 'y' : 'ies') +
        ' (' + state.data.items.length + ' in the last ' + state.data.days + ' days' + (state.data.truncated ? ', newest 5,000 only' : '') + ')';
      tbody.innerHTML = '';
      if (!rows.length) tbody.appendChild(h('tr', null, [h('td', { colspan: 7, class: 'act-empty', text: 'No entries match these filters.' })]));
      rows.slice(0, state.shown).forEach(function (e) {
        var open = !!state.open[e.id];
        var tr = h('tr', { class: 'act-row ev-' + e.event + (open ? ' open' : ''), tabindex: 0, 'aria-expanded': String(open), onclick: toggle, onkeydown: function (k) {
          if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); toggle(); }
        } }, [
          h('td', { class: 'act-when' }, [h('span', { text: when(e.time) }), h('small', { text: ago(e.time) })]),
          h('td', { text: who(e) }),
          h('td', null, [h('span', { class: 'act-pill', title: EVENT_HELP[e.event] || '', text: EVENTS[e.event] || e.event })]),
          h('td', { class: 'act-mono', text: e.ip }),
          h('td', { text: place(e) || '—' }),
          h('td', { text: e.network || '—' }),
          h('td', null, [h('span', { text: deviceLine(e) }), h('small', { text: e.device || '' })]),
        ]);
        function toggle() { state.open[e.id] = !state.open[e.id]; render(); }
        tbody.appendChild(tr);
        if (open) {
          tbody.appendChild(h('tr', { class: 'act-detail' }, [h('td', { colspan: 7 }, [
            h('dl', null, details(e).reduce(function (acc, r) { acc.push(h('dt', { text: r[0] }), h('dd', { text: r[1] })); return acc; }, [])),
          ])]));
        }
      });
      more.hidden = rows.length <= state.shown;
    }

    function load() {
      status.textContent = 'Loading…';
      return api('activity?days=365').then(function (r) {
        if (r.status !== 200) {
          status.textContent = r.status === 403 ? 'Only the admin password can see activity.'
            : r.status === 401 ? 'Your session has ended. Reload the page and sign in again.'
            : r.data && r.data.error === 'config' ? 'Site setup problem: ' + r.data.detail + '.'
            : 'Couldn’t load activity. Try Refresh.';
          return;
        }
        if (!r.data.configured) {
          status.textContent = 'Activity logging isn’t switched on yet. Add the ACTIVITY_STORAGE setting in Azure (see the README).';
          return;
        }
        state.data = r.data;
        status.textContent = r.data.geo ? '' : 'Places aren’t shown because IPINFO_TOKEN isn’t set in Azure. IP addresses are still recorded.';
        var items = r.data.items;
        var users = (r.data.users || []).concat(r.data.admins || []);
        items.forEach(function (e) { if (e.user && users.indexOf(e.user) < 0) users.push(e.user); });
        options(f.user, users.sort().map(function (u) { return [u, u]; }).concat([['(none)', 'No one (failed or blocked)']]), 'Everyone');
        options(f.event, Object.keys(EVENTS).map(function (k) { return [k, EVENTS[k]]; }), 'All events');
        var countries = [];
        items.forEach(function (e) { var c = e.country || e.countryCode; if (c && countries.indexOf(c) < 0) countries.push(c); });
        options(f.country, countries.sort().map(function (c) { return [c, c]; }), 'All countries');
        foot.textContent = 'Entries are kept for ' + r.data.retentionDays + ' days.' + (r.data.geo ? ' IP location data by IPinfo.' : '') +
          ' Locations from IP addresses are approximate and can show the network’s location, or a VPN’s, rather than the person’s.';
        render();
      }, function () { status.textContent = 'Couldn’t reach the server. Try Refresh.'; });
    }

    return { load: load };
  }

  window.ITGActivity = { mount: mount };
})();
