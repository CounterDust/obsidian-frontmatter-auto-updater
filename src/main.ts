import { Plugin, TFile, Notice, moment } from "obsidian";
import { DEFAULT_SETTINGS, PluginSettings, SettingTab } from "./settings";

export default class FrontmatterAutoUpdater extends Plugin {
  settings!: PluginSettings;
  private processing: Set<string> = new Set();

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

  onunload(): void {}

  // ------------------------------------------------------------
  //  核心处理流程
  // ------------------------------------------------------------

  private async handleModify(file: TFile): Promise<void> {
    if (file.extension !== "md") return;
    if (this.processing.has(file.path)) return;
    if (this.isIgnored(file)) return;
    await this.tryUpdate(file);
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

    // 第一行：插件名
    const title = document.createElement("div");
    title.textContent = "Frontmatter Auto Updater";
    title.style.cssText =
      "color: var(--text-accent); font-weight: 600; font-size: 11px; letter-spacing: 0.5px; margin-bottom: 2px;";
    frag.appendChild(title);

    // 第二行：文件名 + 字段名 + 状态
    const line = document.createElement("div");
    line.style.cssText = "display: flex; align-items: baseline; gap: 4px;";

    const fileSpan = document.createElement("strong");
    fileSpan.textContent = file.name;
    line.appendChild(fileSpan);

    const fieldSpan = document.createElement("span");
    fieldSpan.textContent = ` "${this.settings.fieldName}"`;
    fieldSpan.style.cssText =
      "color: var(--text-accent); font-weight: 600;";
    line.appendChild(fieldSpan);

    const statusSpan = document.createElement("span");
    statusSpan.textContent = " 已更新";
    statusSpan.style.cssText =
      "color: var(--color-green); font-weight: 600;";
    line.appendChild(statusSpan);

    frag.appendChild(line);

    new Notice(frag, 4000);
  }

  // ------------------------------------------------------------
  //  忽略判断
  // ------------------------------------------------------------

  private isIgnored(file: TFile): boolean {
    for (const folder of this.settings.ignoreFolders) {
      const normalized = folder.replace(/^\/+|\/+$/g, "");
      if (
        file.path === normalized ||
        file.path.startsWith(normalized + "/")
      ) {
        return true;
      }
    }

    for (const pattern of this.settings.ignoreFiles) {
      if (this.globMatch(file.path, pattern)) {
        return true;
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

  private globMatch(fullPath: string, pattern: string): boolean {
    const regexStr = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "⟨GLOBALLSTAR⟩")
      .replace(/\*/g, "[^/]*")
      .replace(/⟨GLOBALLSTAR⟩/g, ".*")
      .replace(/\?/g, "[^/]");
    return new RegExp(`^${regexStr}$`).test(fullPath);
  }

  // ------------------------------------------------------------
  //  设置持久化
  // ------------------------------------------------------------

  async loadSettings(): Promise<void> {
    const loaded = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);

    // 兼容旧版 string 格式
    if (typeof this.settings.ignoreFolders === "string") {
      this.settings.ignoreFolders = (
        this.settings.ignoreFolders as unknown as string
      )
        .split("\n")
        .filter((s: string) => s.trim());
    } else if (!Array.isArray(this.settings.ignoreFolders)) {
      this.settings.ignoreFolders = [];
    }

    if (typeof this.settings.ignoreFiles === "string") {
      this.settings.ignoreFiles = (
        this.settings.ignoreFiles as unknown as string
      )
        .split("\n")
        .filter((s: string) => s.trim());
    } else if (!Array.isArray(this.settings.ignoreFiles)) {
      this.settings.ignoreFiles = [];
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
