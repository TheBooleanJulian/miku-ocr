// Pure helpers for Miku OCR: prompts, language parsing, picking the image, formatting the reply.
// No I/O here, so test/core.test.js covers it without stubs. Wording is carried over unchanged from the Python bot.

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // the gateway's cap for ocr-transcribe / ocr-translate
export const CHUNK = 3800;                     // Telegram messages cap at 4096 chars

// Languages Miku can read and translate between: code -> name used in prompts and replies.
export const LANGUAGES = {"en": "English", "ja": "Japanese", "zh": "Chinese"};

// Accepted spellings for /translate, normalised to a LANGUAGES key.
export const LANGUAGE_ALIASES = { "en": "en", "eng": "en", "english": "en", "ja": "ja", "jp": "ja", "jpn": "ja", "japanese": "ja", "zh": "zh", "cn": "zh", "chinese": "zh", "mandarin": "zh", "zh-cn": "zh", "zh-tw": "zh", "zh-hans": "zh", "zh-hant": "zh" };

export const NO_TEXT = '[NO_TEXT_FOUND]';
export const UNSUPPORTED = '[UNSUPPORTED_LANGUAGE]';

export const TRANSCRIBE_SYSTEM_PROMPT = `You are the OCR engine behind a Telegram bot called Miku OCR.
Your only job is to transcribe text visible in the supplied image, exactly and
completely, with no commentary. Supported languages are English, Japanese, and
Chinese.

Rules:
- Output ONLY the transcribed text. No preamble, no "Here's the text:", no summary.
- Preserve original line breaks, paragraph breaks, and reading order as closely as
  reasonably possible for plain text.
- Do not translate, correct spelling/grammar, or paraphrase. Transcribe verbatim,
  including typos, as long as they are actually in the image.
- If the image contains no legible text at all, output exactly:
  [NO_TEXT_FOUND]
- If the image contains legible text but it is not English, Japanese, or Chinese,
  output exactly:
  [UNSUPPORTED_LANGUAGE]
- Ignore decorative elements, logos, and watermarks unless they contain the only
  text present.
- Never wrap the output in markdown code fences or quotes yourself.
`;

export const translateSystemPrompt = (targetName) => `You are the OCR + translation engine behind a Telegram bot called Miku OCR.
Your job is to read text visible in the supplied image and translate it into
${targetName}. The image text will be in English, Japanese, or Chinese.

Rules:
- Output ONLY the ${targetName} translation. No preamble, no notes, no echoing
  the original text, no commentary.
- If the text in the image is already in ${targetName}, output it verbatim
  (transcribed, not paraphrased) rather than "translating" it into itself.
- Preserve original line breaks and paragraph structure as closely as
  reasonably possible for plain text.
- If the image contains no legible text at all, output exactly:
  [NO_TEXT_FOUND]
- If the image contains legible text but it is not English, Japanese, or Chinese,
  output exactly:
  [UNSUPPORTED_LANGUAGE]
- Ignore decorative elements, logos, and watermarks unless they contain the only
  text present.
- Never wrap the output in markdown code fences or quotes yourself.
`;

export const MIKU_INTROS = [
  "Miku's taking a look~ 🔍",
  "Scanning with full concentration... 🎧",
  "Give Miku a second to read this properly...",
  "Miku's zooming in on the details~",
  "Reading pixel by pixel, just for you~",
  "Miku's eyes are locked on the screen! 👀",
  "Let Miku decode this real quick...",
  "Booting up Miku's OCR module~ 💻",
  "Hmm, let Miku squint at this for a sec...",
  "Miku's on the case! 🕵️‍♀️",
  "Analyzing text with 39% more enthusiasm~",
  "Miku's reading glasses are on 🤓",
  "One moment, Miku's parsing the pixels...",
  "Miku's putting her whole heart into this scan~",
  "Extracting text at maximum concentration! 🎤",
  "Miku's brain.exe is processing...",
  "Give Miku a beat to read this~ 🎵",
  "Scanning in progress, please stand by...",
  "Miku's got her thinking cap on 🧢",
  "Let's see what this image is hiding~",
  "Miku's tuning her focus like a vocal track 🎶",
  "Reading time! Miku's favorite~",
  "Miku's carefully tracing every letter...",
  "Just a moment, Miku's in the zone~",
  "Miku's scanning circuits are warming up...",
  "Text detection loading... 39% cuter than usual~",
  "Miku's giving this her full attention 💚",
  "Peering closely at the image~",
  "Miku's on a reading spree! 📖",
  "Decoding characters one by one...",
  "Miku's vision mode: activated 👁️",
  "Hold tight, Miku's making sense of this~",
  "Miku's double-checking every word...",
  "Scanning like it's a live performance! 🎤",
  "Miku's got this, just a sec~",
  "Bringing the text into focus...",
  "Miku's translating pixels into words~",
  "Reading with full determination! 💪",
  "Miku's almost done taking it all in~"
];

