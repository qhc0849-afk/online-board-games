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

test('lang=en chat：英文人设、参数不变', async () => {
  const calls = mockUpstream('Nice move!');
  const res = await handleAiChat(
    req({ lang: 'en', messages: [{ role: 'user', content: 'hello' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.temperature, 0.9);
  assert.equal(calls[0].body.max_tokens, 800);
  const system = calls[0].body.messages[0].content;
  assert.match(system, /in English/);
  assert.match(system, /short and lively/);
  assert.match(system, /xiangqi/);
  assert.doesNotMatch(system, /用中文/);
});

test('lang=en analyze：英文复盘、约 60 words、点名关键手、末尾建议', async () => {
  const calls = mockUpstream('Lost by missing the open four.');
  const res = await handleAiChat(
    req({ lang: 'en', mode: 'analyze', messages: [{ role: 'user', content: 'record…' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.temperature, 0.7);
  assert.equal(calls[0].body.max_tokens, 240);
  const system = calls[0].body.messages[0].content;
  assert.match(system, /review in English/);
  assert.match(system, /60 words/);
  assert.match(system, /name the key move/);
  assert.match(system, /end with one practical suggestion/);
  assert.doesNotMatch(system, /90字/);
});

test('lang=en guide：仍只输出 JSON，reason 英文短句约 12 words', async () => {
  const calls = mockUpstream('{"move":"H8","reason":"Take the center"}');
  const res = await handleAiChat(
    req({ lang: 'en', mode: 'guide', messages: [{ role: 'user', content: 'position…' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.temperature, 0.3);
  assert.equal(calls[0].body.max_tokens, 180);
  const system = calls[0].body.messages[0].content;
  assert.match(system, /only a single JSON object/);
  assert.match(system, /\{"move":"move","reason":/);
  assert.match(system, /12 words/);
  assert.match(system, /short sentence in English/);
  assert.doesNotMatch(system, /不超过30字/);
});

test('lang 缺省/非法回落中文', async () => {
  for (const lang of [undefined, 'zh', 'fr', 'EN', 123, null]) {
    const calls = mockUpstream('嘿');
    const body = { messages: [{ role: 'user', content: '你好' }] };
    if (lang !== undefined) body.lang = lang;
    const res = await handleAiChat(req(body), ENV);
    assert.equal(res.status, 200, `lang=${String(lang)}`);
    const system = calls[0].body.messages[0].content;
    assert.match(system, /你用中文和棋友聊天/, `lang=${String(lang)}`);
    assert.doesNotMatch(system, /in English/, `lang=${String(lang)}`);
  }
  // 非法 lang 下 analyze/guide 也回落中文版
  const callsA = mockUpstream('复盘');
  await handleAiChat(
    req({ lang: 'xx', mode: 'analyze', messages: [{ role: 'user', content: '棋谱…' }] }), ENV);
  assert.match(callsA[0].body.messages[0].content, /用中文写一段简短复盘/);
  const callsG = mockUpstream('{"move":"H8","reason":"占天元"}');
  await handleAiChat(
    req({ lang: 'xx', mode: 'guide', messages: [{ role: 'user', content: '局面…' }] }), ENV);
  assert.match(callsG[0].body.messages[0].content, /一句话理由，不超过30字/);
});

test('上游非 200 返回 502', async () => {
  globalThis.fetch = async () => new Response('boom', { status: 500 });
  const res = await handleAiChat(req({ messages: [{ role: 'user', content: 'hi' }] }), ENV);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'ai_upstream_error');
});

test('world 模式：世界棋局评析人设、temperature 0.7、max_tokens 520，中英双语', async () => {
  const calls = mockUpstream('算你牛逼，这局打得漂亮。');
  const res = await handleAiChat(
    req({ mode: 'world', messages: [{ role: 'user', content: '本局数据…' }] }), ENV);
  assert.equal(res.status, 200);
  assert.equal(calls[0].body.temperature, 0.7);
  assert.equal(calls[0].body.max_tokens, 520);
  assert.match(calls[0].body.messages[0].content, /世界棋局/);
  assert.match(calls[0].body.messages[0].content, /算你牛逼/);
  assert.match(calls[0].body.messages[0].content, /不要编造/);
  const callsEn = mockUpstream('Fair play, you smashed it.');
  await handleAiChat(
    req({ mode: 'world', lang: 'en', messages: [{ role: 'user', content: 'game data…' }] }), ENV);
  assert.equal(callsEn[0].body.max_tokens, 520);
  assert.match(callsEn[0].body.messages[0].content, /World Conquest/);
  assert.match(callsEn[0].body.messages[0].content, /Fair play, you smashed it/);
  assert.doesNotMatch(callsEn[0].body.messages[0].content, /[一-鿿]/);
});
