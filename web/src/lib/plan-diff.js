// @ts-check

/**
 * Compare two plan contents paragraph by paragraph using stable paragraph ids (pid).
 * A paragraph whose pid exists in both versions with different text is "changed"; one only in the
 * newer version is "added"; one only in the older version is "removed". Sections are matched by key.
 * Display-only: nothing here decides what a plan says.
 * @param {{ sections: any[] } | null | undefined} before
 * @param {{ sections: any[] } | null | undefined} after
 * @returns {{ key: string, title: string, titleChanged: boolean, rows: { pid: string, kind: 'same'|'added'|'removed'|'changed', before?: string, after?: string }[] }[]}
 */
export function diffPlanContent(before, after) {
  const prev = before?.sections ?? [];
  const next = after?.sections ?? [];
  const keys = [...new Set([...next.map((s) => s.key), ...prev.map((s) => s.key)])];
  return keys.map((key) => {
    const a = prev.find((s) => s.key === key);
    const b = next.find((s) => s.key === key);
    const oldParas = new Map((a?.paragraphs ?? []).map((p) => [p.pid, p.text]));
    const newPids = new Set((b?.paragraphs ?? []).map((p) => p.pid));
    /** @type {{ pid: string, kind: 'same'|'added'|'removed'|'changed', before?: string, after?: string }[]} */
    const rows = [];
    for (const p of b?.paragraphs ?? []) {
      if (!oldParas.has(p.pid)) rows.push({ pid: p.pid, kind: 'added', after: p.text });
      else if (oldParas.get(p.pid) !== p.text)
        rows.push({ pid: p.pid, kind: 'changed', before: oldParas.get(p.pid), after: p.text });
      else rows.push({ pid: p.pid, kind: 'same', before: p.text, after: p.text });
    }
    for (const p of a?.paragraphs ?? []) {
      if (!newPids.has(p.pid)) rows.push({ pid: p.pid, kind: 'removed', before: p.text });
    }
    return {
      key,
      title: b?.title ?? a?.title ?? key,
      titleChanged: Boolean(a && b && a.title !== b.title),
      rows,
    };
  });
}

/** @param {ReturnType<typeof diffPlanContent>} diff */
export const diffCounts = (diff) =>
  diff
    .flatMap((s) => s.rows)
    .reduce(
      (acc, r) => ({ ...acc, [r.kind]: (acc[r.kind] ?? 0) + 1 }),
      /** @type {Record<string, number>} */ ({}),
    );
