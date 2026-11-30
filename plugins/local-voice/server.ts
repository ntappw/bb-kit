// 27.11.2026 Локальный голосовой ввод: сервис распознавания речи для bb на faster-whisper, без аккаунтов и интернета.
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { WhisperWorker, findUv } from './whisper-worker';

// 27.11.2026 small – компромисс скорости и качества на процессоре без видеокарты; medium точнее, но в 2-3 раза медленнее.
export const modelName = 'small';
const timeoutMs = 60 * 1000;

// 30.11.2026 Временные файлы и кэш моделей – в папке из BB_LOCAL_VOICE_DIR, если переменная задана
// (например, на диске, где больше места), иначе во временной папке системы.
export function tempRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.BB_LOCAL_VOICE_DIR?.trim() || tmpdir();
}

const uvMissing = 'Нет uv: установите его (Windows: winget install astral-sh.uv; macOS и Linux: curl -LsSf https://astral.sh/uv/install.sh | sh) и выполните bb plugin reload local-voice';

export function extensionFor(type: string, name: string): string {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1];
  if (fromName) return '.' + fromName.toLowerCase();
  const subtype = /^audio\/([a-z0-9-]+)/i.exec(type)?.[1]?.toLowerCase();
  const map: Record<string, string> = { webm: '.webm', ogg: '.ogg', wav: '.wav', 'x-wav': '.wav', mpeg: '.mp3', mp4: '.m4a', aac: '.aac' };
  return (subtype && map[subtype]) ?? '.webm';
}

export default function plugin(bb: BbPluginApi) {
  const uvPath = findUv();
  const root = tempRoot();
  const workDir = join(root, 'bb-voice');
  const worker = uvPath ? new WhisperWorker({
    uvPath,
    workDir,
    hfHome: join(root, 'hf_cache'),
    model: modelName,
    threads: 4,
    language: 'ru',
    beam: 1,
    log: message => bb.log.info(message),
  }) : null;
  // 27.11.2026 bb ждет распознавание не дольше 10 с, а загрузка модели – 15-60 с: модель держим в памяти всегда,
  // процесс поднимаем при старте плагина и при каждом запросе статуса, если он упал.
  const warm = () => {
    if (worker && !worker.running) worker.start().catch(error => bb.log.warn(String(error)));
  };
  const touch = warm;
  warm();

  bb.experimental_aiServices.register({
    id: 'local-whisper',
    displayName: `Локальный Whisper (${modelName})`,
    async status() {
      if (!worker) return { ready: false, message: uvMissing };
      warm();
      return { ready: true };
    },
    async transcribe(audio, { signal, hint }) {
      if (!worker) throw new Error(uvMissing);
      mkdirSync(workDir, { recursive: true });
      const file = join(workDir, `${randomUUID()}${extensionFor(audio.type, audio.name ?? '')}`);
      writeFileSync(file, Buffer.from(await audio.arrayBuffer()));
      touch();
      try {
        const work = worker.transcribe(file, hint, timeoutMs);
        if (!signal) return await work;
        return await Promise.race([work, new Promise<string>((_, reject) => {
          if (signal.aborted) reject(new Error('Отменено'));
          signal.addEventListener('abort', () => reject(new Error('Отменено')), { once: true });
        })]);
      } finally {
        touch();
        try { rmSync(file, { force: true }); } catch { /* 27.11.2026 Файл занят – останется во временной папке. */ }
      }
    },
  });

  bb.log.info(uvPath ? `Локальный голосовой ввод: uv ${uvPath}, модель ${modelName}` : 'Локальный голосовой ввод: uv не найден');
  return () => worker?.stop();
}
