export function paragraphDiff(left: string, right: string): Array<{ left: string; right: string; changed: boolean }> {
  const a = left.split(/\n+/);
  const b = right.split(/\n+/);
  const max = Math.max(a.length, b.length);
  const rows = [];
  for (let index = 0; index < max; index += 1) {
    const leftLine = a[index] || "";
    const rightLine = b[index] || "";
    rows.push({ left: leftLine, right: rightLine, changed: leftLine !== rightLine });
  }
  return rows;
}
