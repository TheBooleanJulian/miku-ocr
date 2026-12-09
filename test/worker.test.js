// node --test   The webhook flow of worker.js against a real (embedded) Postgres: PGlite runs schema.sql, and a small
// adapter gives it the postgres.js tagged-template shape (env.SQL, as bot-core/db allows). The gateway binding is a fake,
// and global fetch is stubbed for Telegram.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { _resetRateLimits } from 'thebooleanjulian-bot-core';
import worker from '../worker.js';

let pg;
before(async () => {
  pg = new PGlite();
  await pg.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
});
beforeEach(async () => {
  _resetRateLimits();
  await pg.exec('truncate miku_ocr.chat_settings');
});

const sql = async (strings, ...values) => {
  const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
  return (await pg.query(text, values)).rows;
};
sql.end = async () => {};

function setup({ reply = 'Hello there', gatewayStatus = 200, photoFails = false } = {}) {
  const calls = [];
  const llm = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('api.telegram.org/file/')) return new Response(new Uint8Array([0xff, 0xd8, 0xff]));
    if (u.includes('api.telegram.org')) {
      const method = u.split('/').pop();
      calls.push({ method, body: JSON.parse(init.body || '{}') });
      if (method === 'sendPhoto' && photoFails) return Response.json({ ok: false, description: 'bad photo' }, { status: 400 });
      if (method === 'getFile') return Response.json({ ok: true, result: { file_path: 'photos/x.jpg' } });
      return Response.json({ ok: true, result: { message_id: 1 } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    SQL: sql, BOT_TOKEN: '123:abc', WEBHOOK_SECRET: 's3', BOT_USERNAME: 'mikuocrbot',
    LLM: {
      fetch: async (_u, init) => {
        llm.push({ useCase: init.headers['X-TBJ-Use-Case'], service: init.headers['X-TBJ-Service'], body: JSON.parse(init.body) });
        if (gatewayStatus !== 200) return Response.json({ error: { code: 'all_providers_failed' } }, { status: gatewayStatus });
        return Response.json({ choices: [{ message: { content: reply } }] });
      }
    }
  };
  return { env, calls, llm };
}

const post = async (env, update, secret = 's3') => {
  const tasks = [];
  const res = await worker.fetch(new Request('https://x/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update) }), env, { waitUntil: (p) => tasks.push(p) });
  await Promise.all(tasks);
  return res;
};
const msg = (fields, from = 42) => ({ update_id: 1, message: { message_id: 10, from: { id: from }, chat: { id: 42, type: 'private' }, ...fields } });
const text = (t) => msg({ text: t });
const photo = () => msg({ photo: [{ file_id: 'small' }, { file_id: 'big' }] });
const sent = (calls) => calls.filter((c) => c.method === 'sendMessage').map((c) => c.body.text);

test('rejects a webhook without the secret', async () => {
  const { env, calls } = setup();
  assert.equal((await post(env, text('/start'), 'wrong')).status, 403);
  assert.equal(calls.length, 0);
});

test('/start sends the logo with the intro, falling back to text', async () => {
  let s = setup();
  await post(s.env, text('/start'));
  assert.equal(s.calls[0].method, 'sendPhoto');
  assert.match(s.calls[0].body.caption, /I'm Miku OCR/);
  s = setup({ photoFails: true });
  await post(s.env, text('/help@mikuocrbot'));
  assert.match(sent(s.calls)[0], /I'm Miku OCR/);
});

test('photo is transcribed through the gateway and returned as a code block', async () => {
  const { env, calls, llm } = setup({ reply: 'Line 1\nLine `2`' });
  await post(env, photo());
  assert.equal(llm.length, 1);
  assert.equal(llm[0].service, 'miku-ocr');
  assert.equal(llm[0].useCase, 'ocr-transcribe');
  const user = llm[0].body.messages[1].content;
  assert.equal(user[0].text, 'Transcribe the text in this image.');
  assert.match(user[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(calls.find((c) => c.method === 'getFile').body.file_id, 'big');
  const last = calls.filter((c) => c.method === 'sendMessage').at(-1).body;
  assert.equal(last.parse_mode, 'MarkdownV2');
  assert.equal(last.text, '```\nLine 1\nLine \\`2\\`\n```');
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 2); // intro + result
});

test('/translate is remembered per chat and switches the use case', async () => {
  const { env, llm, calls } = setup({ reply: 'こんにちは' });
  await post(env, text('/translate jp'));
  assert.match(sent(calls).at(-1), /translate images into Japanese/);
  await post(env, text('/translate'));
  assert.match(sent(calls).at(-1), /ON — Miku is translating into Japanese/);
  await post(env, photo());
  assert.equal(llm[0].useCase, 'ocr-translate');
  assert.match(llm[0].body.messages[0].content, /translate it into\nJapanese/);
  await post(env, text('/translate off'));
  assert.equal((await pg.query('select count(*)::int as n from miku_ocr.chat_settings')).rows[0].n, 0);
  await post(env, photo());
  assert.equal(llm[1].useCase, 'ocr-transcribe');
  await post(env, text('/translate klingon'));
  assert.match(sent(calls).at(-1), /doesn't recognise that language/);
});

test('sentinels, gateway failure, big files and other messages', async () => {
  let s = setup({ reply: '[NO_TEXT_FOUND]' });
  await post(s.env, photo());
  assert.match(sent(s.calls).at(-1), /couldn't find any readable text/);

  s = setup({ gatewayStatus: 502 });
  await post(s.env, photo());
  assert.match(sent(s.calls).at(-1), /Miku dropped the page/);

  s = setup();
  await post(s.env, msg({ document: { file_id: 'd', mime_type: 'image/png', file_size: 9 * 1024 * 1024 } }));
  assert.match(sent(s.calls).at(-1), /a bit big for Miku \(9\.0MB\)/);
  assert.equal(s.llm.length, 0);

  s = setup();
  await post(s.env, text('hello'));
  assert.match(sent(s.calls).at(-1), /Send Miku a photo/);
  await post(s.env, text('/unknown'));
  assert.equal(sent(s.calls).length, 1); // unknown commands stay quiet
});

test('images are rate limited per user', async () => {
  const { env, llm, calls } = setup();
  for (let i = 0; i < 6; i++) await post(env, photo());
  assert.equal(llm.length, 5);
  assert.match(sent(calls).at(-1), /needs a breather/);
});

test('healthz reports postgres and the gateway', async () => {
  const { env } = setup();
  const res = await worker.fetch(new Request('https://x/healthz'), env, { waitUntil() {} });
  const body = await res.json();
  assert.equal(body.checks.postgres, 'ok');
  assert.equal(body.checks.gateway, 'ok');
});
