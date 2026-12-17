type Thread = {
  projectId: string;
  sectionId: string | null;
  isArchived: boolean;
  isHidden: boolean;
  updatedAt: number;
};

export function preferredProject(
  section: string | null,
  threads: readonly Thread[],
  projects: readonly { id: string; isPersonal: boolean }[],
) {
  const available = new Set(projects.filter(p => !p.isPersonal).map(p => p.id));
  const stats = new Map<string, { count: number; latest: number }>();
  for (const t of threads) {
    if (t.sectionId !== section || t.isArchived || t.isHidden || !available.has(t.projectId)) continue;
    const entry = stats.get(t.projectId) ?? { count: 0, latest: 0 };
    entry.count++;
    entry.latest = Math.max(entry.latest, t.updatedAt);
    stats.set(t.projectId, entry);
  }
  return [...stats].sort(([a, x], [b, y]) =>
    y.count - x.count || y.latest - x.latest || a.localeCompare(b))[0]?.[0];
}

// undefined means bb has not supplied a usable placement. null is the Threads bucket.
export function sectionOf(raw: string | null): string | null | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw)?.sectionId;
    if (value === null || (typeof value === 'string' && value.trim())) return value;
  } catch {
    return undefined;
  }
}
