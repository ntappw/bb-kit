// 27.11.2026 Фоновый процесс Python с моделью: модель загружается один раз, запросы идут строками JSON через stdin/stdout.
// 02.12.2026 Две модели на выбор: GigaAM-v4 (Сбер, русский и английский) и Whisper small (faster-whisper).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 27.11.2026 Декодирование через PyAV (webm/opus, wav, ogg) в моно 16 кГц float32 – общее для обеих моделей.
const loadAudio = String.raw`
import json, sys
import av, numpy as np

def load_audio(path):
    with av.open(path) as cont:
        res = av.AudioResampler(format='flt', layout='mono', rate=16000)
        chunks = []
        for frame in cont.decode(cont.streams.audio[0]):
            for f in res.resample(frame):
                chunks.append(f.to_ndarray().ravel())
        for f in res.resample(None):
            chunks.append(f.to_ndarray().ravel())
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32)

def serve(transcribe):
    print(json.dumps({'ready': True}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            audio = load_audio(req['path'])
            text = '' if audio.size < 1600 else transcribe(audio, req)
            out = {'id': req['id'], 'text': text.strip()}
        except Exception as e:
            out = {'id': req['id'], 'error': repr(e)}
        print(json.dumps(out), flush=True)
`;

// 27.11.2026 Whisper: язык и подсказка со словарем из bb, VAD отсекает тишину.
const whisperScript = loadAudio + String.raw`
from faster_whisper import WhisperModel

model = WhisperModel(sys.argv[1], device='cpu', compute_type='int8', cpu_threads=int(sys.argv[2]))

def transcribe(audio, req):
    segments, _ = model.transcribe(audio, language=req.get('language') or None,
                                   beam_size=1, vad_filter=True,
                                   initial_prompt=req.get('hint') or None,
                                   condition_on_previous_text=False)
    return ' '.join(s.text.strip() for s in segments)

serve(transcribe)
`;

// 02.12.2026 GigaAM: ffmpeg не нужен – подменяем загрузку звука на PyAV. Голова e2e дает пунктуацию и регистр,
// язык (ru/en) модель определяет сама. До 30 с – одним куском, длиннее – по фразам через встроенный VAD GigaAM.
const gigaamScript = loadAudio + String.raw`
import warnings
import torch
import gigaam
import gigaam.model
import gigaam.vad_utils

def tensor_audio(item, sample_rate=16000):
    return item if isinstance(item, torch.Tensor) else torch.from_numpy(load_audio(item))

gigaam.model.load_audio = tensor_audio
gigaam.vad_utils.load_audio = tensor_audio
warnings.filterwarnings('ignore')
torch.set_num_threads(int(sys.argv[2]))
model = gigaam.load_model(sys.argv[1], fp16_encoder=False, device='cpu', download_root=sys.argv[3])

def transcribe(audio, req):
    wav = torch.from_numpy(audio)
    if wav.numel() <= 30 * 16000:
        return model.transcribe(wav)['e2e'].text
    return ' '.join(s.text.strip() for s in model.transcribe_longform(wav)['e2e'].segments)

serve(transcribe)
`;

// 02.12.2026 Пакет gigaam в PyPI устарел (0.1.0, без v4): берем архив GitHub с зафиксированного коммита.
// PyTorch тоже зафиксирован, чтобы uv не обновлял окружение на ходу. На Linux колесо torch из PyPI тянет CUDA
// (несколько ГБ), поэтому там берем сборку для процессора.
const gigaamCommit = 'e9bbf2e773eedd217c6f0d3b89b9728c41332b7d';
const pytorchCpuIndex = 'https://download.pytorch.org/whl/cpu';

export type EngineId = 'gigaam' | 'whisper';

