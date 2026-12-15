// Vitest accepts project patterns and negation. Only request one literal name.
export function namedProject(values?: readonly string[]) {
  if (!values) return undefined;
  if (values.length !== 1 || !/^[A-Za-z0-9_@][A-Za-z0-9_@./-]*$/.test(values[0]))
    throw Error("--vitest-project requires a single simple project name");
  return values[0];
}

// Some JSON reporters omit the label. A present label must agree even for
// inactive files. The normal report parser still validates shape and counts.
export function checkProjectLabels(data: unknown, project?: string) {
  if (!project) return;
  const rows = (data as { testResults?: unknown } | null)?.testResults;
  if (!Array.isArray(rows)) return;
  for (const row of rows)
    if (row?.projectName !== undefined && row.projectName !== project)
      throw Error("Vitest report contains a different named project");
}
