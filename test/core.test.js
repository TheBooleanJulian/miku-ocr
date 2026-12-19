import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_IMAGE_BYTES, chunkText, escapeCodeBlock, formatReply, imageFrom, ocrRequest, parseTranslateArg } from '../core.js';

test('translate argument parsing', () => {
  assert.deepEqual(parseTranslateArg(''), { action: 'show' });
  assert.deepEqual(parseTranslateArg(undefined), { action: 'show' });
  assert.deepEqual(parseTranslateArg('OFF'), { action: 'off' });
  assert.deepEqual(parseTranslateArg('jp'), { action: 'set', code: 'ja' });
  assert.deepEqual(parseTranslateArg('zh-TW'), { action: 'set', code: 'zh' });
  assert.deepEqual(parseTranslateArg('Mandarin'), { action: 'set', code: 'zh' });
  assert.deepEqual(parseTranslateArg('klingon'), { action: 'unknown' });
});

test('ocr request picks use case and prompt', () => {
  assert.equal(ocrRequest(null).useCase, 'ocr-transcribe');
  assert.match(ocrRequest(null).system, /\[NO_TEXT_FOUND\]/);
  const t = ocrRequest('ja');
  assert.equal(t.useCase, 'ocr-translate');
  assert.match(t.system, /translate it into\nJapanese/);
  assert.equal(t.instruction, 'Translate the text in this image into Japanese.');
  assert.equal(ocrRequest('xx').useCase, 'ocr-transcribe'); // stale value falls back
});

test('image selection: largest photo under the cap, image documents, size limit', () => {
  assert.deepEqual(imageFrom({ photo: [{ file_id: 's' }, { file_id: 'b' }] }), { fileId: 'b', mime: 'image/jpeg' });
  assert.equal(imageFrom({ photo: [{ file_id: 's', file_size: 10 }, { file_id: 'huge', file_size: MAX_IMAGE_BYTES + 1 }] }).fileId, 's');
  assert.deepEqual(imageFrom({ document: { file_id: 'd', mime_type: 'image/png', file_size: 100 } }), { fileId: 'd', mime: 'image/png' });
  assert.equal(imageFrom({ document: { file_id: 'd', mime_type: 'image/png', file_size: MAX_IMAGE_BYTES + 1 } }).tooBig, true);
  assert.equal(imageFrom({ document: { file_id: 'd', mime_type: 'application/pdf' } }), null);
  assert.equal(imageFrom({ text: 'hi' }), null);
});

test('reply formatting: sentinels, escaping, chunking', () => {
  assert.match(formatReply('[NO_TEXT_FOUND]')[0].text, /couldn't find any readable text/);
  assert.match(formatReply('[UNSUPPORTED_LANGUAGE]')[0].text, /only languages Miku reads/);
  assert.match(formatReply('')[0].text, /clearer photo/);
  assert.equal(escapeCodeBlock('a\\b`c'), 'a\\\\b\\`c');
  const one = formatReply('hello `x`');
  assert.equal(one.length, 1);
  assert.equal(one[0].parse_mode, 'MarkdownV2');
  assert.equal(one[0].text, '```\nhello \\`x\\`\n```');
  const many = formatReply('a'.repeat(8000));
  assert.equal(many.length, 3);
  assert.ok(many[0].text.startsWith('Part 1/3\n```'));
  assert.ok(many.every((m) => m.text.length <= 4096));
  assert.equal(chunkText('😀'.repeat(5), 2).length, 3); // never splits an emoji
});
