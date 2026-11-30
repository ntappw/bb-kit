// 27.11.2026 Тесты: расширение файла по типу звука; живое распознавание – только с VOICE_LIVE=<путь к wav> (модель из VOICE_MODEL).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const load = async file => {
  let source = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  source = source.replace("from './whisper-worker'", `from '${new URL('./.test-worker.mjs', import.meta.url).href}'`);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
};
const workerSource = ts.transpileModule(fs.readFileSync(new URL('./whisper-worker.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
fs.writeFileSync(new URL('./.test-worker.mjs', import.meta.url), workerSource);
const { WhisperWorker, findUv } = await import('./.test-worker.mjs');
const { extensionFor, tempRoot } = await load('./server.ts');
const { join } = await import('node:path');
const { tmpdir } = await import('node:os');

test('audio file extension from name or MIME type', () => {
  assert.equal(extensionFor('audio/webm;codecs=opus', ''), '.webm');
  assert.equal(extensionFor('audio/ogg', ''), '.ogg');
  assert.equal(extensionFor('audio/x-wav', ''), '.wav');
  assert.equal(extensionFor('', 'voice.M4A'), '.m4a');
  assert.equal(extensionFor('application/octet-stream', ''), '.webm');
});

// 30.11.2026 Папка для временных файлов и кэша: BB_LOCAL_VOICE_DIR, иначе временная папка системы.
test('temp root follows BB_LOCAL_VOICE_DIR', () => {
  assert.equal(tempRoot({ BB_LOCAL_VOICE_DIR: 'D:\\voice' }), 'D:\\voice');
  assert.equal(tempRoot({ BB_LOCAL_VOICE_DIR: '  ' }), tmpdir());
  assert.equal(tempRoot({}), tmpdir());
});

test('uv is found', { skip: !findUv() && 'uv не установлен' }, () => {
  assert.ok(findUv(), 'uv не найден');
});

test('live transcription', { skip: !process.env.VOICE_LIVE, timeout: 600000 }, async () => {
  const root = tempRoot();
  const worker = new WhisperWorker({
    uvPath: findUv(), workDir: join(root, 'bb-voice-test'), hfHome: join(root, 'hf_cache'),
    model: process.env.VOICE_MODEL ?? 'small', threads: 4, language: 'ru', beam: 1,
  });
  try {
    let t = Date.now();
    await worker.start();
    console.log(`загрузка модели: ${((Date.now() - t) / 1000).toFixed(1)} с`);
    for (let i = 0; i < 2; i++) {
      t = Date.now();
      const text = await worker.transcribe(process.env.VOICE_LIVE, null, 300000);
      console.log(`распознавание ${i + 1}: ${((Date.now() - t) / 1000).toFixed(1)} с: ${text}`);
      assert.ok(text.length > 10);
    }
  } finally {
    worker.stop();
  }
});
