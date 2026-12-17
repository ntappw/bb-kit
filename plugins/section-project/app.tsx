import { useEffect, useRef } from 'react';
import { definePluginApp, experimental_useSidebarThreads, useComposers } from '@get-bb/plugin-sdk/app';
import { preferredProject, sectionOf } from './project';

// bb 0.52 exposes the selected project but not the draft's sidebar section.
// Read its per-window placement. Same-window storage writes emit no storage event.
function currentSection() {
  const key = 'bb.root-compose.placement';
  try {
    return sectionOf(sessionStorage.getItem(key) ?? localStorage.getItem(key));
  } catch {
    return undefined;
  }
}

function SectionProject() {
  const composer = useComposers().find(c => c.scope.kind === 'new-thread');
  const sidebar = experimental_useSidebarThreads({ experimental_enabled: !!composer });
  const handled = useRef<string | null | undefined>(undefined);
  const ready = composer?.scope.kind === 'new-thread' && composer.scope.projectId !== null;

  useEffect(() => {
    if (!composer) {
      handled.current = undefined;
      return;
    }
    if (!ready || sidebar.status !== 'ready') return;
    function apply() {
      if (!composer || composer.scope.kind !== 'new-thread') return;
      const section = currentSection();
      if (section === undefined || section === handled.current) return;
      // Record before switching: bb may remount the project picker.
      handled.current = section;
      if (!composer.isEmpty || composer.attachmentCount || composer.isSubmitting ||
          composer.selection?.environment?.type === 'reuse') return;
      const projectId = preferredProject(section, sidebar.threads, sidebar.projects);
      if (projectId && projectId !== composer.scope.projectId) {
        void composer.setSelection({ projectId }).catch(error =>
          console.warn('[section-project] Could not select project', error));
      }
    }
    const timer = window.setInterval(apply, 200);
    const frame = requestAnimationFrame(apply);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, [composer, ready, sidebar.status, sidebar.projects, sidebar.threads]);
  return null;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: 'section-project', component: SectionProject });
});
