import { en } from "./locales/en";
import { zh } from "./locales/zh";

const locales: Record<string, Record<string, string>> = { zh, en };
const fallback = en;

export function t(key: string): string {
  const raw = window.localStorage.getItem("language") || "en";

  // 1. 精确匹配
  if (locales[raw]) {
    return locales[raw][key] ?? fallback[key] ?? key;
  }

  // 2. 前缀匹配（zh-TW → zh、en-GB → en）
  const prefix: string = (raw.split("-")[0] ?? raw).toLowerCase();
  if (locales[prefix]) {
    return locales[prefix][key] ?? fallback[key] ?? key;
  }

  // 3. 回退英文
  return fallback[key] ?? key;
}
