const number = '(?:0|[1-9][0-9]*)';
const identifier = `(?:${number}|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)`;
const stable = new RegExp(`^v${number}\\.${number}\\.${number}$`);
const semver = new RegExp(
  `^(${number}\\.${number}\\.${number})(?:-(${identifier}(?:\\.${identifier})*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
);
const numeric = /^\d+$/;

export function isStableReleaseTag(value: unknown): value is string {
  return typeof value === 'string' && stable.exec(value)?.[0] === value;
}

export function isSemVer(value: unknown): value is string {
  return typeof value === 'string' && semver.exec(value)?.[0] === value;
}

function compareIdentifiers(left: string[], right: string[]) {
  for (const [index, a] of left.entries()) {
    const b = right[index];
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNumeric = numeric.test(a);
    const bNumeric = numeric.test(b);
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (aNumeric && a.length !== b.length) return Math.sign(a.length - b.length);
    return a < b ? -1 : 1;
  }
  return Math.sign(left.length - right.length);
}

export function compareSemVer(left: string, right: string): number {
  const a = semver.exec(left);
  const b = semver.exec(right);
  if (a?.[0] !== left || b?.[0] !== right || !a[1] || !b[1]) {
    throw new Error('无效的 SemVer 版本号。');
  }
  const core = compareIdentifiers(a[1].split('.'), b[1].split('.'));
  if (core || a[2] === b[2]) return core;
  if (!a[2] || !b[2]) return a[2] ? -1 : 1;
  return compareIdentifiers(a[2].split('.'), b[2].split('.'));
}
