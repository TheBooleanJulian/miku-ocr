// Miku OCR on Cloudflare Workers.
//
//   POST /webhook   Telegram updates, checked against WEBHOOK_SECRET
//   GET  /healthz   bot-core health JSON (the bot-core fan-out gates on it); / and /status branded page
//
// Send, paste or forward an image: Miku reads the text through thebooleanjulian-llm (use case ocr-transcribe, or
// ocr-translate after /translate en|ja|zh) and replies with it in a copy-friendly code block.
// The only thing stored is each chat's translate target (schema miku_ocr, via Hyperdrive). Images and text are not kept.

import { log, api, verifyWebhook, parseCommand, rateLimit, healthz, statusPage, serveBrand } from 'thebooleanjulian-bot-core';
import { withDb, dbCheck } from 'thebooleanjulian-bot-core/db';
import { LANGUAGES, MIKU_INTROS, formatReply, imageFrom, ocrRequest, parseTranslateArg, pick } from './core.js';

const SERVICE = 'miku-ocr';
const LOGO_URL = 'https://raw.githubusercontent.com/TheBooleanJulian/miku-ocr/main/assets/miku%20ocr%20logo%20v1.png';

const START_TEXT =
  "Hi, I'm Miku OCR! 🎤📸\n\n" +
  'Send me a photo, paste an image, or forward one from another chat, and ' +
  "I'll read the text out of it for you — copy-paste ready. I can read " +
  'English, Japanese, and Chinese.\n\n' +
  'By default I just transcribe what\'s in the image. Send /translate en, ' +
  '/translate ja, or /translate zh to have me translate into that language ' +
  'instead — /translate off switches back to transcribe-only.\n\n' +
  'Table extraction and editable docs are coming soon!';

// ── model (thebooleanjulian-llm, over its service binding) ─────────────────
async function readImage(env, target, dataUrl) {
  if (!env.LLM) throw new Error('LLM binding missing');
  const { useCase, system, instruction } = ocrRequest(target);
  const res = await env.LLM.fetch('https://llm/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-TBJ-Service': SERVICE, 'X-TBJ-Use-Case': useCase },
    body: JSON.stringify({
      max_tokens: 4096,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: [{ type: 'text', text: instruction }, { type: 'image_url', image_url: { url: dataUrl } }] }
      ]
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`gateway ${res.status} ${data?.error?.code || ''} trace ${res.headers.get('x-tbj-trace-id') || '-'}`);
  return String(data.choices?.[0]?.message?.content || '').trim();
}

// ── storage (schema miku_ocr) ──────────────────────────────────────────────
const store = {
  target: async (env, chatId) =>
    (await withDb(env, null, (sql) => sql`select translate_target from miku_ocr.chat_settings where chat_id = ${String(chatId)}`))[0]
      ?.translate_target ?? null,
  setTarget: (env, chatId, code) => withDb(env, null, (sql) => sql`
    insert into miku_ocr.chat_settings (chat_id, translate_target) values (${String(chatId)}, ${code})
    on conflict (chat_id) do update set translate_target = excluded.translate_target, updated_at = now()`),
  clearTarget: (env, chatId) => withDb(env, null, (sql) => sql`delete from miku_ocr.chat_settings where chat_id = ${String(chatId)}`)
};

// ── telegram ───────────────────────────────────────────────────────────────
const send = (env, chatId, text, extra = {}) => api(env, 'sendMessage', { chat_id: chatId, text, ...extra });

