import { useEffect } from 'react';
import { definePluginApp } from '@get-bb/plugin-sdk/app';
import { shouldOpen } from './pin';

// bb exposes open() only to the plugin that registered the disclosure.
// Use the native trigger so bb owns the card, its filters and its refresh cycle.
const trigger = 'button[data-testid^="plugin-sidebar-footer-item-bb--provider-usage-"]';
const disclosure = '[id^="plugin-sidebar-footer-disclosure-"]';

function PinUsage() {
  useEffect(() => {
    let timer: number | undefined;
    let attempted: HTMLButtonElement | null = null;
    function sync() {
      timer = undefined;
      const button = document.querySelector<HTMLButtonElement>(trigger);
      if (!button || !shouldOpen(button.getAttribute('aria-expanded'), button.disabled,
          !!document.querySelector(disclosure), document.hidden)) {
        attempted = null;
        return;
      }
      // A host that ignores the click must not cause repeated clicks.
      if (attempted === button) return;
      attempted = button;
      button.click();
      if (button.getAttribute('aria-expanded') === 'true') attempted = null;
    }
    function schedule() {
      if (timer === undefined) timer = window.setTimeout(sync, 120);
    }
    const observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target instanceof Element && record.target.matches(trigger)) {
            attempted = null;
            schedule();
          }
          continue;
        }
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node instanceof Element && (node.matches(targets) || node.querySelector(targets))) {
            schedule();
            break;
          }
        }
      }
    });
    const targets = trigger + ', ' + disclosure;
    observer.observe(document.body, {
      childList: true, subtree: true, attributeFilter: ['aria-expanded', 'disabled'],
    });
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
    };
  }, []);
  return null;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: 'pinned-usage', component: PinUsage });
});
