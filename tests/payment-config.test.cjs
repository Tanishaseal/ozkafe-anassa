const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadModule(name, env, fetch) {
  const source = fs.readFileSync('src/lib/' + name + '.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const api = {};
  new Function('exports', 'require', 'process', 'fetch', outputText)(api, require, { env }, fetch);
  return api;
}

test('Production accepts test credentials only and blocks live checkout before any network call', async () => {
  const env = { VERCEL_ENV: 'production', RAZORPAY_KEY_SECRET: 'fixture', RAZORPAY_KEY_ID: 'rzp_test_fixture' };
  let calls = 0;
  const offline = () => { calls++; throw Error('Unexpected request'); };
  const server = loadModule('razorpay', env, offline);
  const client = loadModule('razorpayClient', env, offline);
  assert.equal(server.razorpayConfig().keyId, 'rzp_test_fixture');
  for (const keyId of ['rzp_live_fixture', '', 'invalid']) {
    env.RAZORPAY_KEY_ID = keyId;
    await assert.rejects(server.razorpayRequest('/orders', {}), /test payments are not configured/);
    await assert.rejects(client.payWithRazorpay({ keyId }, {}), /Only test payments/);
  }
  assert.equal(calls, 0);
});
