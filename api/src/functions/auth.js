'use strict';

// Azure Functions (v4 Node model) wrappers around ../core.js.
const { app } = require('@azure/functions');
const core = require('../core');

function adapt(handler) {
  return async (request) => {
    const headers = {};
    for (const [k, v] of request.headers) headers[k.toLowerCase()] = v;
    const body = request.method === 'POST' ? await request.text() : '';
    const res = await handler({ headers, body, params: request.params || {} });
    return { status: res.status, headers: res.headers, body: res.body };
  };
}

app.http('login', { methods: ['POST'], authLevel: 'anonymous', route: 'login', handler: adapt(core.login) });
app.http('session', { methods: ['GET'], authLevel: 'anonymous', route: 'session', handler: adapt(core.session) });
app.http('page', { methods: ['GET'], authLevel: 'anonymous', route: 'page/{id}', handler: adapt(core.pageView) });
app.http('logout', { methods: ['POST'], authLevel: 'anonymous', route: 'logout', handler: adapt(core.logout) });
