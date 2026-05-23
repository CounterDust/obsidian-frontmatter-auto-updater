import { Plugin, TFile, moment } from "obsidian";
import { DEFAULT_SETTINGS, PluginSettings, SettingTab } from "./settings";

export default class FrontmatterAutoUpdater extends Plugin {
  settings!: PluginSettings;

  // 防循环标记：记录正在被插件修改的文件路径
  private processing: Set<string> = new Set();

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new SettingTab(this.app, this));

    // 监听文件修改事件
    this.registerEvent(
      this.app.vault.on("modify", async (abstractFile) => {
        if (abstractFile instanceof TFile) {
          await this.handleModify(abstractFile);
        }
      })
    );

    console.log("Frontmatter Auto Updater loaded");
  }

  onunload() {
    console.log("Frontmatter Auto Updater unloaded");
  }

  // ------------------------------------------------------------
  //  核心处理流程
  // ------------------------------------------------------------

  private async handleModify(file: TFile): Promise<void> {
    // 1. 只处理 Markdown 文件
    if (file.extension !== "md") return;

    // 2. 防循环：跳过插件自身正在修改的文件
    if (this.processing.has(file.path)) return;

    // 3. 跳过忽略列表中的文件
    if (this.isIgnored(file)) return;

    // 4. 读取文件内容并尝试更新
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

    // 检查 frontmatter 结构
    if (lines.length < 2 || (lines[0] ?? "").trim() !== "---") return;

    let endIndex = -1;
    for (let i = 1; i < lines.length; i++) {
      if ((lines[i] ?? "").trim() === "---") {
        endIndex = i;
        break;
      }
    }
    if (endIndex === -1) return;

    // 查找目标字段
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

    // 严格模式：字段不存在则不做任何操作
    if (!fieldFound) return;

    // 写回文件
    const newContent = lines.join("\n");

    this.processing.add(file.path);
    try {
      await this.app.vault.modify(file, newContent);
    } catch (e) {
      console.error(`[Frontmatter Auto Updater] write failed: ${file.path}`, e);
    } finally {
      setTimeout(() => {
        this.processing.delete(file.path);
      }, 200);
    }
  }


  // ------------------------------------------------------------
  //  忽略规则
  // ------------------------------------------------------------

  private isIgnored(file: TFile): boolean {
    const folders = this.splitLines(this.settings.ignoreFolders);
    for (const folder of folders) {
      const normalized = folder.replace(/\/+$/, "");
      if (
        file.path.startsWith(normalized + "/") ||
        file.path === normalized
      ) {
        return true;
      }
    }

    const patterns = this.splitLines(this.settings.ignoreFiles);
    for (const pattern of patterns) {
      if (this.globMatch(file.path, pattern)) {
        return true;
      }
    }

    return false;
  }

  private globMatch(path: string, pattern: string): boolean {
    const regexStr = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "⟨DS⟩")
      .replace(/\*/g, "[^/]*")
      .replace(/⟨DS⟩/g, ".*")
      .replace(/\?/g, "[^/]");
    return new RegExp(`^${regexStr}$`).test(path);
  }

  private splitLines(text: string): string[] {
    return text
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  // ------------------------------------------------------------
  //  时间格式化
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

  async loadSettings() {
    this.settings = Object.assign(
      {},
      DEFAULT_SETTINGS,
      (await this.loadData()) as Partial<PluginSettings>
    );
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