async function download(env, fileId, mime) {
  const file = await api(env, 'getFile', { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`file download ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

async function onStart(env, chatId) {
  try {
    await api(env, 'sendPhoto', { chat_id: chatId, photo: LOGO_URL, caption: START_TEXT });
  } catch {
    await send(env, chatId, START_TEXT);
  }
}

async function onTranslate(env, chatId, arg) {
  const parsed = parseTranslateArg(arg);
  if (parsed.action === 'show') {
    const current = await store.target(env, chatId);
    return send(env, chatId, current
      ? `Translation mode is ON — Miku is translating into ${LANGUAGES[current]}.\n` +
        'Use /translate off to go back to transcribe-only, or /translate <en|ja|zh> to change the target language.'
      : 'Translation mode is OFF — Miku just transcribes text as-is.\n' +
        'Use /translate <en|ja|zh> to have Miku translate into that language instead, e.g. /translate ja');
  }
  if (parsed.action === 'off') {
    await store.clearTarget(env, chatId);
    return send(env, chatId, 'Translation mode is OFF. Miku will transcribe text as-is again. 📝');
  }
  if (parsed.action === 'unknown') {
    return send(env, chatId, "Miku doesn't recognise that language. Try /translate en, /translate ja, /translate zh, or /translate off.");
  }
  await store.setTarget(env, chatId, parsed.code);
  return send(env, chatId, `Translation mode is ON — Miku will translate images into ${LANGUAGES[parsed.code]} from now on. 🌐`);
}

async function onImage(env, chatId, image) {
  if (image.tooBig) {
    return send(env, chatId, `That file's a bit big for Miku (${image.sizeMb.toFixed(1)}MB). Try sending it under 5MB.`);
  }
  await send(env, chatId, pick(MIKU_INTROS));
  await api(env, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  let text;
  try {
    const target = await store.target(env, chatId).catch((err) => {
      log.warn('translate mode lookup failed, transcribing', { error: err.message });
      return null;
    });
    text = await readImage(env, target, await download(env, image.fileId, image.mime));
  } catch (err) {
    log.error('OCR failed', { chat_id: chatId, error: err.message });
    return send(env, chatId, 'Ah, Miku dropped the page! Something went wrong reading that image — mind trying again?');
  }
  for (const m of formatReply(text)) await send(env, chatId, m.text, m.parse_mode ? { parse_mode: m.parse_mode } : {});
}

// Model calls cost money now (the free pool has no vision model): a few images per user per minute is plenty.
const limitedImage = rateLimit((ctx) => onImage(ctx.env, ctx.chatId, ctx.image), {
  calls: 5, period: 60, key: 'image',
  message: '⏳ Miku needs a breather — try again in a minute.',
  reply: (ctx, text) => send(ctx.env, ctx.chatId, text)
});

async function onMessage(env, message) {
  const chatId = message.chat.id;
  const cmd = parseCommand(message.text, env.BOT_USERNAME);
  if (cmd) {
    if (cmd.name === 'start' || cmd.name === 'help') return onStart(env, chatId);
    if (cmd.name === 'translate') return onTranslate(env, chatId, cmd.args.split(/\s+/)[0]);
  }
  const image = imageFrom(message);
  if (image) return limitedImage({ env, chatId, from: message.from, image });
  if (cmd) return undefined; // unknown command: stay quiet, as before
  return send(env, chatId, "Send Miku a photo or a forwarded image and I'll transcribe the text for you! 📸");
}

async function handleUpdate(env, update) {
  try {
    if (update.message) await onMessage(env, update.message);
  } catch (err) {
    // Never let one bad update fail the webhook: Telegram would retry it forever.
    log.error('update failed', { update_id: update.update_id, error: err.message });
  }
}

// ── http ───────────────────────────────────────────────────────────────────
export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);

    const brand = serveBrand(request);
    if (brand) return brand;
    if (pathname === '/healthz') {
      return healthz(env, { checks: { postgres: await dbCheck(env, ctx), gateway: env.LLM ? 'ok' : 'FAIL: LLM binding missing' } });
    }
    if (pathname === '/' || pathname === '/status') {
      return statusPage(env, {
        name: 'Miku OCR',
        username: env.BOT_USERNAME ? `@${env.BOT_USERNAME}` : '',
        icon: '📸',
        description: 'Send, paste or forward an image: Miku reads the English, Japanese or Chinese text in it and hands it back copy-paste ready, or translates it.',
        ok: (await dbCheck(env, ctx)) === 'ok',
        commands: [['/start', 'What Miku does'], ['/translate en|ja|zh', 'Translate instead of transcribing'], ['/translate off', 'Back to transcribe-only']]
      });
    }
    if (pathname === '/webhook' && request.method === 'POST') {
      if (!verifyWebhook(request, env)) return new Response('forbidden', { status: 403 });
      const update = await request.json().catch(() => null);
      if (update) ctx.waitUntil(handleUpdate(env, update));
      return new Response('ok');
    }
    return new Response('not found', { status: 404 });
  }
};
