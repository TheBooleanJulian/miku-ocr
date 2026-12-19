-- miku-ocr (Telegram OCR bot on Cloudflare Workers): one row per chat that has turned translate mode on.
-- No images or transcripts are stored. A chat with no row transcribes (the default).
-- App role: miku_ocr_app (password via scripts/provision.mjs miku_ocr).
-- The Worker repo keeps an identical copy as schema.sql for its tests: change both together.

create schema if not exists miku_ocr;

create table if not exists miku_ocr.chat_settings (
  chat_id          text primary key,
  translate_target text not null check (translate_target in ('en', 'ja', 'zh')),
  updated_at       timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'miku_ocr_app') then
    create role miku_ocr_app nologin;
  end if;
end $$;

revoke all on schema miku_ocr from public;
grant usage on schema miku_ocr to miku_ocr_app;
grant select, insert, update, delete on all tables in schema miku_ocr to miku_ocr_app;
alter default privileges in schema miku_ocr grant select, insert, update, delete on tables to miku_ocr_app;
