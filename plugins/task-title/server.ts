import type { BbPluginApi } from '@get-bb/plugin-sdk';

const label = /^(?:задача|(?:название|наименование)\s+задачи)\s*[:：]\s*(.*)$/iu;

export function taskTitle(text: string): string | undefined {
  let waiting = false;
  let fence = '';
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (fence) {
      if (line.startsWith(fence)) fence = '';
      continue;
    }
    const marker = /^(~{3,}|\x60{3,})/.exec(line);
    if (marker) {
      fence = marker[1];
      waiting = false;
      continue;
    }
    const match = label.exec(line);
    if (match) {
      if (match[1]) return match[1];
      waiting = true;
    } else if (waiting) {
      if (/^(?:описание|контекст|требования|срок|исполнитель|приоритет)\s*:/iu.test(line)) return;
      return line;
    }
  }
}

export default function plugin(bb: BbPluginApi) {
  // bb creates the thread in pending before admitting its first message.
  // Consume the opportunity once, even if the message has no task label.
  const fresh = new Set<string>();
  bb.events.on('thread.created', ({ thread }) => {
    if (!thread.title && !thread.sourceThreadId && !thread.parentThreadId) fresh.add(thread.id);
  });
  bb.events.on('thread.deleted', ({ thread }) => { fresh.delete(thread.id); });
  bb.events.on('thread.archived', ({ thread }) => { fresh.delete(thread.id); });

  bb.experimental_hooks.on('message.dispatch', async ({ thread, input, initiator }) => {
    if (fresh.delete(thread.id) && thread.status === 'pending' && !thread.title && initiator === 'user') {
      const title = taskTitle(input.text);
      if (title) {
        try {
          await bb.sdk.threads.update({ threadId: thread.id, title });
        } catch {
          bb.log.warn('Could not set the task title for ' + thread.id);
        }
      }
    }
    return { action: 'proceed' };
  });
}
