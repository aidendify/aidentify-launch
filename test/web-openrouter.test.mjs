import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webSearch } from '../lib/web.js';
import { aiScope } from '../lib/llm.js';

test('web search: no Tavily key → OpenRouter web plugin with cited results, its cost logged; all providers failing throws', async () => {
  const saved = { ...process.env }, realFetch = globalThis.fetch, calls = [];
  delete process.env.TAVILY_API_KEY; process.env.OPENROUTER_API_KEY = 'or-test'; process.env.OPENROUTER_BASE_URL = 'https://or.test/api/v1';
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).startsWith('https://or.test')) {
      const b = JSON.parse(init.body); assert.deepEqual(b.plugins[0].id, 'web');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Agencies in Hyderabad [a](https://a.example/x).', annotations: [
        { type: 'url_citation', url_citation: { url: 'https://a.example/x', title: 'A page', content: 'Facts from A.' } },
        { type: 'url_citation', url_citation: { url: 'https://a.example/x', title: 'dup' } },
        { type: 'url_citation', url_citation: { url: 'https://b.example/y', title: 'B page', start_index: 0, end_index: 20 } }] } }],
        usage: { prompt_tokens: 900, completion_tokens: 120, cost: 0.021 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('nope', { status: 403 });
  };
  try {
    const seen = [];
    const res = await aiScope({ record: (u) => seen.push(u) }, () => webSearch('digital marketing agencies Hyderabad', 6));
    assert.equal(res.length, 2); assert.equal(res[0].url, 'https://a.example/x'); assert.equal(res[0].text, 'Facts from A.'); assert.equal(res[1].title, 'B page');
    assert.equal(calls.length, 1, 'DuckDuckGo is not asked when OpenRouter answered');
    assert.ok(seen.some((u) => u.costUsd === 0.021 && /openrouter-web/.test(u.model)), 'the web search cost is logged as usage');
    globalThis.fetch = async () => new Response('down', { status: 503 });
    await assert.rejects(webSearch('anything', 3), /OpenRouter web search answered 503; web search answered 503/);
  } finally { globalThis.fetch = realFetch; process.env = saved; }
});