export const pick = (list, rand = Math.random) => list[Math.floor(rand() * list.length)];

// The use case, system prompt and instruction for one image, given the chat's translate target (null = transcribe).
export function ocrRequest(target) {
  if (target && LANGUAGES[target]) {
    const name = LANGUAGES[target];
    return { useCase: 'ocr-translate', system: translateSystemPrompt(name), instruction: `Translate the text in this image into ${name}.` };
  }
  return { useCase: 'ocr-transcribe', system: TRANSCRIBE_SYSTEM_PROMPT, instruction: 'Transcribe the text in this image.' };
}

// /translate argument -> { action: 'show' | 'off' | 'set' | 'unknown', code? }
export function parseTranslateArg(arg) {
  const a = String(arg || '').trim().toLowerCase();
  if (!a) return { action: 'show' };
  if (['off', 'none', 'disable', 'stop'].includes(a)) return { action: 'off' };
  const code = LANGUAGE_ALIASES[a];
  return code ? { action: 'set', code } : { action: 'unknown' };
}

// The image to read from a message: the largest photo size, or an image document. tooBig = document over the cap.
export function imageFrom(message) {
  if (message.photo?.length) {
    // Telegram's sizes come smallest first; take the largest that fits the cap (file_size can be missing).
    const fits = message.photo.filter((p) => !p.file_size || p.file_size <= MAX_IMAGE_BYTES);
    const p = (fits.length ? fits : message.photo).at(-1);
    return { fileId: p.file_id, mime: 'image/jpeg' };
  }
  const d = message.document;
  if (d && String(d.mime_type || '').startsWith('image/')) {
    if ((d.file_size || 0) > MAX_IMAGE_BYTES) return { tooBig: true, sizeMb: d.file_size / (1024 * 1024) };
    return { fileId: d.file_id, mime: d.mime_type };
  }
  return null;
}

export function chunkText(text, size = CHUNK) {
  const chars = Array.from(text); // never split a surrogate pair (emoji, rare CJK)
  if (chars.length <= size) return [text];
  const out = [];
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''));
  return out;
}

// Inside a MarkdownV2 pre block only backtick and backslash need escaping.
export const escapeCodeBlock = (text) => text.replace(/\\/g, '\\\\').replace(/`/g, '\\`');

// The model's reply -> the messages to send back (each with parse_mode when it is a code block).
export function formatReply(text) {
  const t = String(text || '').trim();
  if (t === NO_TEXT) return [{ text: "Miku looked closely but couldn't find any readable text in that image. 🎧" }];
  if (t === UNSUPPORTED) {
    return [{ text: "Miku can see text in there, but it's not English, Japanese, or Chinese — and those are the only languages Miku reads for now. 🌐" }];
  }
  if (!t) return [{ text: "Hmm, Miku couldn't make anything out of that one. Maybe try a clearer photo?" }];
  const chunks = chunkText(t);
  return chunks.map((chunk, i) => ({
    text: `${chunks.length === 1 ? '' : `Part ${i + 1}/${chunks.length}\n`}\`\`\`\n${escapeCodeBlock(chunk)}\n\`\`\``,
    parse_mode: 'MarkdownV2'
  }));
}
