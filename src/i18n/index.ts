import { en } from "./locales/en";
import { zh } from "./locales/zh";

const locales: Record<string, Record<string, string>> = { zh, en };
const fallback = en;

export function t(key: string): string {
  const raw = window.localStorage.getItem("language") || "en";
  let result: string | undefined;

  if (locales[raw]) {
    result = locales[raw][key] ?? fallback[key];
  } else {
    const prefix: string = (raw.split("-")[0] ?? raw).toLowerCase();
    if (locales[prefix]) {
      result = locales[prefix][key] ?? fallback[key];
    } else {
      result = fallback[key];
    }
  }

  if (result === undefined) {
    console.warn(`[Frontmatter Auto Updater] Missing translation key: "${key}"`);
    return key;
  }
  return result;
}
