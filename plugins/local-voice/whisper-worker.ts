// 27.11.2026 Фоновый процесс faster-whisper: модель загружается один раз, запросы идут строками JSON через stdin/stdout.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 27.11.2026 Скрипт Python: декодирует звук через PyAV (webm/opus, wav, ogg), распознает, отвечает {id, text|error}.
export const workerScript = String.raw`
import json, sys
import av, numpy as np
from faster_whisper import WhisperModel

def load_audio(path):
    with av.open(path) as cont:
        res = av.AudioResampler(format='s16', layout='mono', rate=16000)
        chunks = []
        for frame in cont.decode(cont.streams.audio[0]):
            for f in res.resample(frame):
                chunks.append(f.to_ndarray().ravel())
        for f in res.resample(None):
            chunks.append(f.to_ndarray().ravel())
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0

model = WhisperModel(sys.argv[1], device='cpu', compute_type='int8', cpu_threads=int(sys.argv[2]))
print(json.dumps({'ready': True}), flush=True)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    try:
        audio = load_audio(req['path'])
        if audio.size < 1600:
            text = ''
        else:
            segments, _ = model.transcribe(audio, language=req.get('language') or None,
                                           beam_size=int(req.get('beam', 1)), vad_filter=True,
                                           initial_prompt=req.get('hint') or None,
                                           condition_on_previous_text=False)
            text = ' '.join(s.text.strip() for s in segments).strip()
        out = {'id': req['id'], 'text': text}
    except Exception as e:
        out = {'id': req['id'], 'error': repr(e)}
    print(json.dumps(out), flush=True)
`;

export interface WorkerOptions {
  uvPath: string;
  workDir: string;
  hfHome: string;
  model: string;
  threads: number;
  language: string | null;
  beam: number;
  log?: (message: string) => void;
}

interface Pending { resolve(text: string): void; reject(error: Error): void; timer: NodeJS.Timeout }

// 27.11.2026 Один процесс на плагин; при падении поднимается заново при следующем запросе.
export class WhisperWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private buffer = '';
  private nextId = 1;

  constructor(private readonly options: WorkerOptions) {}

  get running() { return this.child !== null; }

  start(): Promise<void> {
    if (this.ready) return this.ready;
    const { uvPath, workDir, hfHome, model, threads, log } = this.options;
    mkdirSync(workDir, { recursive: true });
    const script = join(workDir, 'whisper_worker.py');
    writeFileSync(script, workerScript, 'utf8');
    const child = spawn(uvPath, ['run', '--no-project', '--python', '3.12', '--with', 'faster-whisper', 'python', '-I',
      script, model, String(threads)], {
      cwd: workDir,
      windowsHide: true,
      env: { ...process.env, HF_HOME: hfHome, PYTHONIOENCODING: 'utf-8' },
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
        this.buffer += data;
        let index: number;
        while ((index = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, index).trim();
          this.buffer = this.buffer.slice(index + 1);
          if (!line) continue;
          let message: { ready?: boolean; id?: string; text?: string; error?: string };
          try { message = JSON.parse(line); } catch { log?.(`whisper: ${line}`); continue; }
          if (message.ready) { log?.(`Модель ${model} загружена`); resolve(); continue; }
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
        const error = new Error(`Процесс распознавания завершился (код ${code}). ${stderrTail.trim().split('\n').slice(-3).join(' ')}`);
        log?.(error.message);
        for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
        this.pending.clear();
        if (this.child === child) { this.child = null; this.ready = null; this.buffer = ''; }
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
      child.stdin.write(JSON.stringify({
        id, path, hint, language: this.options.language, beam: this.options.beam,
      }) + '\n');
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.buffer = '';
    if (child && child.exitCode === null) {
      try { child.stdin.end(); } catch { /* 27.11.2026 Уже закрыт. */ }
      child.kill();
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
