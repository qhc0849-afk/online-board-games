// ai-proxy 单元测试：mock 上游 fetch，验证三种 mode 的人设/参数注入与错误路径。
// 不连真实上游、不需要任何密钥。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleAiChat } from '../src/ai-proxy.ts';

const ENV = { AI_API_KEY: 'test-key', AI_ENDPOINT: 'https://example.invalid/' };

function req(body, method = 'POST') {
  return new Request('https://site.invalid/api/ai/chat', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}

function mockUpstream(reply = '好棋') {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: reply } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  return calls;
}

test('缺 env 返回 503 ai_not_configured', async () => {
  const res = await handleAiChat(req({ messages: [{ role: 'user', content: 'hi' }] }), {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'ai_not_configured');
});

test('非 POST 返回 405，非法 messages 返回 400', async () => {
  assert.equal((await handleAiChat(req(null, 'GET'), ENV)).status, 405);
  assert.equal((await handleAiChat(req({ messages: [] }), ENV)).status, 400);
  assert.equal((await handleAiChat(req({ messages: [{ role: 'system', content: 'x' }] }), ENV)).status, 400);
});

test('chat 模式（缺省）：人设注入、temperature 0.9、max_tokens 800', async () => {
  const calls = mockUpstream('嘿');
  const res = await handleAiChat(req({ messages: [{ role: 'user', content: '你好' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).reply, '嘿');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.invalid/v1/chat/completions');
  assert.equal(calls[0].body.temperature, 0.9);
  assert.equal(calls[0].body.max_tokens, 800);
  assert.equal(calls[0].body.messages[0].role, 'system');
  assert.match(calls[0].body.messages[0].content, /棋”天大圣/);
});

test('analyze 模式：复盘人设、max_tokens 240', async () => {
  const calls = mockUpstream('输在没堵冲四。');
  const res = await handleAiChat(
    req({ mode: 'analyze', messages: [{ role: 'user', content: '棋谱…' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.max_tokens, 240);
  assert.equal(calls[0].body.temperature, 0.7);
  assert.match(calls[0].body.messages[0].content, /复盘/);
});

test('guide 模式：JSON 人设、temperature 0.3、max_tokens 180', async () => {
  const calls = mockUpstream('{"move":"H8","reason":"占天元"}');
  const res = await handleAiChat(
    req({ mode: 'guide', messages: [{ role: 'user', content: '局面…' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.max_tokens, 180);
  assert.equal(calls[0].body.temperature, 0.3);
  assert.match(calls[0].body.messages[0].content, /JSON/);
});

test('未知 mode 回落 chat', async () => {
  const calls = mockUpstream('嘿');
  await handleAiChat(req({ mode: 'nope', messages: [{ role: 'user', content: '你好' }] }), ENV);
  assert.equal(calls[0].body.max_tokens, 800);
});

test('上游非 200 返回 502', async () => {
  globalThis.fetch = async () => new Response('boom', { status: 500 });
  const res = await handleAiChat(req({ messages: [{ role: 'user', content: 'hi' }] }), ENV);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'ai_upstream_error');
});
