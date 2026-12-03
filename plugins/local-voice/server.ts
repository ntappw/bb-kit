// 27.11.2026 Локальный голосовой ввод: сервис распознавания речи для bb без аккаунтов и интернета.
// 02.12.2026 Две модели – два сервиса голосового ввода: GigaAM-v4 (local-gigaam) и Whisper small (local-whisper).
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { ModelWorker, engineByService, engines, findUv, type EngineId } from './worker';

const timeoutMs = 60 * 1000;
// 02.12.2026 Как часто сверяться с выбором в Settings → AI services, когда bb спрашивает статус сервиса.
const selectionCheckMs = 30 * 1000;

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

export type VoiceSelection =
  | { mode: 'automatic' }
  | { mode: 'off' }
  | { mode: 'service'; pluginId: string; serviceId: string };

export interface ServiceInfo {
  pluginId: string;
  id: string;
  automaticRank: number | null;
  status: { ready: boolean };
  tasks: readonly string[];
}

// 02.12.2026 Какую модель держать в памяти: выбранную для голосового ввода; в режиме «Автоматически» – нашу,
// если она первая из готовых сервисов; если голос выключен или отдан другому сервису – никакую.
export function engineForSelection(selection: VoiceSelection, services: readonly ServiceInfo[], pluginId: string): EngineId | null {
  if (selection.mode === 'off') return null;
  if (selection.mode === 'service') {
    return selection.pluginId === pluginId ? engineByService(selection.serviceId)?.id ?? null : null;
  }
  const first = services
    .filter(service => service.tasks.includes('voice') && service.status.ready && service.automaticRank !== null)
    .sort((a, b) => a.automaticRank! - b.automaticRank!)[0];
  return first?.pluginId === pluginId ? engineByService(first.id)?.id ?? null : null;
}

export default function plugin(bb: BbPluginApi) {
  const uvPath = findUv();
  const root = tempRoot();
  const workDir = join(root, 'bb-voice');
  const workers = new Map<EngineId, ModelWorker>();
  if (uvPath) {
    for (const engine of Object.values(engines)) {
      workers.set(engine.id, new ModelWorker({
        engine,
        uvPath,
        workDir,
        cacheDir: join(root, engine.cacheName),
        threads: 4,
        language: 'ru',
        log: message => bb.log.info(message),
      }));
    }
  }

  // 27.11.2026 bb ждет распознавание не дольше 10 с, а загрузка модели – от нескольких секунд до минуты: модель держим в памяти.
  // 02.12.2026 Только одну – ту, что выбрана: вторая заняла бы еще 0,5-1 ГБ. Упавший процесс поднимается при следующей сверке.
  let wanted: EngineId | null = null;
  const activate = (id: EngineId | null) => {
    wanted = id;
    for (const [key, worker] of workers) {
      if (key === id) {
        // 02.12.2026 Ошибка запуска важна, только пока модель нужна: остановленная при переключении – не ошибка.
        if (!worker.running) worker.start().catch(error => { if (wanted === key) bb.log.warn(String(error)); });
      } else if (worker.running) {
        worker.stop();
        bb.log.info(`${engines[key].displayName}: выгружена – голосовой ввод использует другой сервис`);
      }
    }
  };

  let checking = false;
  let lastCheck = 0;
  const checkSelection = async (force = false) => {
    if (!uvPath || checking || (!force && Date.now() - lastCheck < selectionCheckMs)) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const { selections, services } = await bb.sdk.system.aiServices();
      activate(engineForSelection(selections.voice, services, bb.pluginId));
    } catch (error) {
      bb.log.warn(`Не удалось узнать сервис голосового ввода: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      checking = false;
    }
  };
  const startup = setTimeout(() => void checkSelection(true), 1000);

  for (const engine of Object.values(engines)) {
    bb.experimental_aiServices.register({
      id: engine.serviceId,
      displayName: engine.displayName,
      async status() {
        if (!uvPath) return { ready: false, message: uvMissing };
        // 02.12.2026 Сверка – отдельной задачей: она сама запрашивает статусы сервисов.
        setTimeout(() => void checkSelection(), 0);
        return { ready: true };
      },
      async transcribe(audio, { signal, hint }) {
        const worker = workers.get(engine.id);
        if (!worker) throw new Error(uvMissing);
        activate(engine.id);
        mkdirSync(workDir, { recursive: true });
        const file = join(workDir, `${randomUUID()}${extensionFor(audio.type, audio.name ?? '')}`);
        writeFileSync(file, Buffer.from(await audio.arrayBuffer()));
        try {
          const work = worker.transcribe(file, hint, timeoutMs);
          if (!signal) return await work;
          return await Promise.race([work, new Promise<string>((_, reject) => {
            const abort = () => reject(new Error(worker.loaded
              ? 'Отменено'
              : `${engine.displayName}: модель еще загружается, повторите через минуту`));
            if (signal.aborted) abort();
            signal.addEventListener('abort', abort, { once: true });
          })]);
        } finally {
          try { rmSync(file, { force: true }); } catch { /* 27.11.2026 Файл занят – останется во временной папке. */ }
        }
      },
    });
  }

  bb.log.info(uvPath
    ? `Локальный голосовой ввод: uv ${uvPath}, модели: ${Object.values(engines).map(engine => engine.displayName).join(', ')}`
    : 'Локальный голосовой ввод: uv не найден');
  // 02.12.2026 bb не вызывает функцию, которую возвращает фабрика: процесс с моделью переживал перезагрузку плагина.
  bb.onDispose(() => {
    clearTimeout(startup);
    for (const worker of workers.values()) worker.stop();
  });
}
