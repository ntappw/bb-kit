import { useEffect } from 'react';
import { definePluginApp } from '@get-bb/plugin-sdk/app';
import { shouldOpen } from './pin';

// bb exposes open() only to the plugin that registered the disclosure.
// Use the native trigger so bb owns the card, its filters and its refresh cycle.
const trigger = 'button[data-testid^="plugin-sidebar-footer-item-bb--provider-usage-"]';
const disclosure = '[id^="plugin-sidebar-footer-disclosure-"]';

// bb measures only the inner scroll area. Let the section size itself so that
// the heading and separator never clip the last account.
const dock = 'section[data-testid^="plugin-sidebar-footer-disclosure-bb--provider-usage-"]';
const styles = `
/* In All accounts bb prefixes the account label with the provider name.
   Hide the empty group and its divider, but keep the dedicated tab intact. */
${dock} div:has(> section[aria-label^="opencode " i]:only-child > p):not(:has(button)) {
  display: none;
}
${dock} {
  height: auto !important;
  transition: none;
  background: transparent;
  box-shadow: none;
  border: 0;
  border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  border-radius: 0;
}
${dock}::before {
  content: "Лимиты";
  display: block;
  padding: 10px 8px 2px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
}
`;

function PinUsage() {
  useEffect(() => {
    // Once bb has shown the card, leave subsequent close/open actions to the user.
    function stop() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    }
    function sync() {
      const button = document.querySelector<HTMLButtonElement>(trigger);
      if (!button) return;
      const expanded = button.getAttribute('aria-expanded');
      if (expanded === 'true') {
        stop();
        return;
      }
      if (!shouldOpen(expanded, button.disabled, !!document.querySelector(disclosure), document.hidden)) return;
      stop();
      button.click();
    }
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true, subtree: true, attributeFilter: ['aria-expanded', 'disabled'],
    });
    document.addEventListener('visibilitychange', sync);
    const frame = requestAnimationFrame(sync);
    return stop;
  }, []);
  return <style>{styles}</style>;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: 'pinned-usage', component: PinUsage });
});
