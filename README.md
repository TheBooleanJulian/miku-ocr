<div align="center">

# Miku OCR

**A Telegram bot that reads text out of images — English, Japanese, or Chinese — and hands it back clean and copy-paste-ready, with optional translation between the three.**

![Version](https://img.shields.io/badge/version-0.6.0-00D4C8)
![Cloudflare Workers](https://img.shields.io/badge/-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)
![Telegram](https://img.shields.io/badge/-Telegram-26A5E4?logo=telegram&logoColor=white)

<!-- tbj:badges:start · managed by thebooleanjulian-brand — edits inside are overwritten -->
[![License](https://img.shields.io/badge/license-AGPLv3%20%2F%20Commercial-00E5FF)](LICENSE)
[![thebooleanjulian.dev](https://img.shields.io/badge/by-thebooleanjulian.dev-05060D)](https://thebooleanjulian.dev)
<!-- tbj:badges:end -->

</div>

---

![Hero screenshot](assets/miku%20ocr%20logo%20v1.png)

## What it does

Miku OCR is a Telegram bot that transcribes English, Japanese, or Chinese text from any image you send it. Forward a screenshot, paste a photo from clipboard, or drop an uncompressed file — Miku reads the text and returns it in a monospace block you can tap-and-hold to copy in one go. By default she just transcribes; send `/translate en`, `/translate ja`, or `/translate zh` to have her translate between the three languages instead, and `/translate off` to go back to transcribe-only.

Miku runs as a Cloudflare Worker. Telegram calls its webhook, and the vision model is reached through the fleet's LLM gateway ([thebooleanjulian-llm](https://github.com/TheBooleanJulian/thebooleanjulian-llm)), so the bot holds no provider keys. The only thing stored is each chat's `/translate` setting.

## Features

- Accepts photos sent directly, pasted from clipboard, or forwarded from other chats
- Also accepts images sent as Telegram "Document" (uncompressed) files
- Reads English, Japanese, and Chinese
- Optional translation between those three languages via `/translate <en|ja|zh>` (transcribe-only by default; `/translate off` to revert)
- Returns text in a monospace block for easy one-tap copying
- Uses Telegram's own compressed photo size (no re-encoding needed); uncompressed image files up to 5 MB
- Splits very long transcripts across multiple messages so nothing is truncated
- A few images per user per minute, so one heavy sender can't run up the model bill

## Tech Stack

| Layer | Choice |
|---|---|
| Bot | Cloudflare Worker (webhook), [thebooleanjulian-bot-core](https://github.com/TheBooleanJulian/thebooleanjulian-bot-core) JS edition |
| AI | Vision models through the [thebooleanjulian-llm](https://github.com/TheBooleanJulian/thebooleanjulian-llm) gateway (use cases `ocr-transcribe`, `ocr-translate`; Gemini → Claude → GPT fallback) |
| Data | Supabase Postgres via Hyperdrive, schema `miku_ocr` (translate mode per chat) |

## Screenshots

The Telegram chat itself is not shown here.

![Status page with uptime, version and commands](docs/screenshots/status.png)

## Quick Start

```bash
git clone https://github.com/TheBooleanJulian/miku-ocr
cd miku-ocr
npm install
npm test            # the whole webhook flow against an embedded Postgres, gateway and Telegram faked
```

## Going live

Model access needs no key: the Worker reaches the gateway through its `LLM` service binding, and the gateway knows the `miku-ocr` service.

1. **Database.** In `thebooleanjulian-db`: `node scripts/apply.mjs <supabase.env> --only 20261210090000`, then `node scripts/provision.mjs <supabase.env> miku_ocr <secrets/db>`. It prints a Hyperdrive id.
2. **Config.** Put that id in `wrangler.jsonc` and uncomment `hyperdrive` and `routes`. Set `BOT_USERNAME`.
3. **Secrets** (`npx wrangler secret put <NAME>`): `BOT_TOKEN` (from [@BotFather](https://t.me/BotFather)) and `WEBHOOK_SECRET` (any long random string). For `npx wrangler dev`, copy `.dev.vars.example` to `.dev.vars`.
4. **Deploy.** `npx wrangler deploy`, then open `/healthz`: both checks should say `ok`.
5. **Webhook.** `https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://miku-ocr.thebooleanjulian.dev/webhook&secret_token=<WEBHOOK_SECRET>`. This also stops the old polling bot from receiving updates, so shut down its Zeabur service.
6. Add the repo to `thebooleanjulian-bot-core/deploy/workers-fleet.json` so bot-core updates redeploy it.

## Project Structure

```
miku-ocr/
|-- worker.js          webhook, commands, gateway + database calls
|-- core.js            prompts, language parsing, reply formatting (pure)
|-- schema.sql         copy of the thebooleanjulian-db migration, for tests
|-- wrangler.jsonc
|-- test/
|-- index.html         landing page
`-- assets/
```

## Status / Roadmap

**Done**

- [x] Photo, clipboard paste, and forwarded image handling
- [x] Uncompressed file (Document) image handling
- [x] OCR with monospace output block
- [x] Image downscaling and JPEG re-encoding for cost control
- [x] Long transcript splitting across multiple messages
- [x] English, Japanese, and Chinese OCR
- [x] Optional translation between English, Japanese, and Chinese via `/translate`
- [x] Migrated from the Claude API to a self-hosted FreeLLMAPI proxy over free-tier providers
- [x] Ported to a Cloudflare Worker (webhook) on the fleet LLM gateway, with tests, CI and per-user rate limiting

**Planned / Suggestions**

- Table-aware / structured extraction for tabular images
- Export to an editable document format (Word / Google Docs)
- Batch handling for multiple images sent in one message/album
- Basic usage logging/dashboard (request volume, error rate) for operating at scale

## Changelog

Versioned with [semantic versioning](https://semver.org/) — MAJOR for breaking changes, MINOR for new features, PATCH for fixes.

- **v0.6.0** — *2026-12-10* — Ported from a Python polling bot on Zeabur to a Cloudflare Worker: webhook, model calls through the thebooleanjulian-llm gateway (no provider keys in the bot), `/translate` setting kept in Supabase, per-user rate limit, tests and CI. Large uncompressed images are no longer downscaled; files over 5 MB are refused
- **v0.5.0** — *2026-08-02* — Japanese and Chinese OCR support; optional `/translate` mode between English, Japanese, and Chinese; migrated from the Claude API to a self-hosted FreeLLMAPI proxy over free-tier providers
- **v0.4.0** — *2026-08-02* — Landing page ([index.html](index.html)); dual AGPLv3/commercial licensing; expanded roadmap
- **v0.3.1** — *2026-08-02* — Silenced the `httpx` logger so the bot token no longer leaks into request logs
- **v0.2.0** — *2026-08-02* — Renamed entry point from `bot.py` to `main.py` (Zeabur's default Python entry point); added logo asset
- **v0.1.0** — *2026-08-01* — Initial release: Telegram polling bot with Claude Haiku OCR, image downscaling, long-message splitting, and Miku-flavoured status messages

## Feedback

Found a bug or have a suggestion? [Submit it here](https://forms.gle/qRCimSyoosWyNwXdA).

<!-- tbj:license:start · managed by tbj-brand — edits inside are overwritten -->
## License

This project is dual licensed.

- **Community Edition** — [GNU Affero General Public License v3 (AGPLv3)](LICENSE). Free to use, modify, and self-host. If you distribute a modified version or run it as a network service, you must make the corresponding source available.
- **Commercial License** — for organisations that want to embed, modify, or distribute this software without AGPLv3's obligations. See [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).
<!-- tbj:license:end -->

<!-- tbj:footer:start · managed by thebooleanjulian-brand — edits inside are overwritten -->
---

<div align="center">
<sub>A fan project · Built by <a href="https://github.com/TheBooleanJulian">@TheBooleanJulian</a> · <a href="https://thebooleanjulian.dev">thebooleanjulian.dev</a></sub>
</div>
<!-- tbj:footer:end -->
