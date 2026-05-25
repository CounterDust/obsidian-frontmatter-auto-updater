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
    }, 2500));
  }

  private async tryUpdate(file: TFile): Promise<void> {
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache?.frontmatter) return;
    if (!(this.settings.fieldName in cache.frontmatter)) return;

    const newDateValue = this.formatDate();
    const currentValue = String(cache.frontmatter[this.settings.fieldName] ?? "").trim();
    if (currentValue === newDateValue) return;

    this.processing.add(file.path);
    try {
      let updated = false;
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        if (!(this.settings.fieldName in fm)) return;
        const current = String(fm[this.settings.fieldName] ?? "").trim();
        if (current === newDateValue) return;
        fm[this.settings.fieldName] = newDateValue;
        updated = true;
      });

      if (updated && this.settings.showNotice) {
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
  //  忽略判断
  // ------------------------------------------------------------

  private isIgnored(file: TFile): boolean {
    const filePath = normalizePath(file.path);
    for (const raw of this.settings.ignorePaths) {
      if (raw.endsWith("/")) {
        const dir = raw.replace(/\/+$/, "");
        if (filePath === dir || filePath.startsWith(dir + "/")) {
          return true;
        }
      } else {
        if (filePath === raw) {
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
  //  设置持久化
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

    // 统一规范化路径，保留尾部 "/"
    this.settings.ignorePaths = this.settings.ignorePaths.map((s: string) => {
      const hadSlash = s.endsWith("/");
      const n = normalizePath(s);
      return hadSlash && !n.endsWith("/") ? n + "/" : n;
    });

    // 迁移后持久化，避免每次启动重复执行
    if (migrated) {
      this.settings.ignorePaths = this.settings.ignorePaths.filter(
        (s: string) => !/[*?]/.test(s)
      );
      delete (this.settings as any).ignoreFolders;
      delete (this.settings as any).ignoreFiles;
      await this.saveData(this.settings);
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
