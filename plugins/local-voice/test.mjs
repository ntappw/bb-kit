// 27.11.2026 Тесты: расширение файла по типу звука; живое распознавание – только с VOICE_LIVE=<путь к звуку>.
// 02.12.2026 Две модели: живой тест гоняет обе или одну из VOICE_ENGINE (gigaam, whisper).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const load = async file => {
  let source = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  source = source.replace("from './worker'", `from '${new URL('./.test-worker.mjs', import.meta.url).href}'`);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
};
const workerSource = ts.transpileModule(fs.readFileSync(new URL('./worker.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
fs.writeFileSync(new URL('./.test-worker.mjs', import.meta.url), workerSource);
const { ModelWorker, engines, engineByService, findUv, uvArgs } = await import('./.test-worker.mjs');
const { extensionFor, tempRoot, engineForSelection } = await load('./server.ts');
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

// 02.12.2026 Id сервисов: local-whisper сохранен для тех, кто уже выбрал его; local-gigaam раньше по алфавиту.
test('engines map to service ids', () => {
  assert.equal(engines.gigaam.serviceId, 'local-gigaam');
  assert.equal(engines.whisper.serviceId, 'local-whisper');
  assert.equal(engineByService('local-gigaam')?.id, 'gigaam');
  assert.equal(engineByService('codex'), undefined);
});

// 02.12.2026 torch для процессора на Linux; на Windows и macOS – обычный PyPI.
test('uv arguments pin GigaAM and pick CPU torch on Linux', () => {
  const linux = uvArgs(engines.gigaam, 'w.py', 'cache', 4, 'linux');
  const windows = uvArgs(engines.gigaam, 'w.py', 'cache', 4, 'win32');
  assert.ok(linux.includes('--index'));
  assert.equal(linux[linux.indexOf('--index-strategy') + 1], 'unsafe-best-match');
  assert.ok(!windows.includes('--index'));
  assert.ok(!windows.includes('--index-strategy'));
  assert.ok(windows.some(arg => /GigaAM\/archive\/[0-9a-f]{40}\.zip$/.test(arg)));
  assert.deepEqual(windows.slice(-6), ['python', '-I', 'w.py', 'v4_rnnt', '4', 'cache']);
  assert.ok(!uvArgs(engines.whisper, 'w.py', 'cache', 4, 'linux').includes('--index'));
});

test('model kept in memory follows the voice selection', () => {
  const services = [
    { pluginId: 'bb-ai', id: 'bb', automaticRank: 1, status: { ready: false }, tasks: ['voice'] },
    { pluginId: 'local-voice', id: 'local-gigaam', automaticRank: 2, status: { ready: true }, tasks: ['voice'] },
    { pluginId: 'local-voice', id: 'local-whisper', automaticRank: 3, status: { ready: true }, tasks: ['voice'] },
    { pluginId: 'provider-codex', id: 'codex', automaticRank: 4, status: { ready: true }, tasks: ['voice'] },
  ];
  const service = (pluginId, serviceId) => ({ mode: 'service', pluginId, serviceId });
  assert.equal(engineForSelection(service('local-voice', 'local-whisper'), services, 'local-voice'), 'whisper');
  assert.equal(engineForSelection(service('local-voice', 'local-gigaam'), services, 'local-voice'), 'gigaam');
  assert.equal(engineForSelection(service('provider-codex', 'codex'), services, 'local-voice'), null);
  assert.equal(engineForSelection({ mode: 'off' }, services, 'local-voice'), null);
  assert.equal(engineForSelection({ mode: 'automatic' }, services, 'local-voice'), 'gigaam');
  const cloudReady = services.map(s => (s.id === 'bb' ? { ...s, status: { ready: true } } : s));
  assert.equal(engineForSelection({ mode: 'automatic' }, cloudReady, 'local-voice'), null);
});

test('uv is found', { skip: !findUv() && 'uv не установлен' }, () => {
  assert.ok(findUv(), 'uv не найден');
});

// 02.12.2026 Остановка во время загрузки модели: на Windows python – внук uv и не должен пережить stop().
test('stop leaves no python process behind', { skip: (process.platform !== 'win32' || !findUv()) && 'только Windows с uv', timeout: 120000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { randomUUID } = await import('node:crypto');
  const workDir = join(tmpdir(), `bb-voice-stop-test-${randomUUID()}`);
  const engine = {
    ...engines.whisper, packages: [], script: 'import time\ntime.sleep(60)\n', downloaded: () => true,
  };
  const pythons = () => execFileSync('powershell', ['-NoProfile', '-Command',
    `@(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | ? { $_.CommandLine -like '*${workDir}*' }).Count`],
  { encoding: 'utf8' }).trim();
  const worker = new ModelWorker({ engine, uvPath: findUv(), workDir, cacheDir: workDir, threads: 1, language: null });
  worker.start().catch(() => undefined);
  const until = Date.now() + 60000;
  while (pythons() === '0' && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 500));
  assert.notEqual(pythons(), '0', 'python не запустился');
  worker.stop();
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.equal(pythons(), '0');
  fs.rmSync(workDir, { recursive: true, force: true });
});

for (const engine of Object.values(engines)) {
  const skip = !process.env.VOICE_LIVE || (process.env.VOICE_ENGINE && process.env.VOICE_ENGINE !== engine.id);
  test(`live transcription: ${engine.displayName}`, { skip, timeout: 900000 }, async () => {
    const root = tempRoot();
    const worker = new ModelWorker({
      engine, uvPath: findUv(), workDir: join(root, 'bb-voice-test'), cacheDir: join(root, engine.cacheName),
      threads: 4, language: 'ru', log: console.log,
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
}
