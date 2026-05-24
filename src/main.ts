import { Plugin, TFile, Notice, moment, normalizePath } from "obsidian";
import { DEFAULT_SETTINGS, PluginSettings, SettingTab } from "./settings";
import { t } from "./i18n";

export default class FrontmatterAutoUpdater extends Plugin {
  settings!: PluginSettings;
  private processing: Set<string> = new Set();
  private modifyTimers: Map<string, number> = new Map();

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new SettingTab(this.app, this));

    this.registerEvent(
      this.app.vault.on("modify", async (abstractFile) => {
        if (abstractFile instanceof TFile) {
          await this.handleModify(abstractFile);
        }
      })
    );
  }

  onunload(): void {
    for (const timer of this.modifyTimers.values()) {
      clearTimeout(timer);
    }
    this.modifyTimers.clear();
  }

  private async handleModify(file: TFile): Promise<void> {
    if (file.extension !== "md") return;
    if (this.processing.has(file.path)) return;
    if (this.isIgnored(file)) return;

    clearTimeout(this.modifyTimers.get(file.path));
    this.modifyTimers.set(file.path, window.setTimeout(async () => {
      this.modifyTimers.delete(file.path);
      if (this.processing.has(file.path)) return;
      await this.tryUpdate(file);
    }, 300));
  }

  private async tryUpdate(file: TFile): Promise<void> {
    let content: string;
    try {
      const raw = await this.app.vault.cachedRead(file);
      if (raw === undefined) return;
      content = raw;
    } catch {
      return;
    }

    const lines = content.split("\n");
    if (lines.length < 2 || (lines[0] ?? "").trim() !== "---") return;

    let endIndex = -1;
    for (let i = 1; i < lines.length; i++) {
      if ((lines[i] ?? "").trim() === "---") {
        endIndex = i;
        break;
      }
    }
    if (endIndex === -1) return;

    // metadataCache 前置检测
    const cache = this.app.metadataCache.getFileCache(file);
    if (
      cache?.frontmatter &&
      !(this.settings.fieldName in cache.frontmatter)
    ) {
      return;
    }

    const newDateValue = this.formatDate();
    let fieldFound = false;

    for (let i = 1; i < endIndex; i++) {
      const line = lines[i] ?? "";
      const match = line.match(/^(\s*)([\w-]+)(\s*:\s*)(.*)/);
      if (!match) continue;

      const indent = match[1] ?? "";
      const key = match[2] ?? "";
      const separator = match[3] ?? ": ";
      const rawValue = match[4] ?? "";

      if (key !== this.settings.fieldName) continue;

      fieldFound = true;
      const currentValue = rawValue.replace(/^['"]|['"]$/g, "").trim();
      if (currentValue === newDateValue) return;

      lines[i] = `${indent}${key}${separator}${newDateValue}`;
      break;
    }

    if (!fieldFound) return;

    const newContent = lines.join("\n");

    this.processing.add(file.path);
    try {
      await this.app.vault.modify(file, newContent);

      if (this.settings.showNotice) {
        this.showUpdateNotice(file);
      }
    } catch (e) {
      console.error(`[Frontmatter Auto Updater] write failed: ${file.path}`, e);
    } finally {
      setTimeout(() => {
        this.processing.delete(file.path);
      }, 200);
    }
  }

  // ------------------------------------------------------------
  //  通知
  // ------------------------------------------------------------

  private showUpdateNotice(file: TFile): void {
    const frag = document.createDocumentFragment();

    const line = document.createElement("div");
    line.style.cssText = "display: flex; align-items: baseline; gap: 4px;";

    const fileSpan = document.createElement("strong");
    fileSpan.textContent = file.name;
    line.appendChild(fileSpan);

    const fieldSpan = document.createElement("span");
    fieldSpan.textContent = ` "${this.settings.fieldName}"`;
    fieldSpan.style.fontWeight = "600";
    line.appendChild(fieldSpan);

    const statusSpan = document.createElement("span");
    statusSpan.textContent = ` ${t("notice-updated")}`;
    statusSpan.style.fontWeight = "600";
    line.appendChild(statusSpan);

    frag.appendChild(line);

    new Notice(frag, 4000);
  }

  // ------------------------------------------------------------
  //  忽略判断（★ normalizePath）
  // ------------------------------------------------------------

  private isIgnored(file: TFile): boolean {
    const filePath = normalizePath(file.path);
    for (const raw of this.settings.ignorePaths) {
      const path = normalizePath(raw);
      if (path.endsWith("/")) {
        const dir = path.replace(/\/+$/, "");
        if (filePath === dir || filePath.startsWith(dir + "/")) {
          return true;
        }
      } else {
        if (filePath === path) {
          return true;
        }
      }
    }
    return false;
  }

  // ------------------------------------------------------------
  //  工具方法
  // ------------------------------------------------------------

  private formatDate(): string {
    const now = moment();
    if (this.settings.dateFormat === "unix") {
      return String(now.unix());
    }
    return now.format(this.settings.dateFormat);
  }

  // ------------------------------------------------------------
  //  设置持久化（★ normalizePath + 迁移后持久化）
  // ------------------------------------------------------------

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);

    if (!Array.isArray(this.settings.ignorePaths)) {
      this.settings.ignorePaths = [];
    }

    // 兼容旧版格式：将 ignoreFolders + ignoreFiles 合并为 ignorePaths
    let migrated = false;
    if (
      Array.isArray(loaded.ignoreFolders) ||
      Array.isArray(loaded.ignoreFiles)
    ) {
      const oldFolders = (
        Array.isArray(loaded.ignoreFolders) ? loaded.ignoreFolders : []
      ).map((f: string) => {
        const n = normalizePath(f);
        return n.endsWith("/") ? n : n + "/";
      });
      const oldFiles = (
        Array.isArray(loaded.ignoreFiles) ? loaded.ignoreFiles : []
      ).map((f: string) => normalizePath(f));

      const merged = new Set(this.settings.ignorePaths);
      for (const f of oldFolders) merged.add(f);
      for (const f of oldFiles) merged.add(f);
      this.settings.ignorePaths = [...merged];
      migrated = true;
    }

    // 统一规范化路径
    this.settings.ignorePaths = this.settings.ignorePaths.map((s: string) =>
      normalizePath(s)
    );

    // 迁移后持久化，避免每次启动重复执行
    if (migrated) {
      // 清理 glob 模式残留（仅迁移时）
      this.settings.ignorePaths = this.settings.ignorePaths.filter(
        (s: string) => !/[*?]/.test(s)
      );
      // 清除旧字段，防止下次加载时重复迁移
      delete (this.settings as any).ignoreFolders;
      delete (this.settings as any).ignoreFiles;
      await this.saveData(this.settings);
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