export interface Engine {
  readonly id: EngineId;
  /** Id сервиса голосового ввода в bb (bb settings ai-services set voice <id>). */
  readonly serviceId: string;
  readonly displayName: string;
  readonly model: string;
  readonly script: string;
  readonly packages: readonly string[];
  readonly cpuTorchOnLinux: boolean;
  /** Папка кэша модели внутри общей папки плагина. */
  readonly cacheName: string;
  /** Что скачивается при первом запуске – для журнала плагина. */
  readonly firstRun: string;
  downloaded(cacheDir: string): boolean;
}

// 02.12.2026 Порядок важен: в режиме «Автоматически» bb перебирает сервисы по id, local-gigaam идет раньше local-whisper.
export const engines: Record<EngineId, Engine> = {
  gigaam: {
    id: 'gigaam',
    serviceId: 'local-gigaam',
    displayName: 'Локальный GigaAM-v4',
    model: 'v4_rnnt',
    script: gigaamScript,
    packages: [
      `gigaam[torch] @ https://github.com/salute-developers/GigaAM/archive/${gigaamCommit}.zip`,
      'torch==2.15.0',
      'torchaudio==2.11.1',
      'av',
    ],
    cpuTorchOnLinux: true,
    cacheName: 'gigaam_cache',
    firstRun: 'uv ставит PyTorch (около 0,3 ГБ), затем скачивается модель v4_rnnt (около 0,5 ГБ)',
    downloaded: cacheDir => existsSync(join(cacheDir, 'v4_rnnt.ckpt')),
  },
  whisper: {
    id: 'whisper',
    serviceId: 'local-whisper',
    // 27.11.2026 small – компромисс скорости и качества на процессоре без видеокарты; medium точнее, но в 2-3 раза медленнее.
    displayName: 'Локальный Whisper (small)',
    model: 'small',
    script: whisperScript,
    packages: ['faster-whisper'],
    cpuTorchOnLinux: false,
    cacheName: 'hf_cache',
    firstRun: 'uv ставит faster-whisper, затем скачивается модель small (около 0,5 ГБ)',
    downloaded: cacheDir => existsSync(join(cacheDir, 'hub', 'models--Systran--faster-whisper-small')),
  },
};

export function engineByService(serviceId: string): Engine | undefined {
  return Object.values(engines).find(engine => engine.serviceId === serviceId);
}

// 02.12.2026 Аргументы uv run: пакеты модели, на Linux – индекс PyTorch для процессора.
// 11.12.2026 В индексе PyTorch лежат и packaging, setuptools, но старых версий: при обычной стратегии uv берет их
// оттуда, и GigaAM не собирается из исходников («Cannot import packaging.licenses»), если колеса нет в кэше uv.
// unsafe-best-match берет лучшую версию из обоих индексов; torch 2.15.0+cpu старше 2.15.0 с PyPI - остается
// сборка для процессора.
export function uvArgs(engine: Engine, script: string, cacheDir: string, threads: number, platform = process.platform): string[] {
  return [
    'run', '--no-project', '--python', '3.12',
    ...engine.packages.flatMap(name => ['--with', name]),
    ...(engine.cpuTorchOnLinux && platform === 'linux' ? ['--index', pytorchCpuIndex, '--index-strategy', 'unsafe-best-match'] : []),
    'python', '-I', script, engine.model, String(threads), cacheDir,
  ];
}

export interface WorkerOptions {
  engine: Engine;
  uvPath: string;
  workDir: string;
  cacheDir: string;
  threads: number;
  language: string | null;
  log?: (message: string) => void;
}

interface Pending { resolve(text: string): void; reject(error: Error): void; timer: NodeJS.Timeout }

