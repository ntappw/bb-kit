import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { definePluginApp, useSdk } from '@get-bb/plugin-sdk/app';
import { resetLabel, windowLabel } from './usage';

type Usage = Awaited<ReturnType<ReturnType<typeof useSdk>['system']['usageLimits']>>;

function Panel() {
  const sdk = useSdk();
  const [usage, setUsage] = useState<Usage>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function update() {
      if (document.hidden || pending) return;
      pending = true;
      setNow(Date.now());
      try {
        const data = await sdk.system.usageLimits({ signal });
        if (!signal.aborted) {
          setUsage(data);
          setFailed(false);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        pending = false;
      }
    }
    void update();
    const timer = window.setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [sdk]);

  const accounts = Object.entries(usage ?? {}).filter(([, a]) =>
    a.status !== 'not_installed' && a.status !== 'unauthenticated');
  return <section aria-label="Лимиты провайдеров" style={{
    flex: '0 0 auto', maxHeight: '28vh', overflow: 'auto', padding: '7px 12px',
    borderTop: '1px solid color-mix(in srgb, currentColor 12%, transparent)',
    fontSize: 12, lineHeight: '18px', fontVariantNumeric: 'tabular-nums',
  }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', opacity: .7 }}>
      <span>Использовано</span><span>До сброса</span>
    </div>
    {failed && <div role="status">{usage ? 'Данные устарели' : 'Лимиты недоступны'}</div>}
    {!failed && !accounts.length && (usage ? 'Нет подключённых аккаунтов' : 'Загрузка…')}
    {accounts.map(([id, account]) => <div key={id} style={{ marginTop: 5 }}>
      <strong>{id === 'codex' ? 'Codex' : id === 'claude-code' ? 'Claude Code' : id}</strong>
      {account.status === 'ok' && account.planLabel && <span style={{ opacity: .65 }}> · {account.planLabel}</span>}
      {account.status !== 'ok' ? <div>{account.status === 'expired' ? 'Войдите снова' : 'Ошибка обновления'}</div>
        : !account.windows.length ? <div>Нет данных о лимитах</div>
        : account.windows.map(({ label, usedPercent, resetsAt }, index) => {
          const value = Math.max(0, Math.min(100, usedPercent));
          return <div key={index} style={{ marginBottom: 4 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
              <span title={label} style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{windowLabel(label)}</span>
              <b>{Math.round(usedPercent)}%</b>
              <span style={{ marginLeft: 'auto', opacity: .75, whiteSpace: 'nowrap' }}
                title={resetsAt ? new Date(resetsAt).toLocaleString() : undefined}>{resetLabel(resetsAt, now) || '—'}</span>
            </div>
            <div style={{ height: 4, borderRadius: 4, background: 'color-mix(in srgb, currentColor 12%, transparent)' }}>
              <div style={{ height: '100%', borderRadius: 4, width: value + '%',
                background: value >= 95 ? '#e15c58' : value >= 80 ? '#d79a29' : '#4595dc' }} />
            </div>
          </div>;
        })}
    </div>)}
  </section>;
}

// bb 0.52 exposes footer disclosures only. Mount outside the scrolling thread list.
function PinnedUsage() {
  const [body, setBody] = useState<Element | null>(null);
  useEffect(() => {
    const sync = () => setBody(document.querySelector('[data-testid="app-sidebar-body"]'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return body && createPortal(<Panel />, body);
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: 'pinned-usage', component: PinnedUsage });
});
