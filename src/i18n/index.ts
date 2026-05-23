import { en } from "./locales/en";
import { zh } from "./locales/zh";

const locales: Record<string, Record<string, string>> = { zh, en };
const fallback = en;

export function t(key: string): string {
  const raw = window.localStorage.getItem("language") || "en";

  if (locales[raw]) {
    return locales[raw][key] ?? fallback[key] ?? key;
  }

  const prefix: string = (raw.split("-")[0] ?? raw).toLowerCase();
  if (locales[prefix]) {
    return locales[prefix][key] ?? fallback[key] ?? key;
  }

  return fallback[key] ?? key;
}