// 27.11.2026 Один процесс на модель; при падении поднимается заново при следующем запросе.
export class ModelWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private buffer = '';
  private nextId = 1;
  private isLoaded = false;

  constructor(private readonly options: WorkerOptions) {}

  get running() { return this.child !== null; }

  /** Модель загружена и отвечает на запросы. */
  get loaded() { return this.isLoaded; }

  start(): Promise<void> {
    if (this.ready) return this.ready;
    const { engine, uvPath, workDir, cacheDir, threads, log } = this.options;
    const name = engine.displayName;
    mkdirSync(workDir, { recursive: true });
    const script = join(workDir, `${engine.id}_worker.py`);
    writeFileSync(script, engine.script, 'utf8');
    if (!engine.downloaded(cacheDir)) log?.(`${name}: первый запуск – ${engine.firstRun}`);
    const child = spawn(uvPath, uvArgs(engine, script, cacheDir, threads), {
      cwd: workDir,
      windowsHide: true,
      env: { ...process.env, HF_HOME: cacheDir, PYTHONIOENCODING: 'utf-8' },
    });
    this.child = child;
    let stderrTail = '';
    this.ready = new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => {
        this.stop();
        reject(error);
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (data: string) => {
        // 02.12.2026 Остановленный процесс может еще дописать в канал – его ответы не считаем.
        if (this.child !== child) return;
        this.buffer += data;
        let index: number;
        while ((index = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, index).trim();
          this.buffer = this.buffer.slice(index + 1);
          if (!line) continue;
          let message: { ready?: boolean; id?: string; text?: string; error?: string };
          try { message = JSON.parse(line); } catch { log?.(`${name}: ${line}`); continue; }
          if (message.ready) {
            this.isLoaded = true;
            log?.(`${name}: модель загружена`);
            resolve();
            continue;
          }
          const request = message.id ? this.pending.get(message.id) : undefined;
          if (!request) continue;
          this.pending.delete(message.id!);
          clearTimeout(request.timer);
          if (message.error) request.reject(new Error(`Распознавание не удалось: ${message.error}`));
          else request.resolve(message.text ?? '');
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (data: string) => { stderrTail = (stderrTail + data).slice(-2000); });
      child.on('error', error => fail(new Error(`Не запустился uv (${uvPath}): ${error.message}`)));
      child.on('exit', code => {
        const error = new Error(`${name}: процесс распознавания завершился (код ${code}). ${stderrTail.trim().split('\n').slice(-3).join(' ')}`);
        if (this.child === child) log?.(error.message);
        for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
        this.pending.clear();
        if (this.child === child) { this.child = null; this.ready = null; this.buffer = ''; this.isLoaded = false; }
        reject(error);
      });
    });
    this.ready.catch(() => undefined);
    return this.ready;
  }

  async transcribe(path: string, hint: string | null, timeoutMs: number): Promise<string> {
    await this.start();
    const child = this.child;
    if (!child) throw new Error('Процесс распознавания не запущен');
    const id = String(this.nextId++);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Распознавание дольше ${Math.round(timeoutMs / 1000)} с`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, path, hint, language: this.options.language }) + '\n');
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.buffer = '';
    this.isLoaded = false;
    if (child && child.exitCode === null) {
      try { child.stdin.end(); } catch { /* 27.11.2026 Уже закрыт. */ }
      // 02.12.2026 На Windows uv запускает python дочерним процессом, и после child.kill() он доживает до конца
      // загрузки модели (0,5-1 ГБ памяти): гасим все дерево.
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
          .on('error', () => child.kill());
      } else {
        child.kill();
      }
    }
  }
}

// 27.11.2026 uv: из PATH процесса bb, иначе из типовых мест установки winget и официального установщика.
export function findUv(env: NodeJS.ProcessEnv = process.env): string | null {
  const names = process.platform === 'win32' ? ['uv.exe'] : ['uv'];
  const dirs = (env.PATH ?? env.Path ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean);
  const local = env.LOCALAPPDATA ?? '';
  const home = env.USERPROFILE ?? env.HOME ?? '';
  dirs.push(join(local, 'Microsoft', 'WinGet', 'Links'), join(home, '.local', 'bin'), join(home, '.cargo', 'bin'));
  for (const dir of dirs) for (const name of names) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  const winget = join(local, 'Microsoft', 'WinGet', 'Packages', 'astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe', 'uv.exe');
  return existsSync(winget) ? winget : null;
}
