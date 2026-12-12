import type { createBridge } from './bridge.ts';

declare global {
  interface Window {
    queryLocalFonts?(): Promise<readonly { family: string }[]>;
  }
}

export interface SystemFont {
  family: string;
  label: string;
}

const cjkAliases = new Map([
  ['pingfang sc', '苹方-简'],
  ['hiragino sans gb', '冬青黑体简体中文'],
  ['noto sans sc', 'Noto Sans 简体中文'],
  ['source han sans sc', '思源黑体'],
  ['lxgw wenkai', '霞鹜文楷'],
  ['harmonyos sans sc', '鸿蒙黑体'],
  ['misans', '小米 MiSans'],
  ['sarasa gothic sc', '更纱黑体'],
  ['maple mono nf cn', '枫树等宽字体'],
]);

export function createFontEnumerator(
  host: Pick<Window, 'queryLocalFonts'>,
  bridge: Pick<ReturnType<typeof createBridge>, 'call'>,
) {
  let cached: Promise<readonly SystemFont[]> | undefined;

  async function readFamilies() {
    if (host.queryLocalFonts) {
      try {
        return (await host.queryLocalFonts()).map(({ family }) => family);
      } catch {
        // Local Font Access can be unavailable even when the browser exposes the method.
      }
    }
    return bridge.call('fonts:listSystem');
  }

  return function listFonts(): Promise<readonly SystemFont[]> {
    cached ??= readFamilies()
      .then((families) => {
        const fonts = new Map<string, SystemFont>();
        for (const entry of families) {
          const family = entry.trim();
          const key = family.toLowerCase();
          if (!family || fonts.has(key)) continue;
          const alias = cjkAliases.get(key);
          fonts.set(key, { family, label: alias ? `${alias} (${family})` : family });
        }
        return [...fonts.values()].sort((a, b) => a.family.localeCompare(b.family));
      })
      .catch((error: unknown) => {
        cached = undefined;
        throw error;
      });
    return cached;
  };
}
