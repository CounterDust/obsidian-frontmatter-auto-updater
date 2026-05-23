import { App, PluginSettingTab, Setting } from "obsidian";
import type FrontmatterAutoUpdater from "./main";

// ================================================================
//  类型定义
// ================================================================

export interface PluginSettings {
  fieldName: string;
  dateFormat: string;
  ignoreFolders: string[];
  ignoreFiles: string[];
  showNotice: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  fieldName: "update_date",
  dateFormat: "YYYY-MM-DD HH:mm",
  ignoreFolders: [],
  ignoreFiles: [],
  showNotice: false,
};

const DATE_FORMAT_OPTIONS: Record<string, string> = {
  "YYYY-MM-DD": "YYYY-MM-DD",
  "YYYY-MM-DD HH:mm": "YYYY-MM-DD HH:mm",
  "YYYY-MM-DD HH:mm:ss": "YYYY-MM-DD HH:mm:ss",
  unix: "Unix 时间戳（秒）",
};

// ================================================================
//  设置面板
// ================================================================

export class SettingTab extends PluginSettingTab {
  plugin: FrontmatterAutoUpdater;
  private _cleanup: (() => void)[] = [];

  constructor(app: App, plugin: FrontmatterAutoUpdater) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    this._cleanup.forEach((fn) => fn());
    this._cleanup = [];

    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Frontmatter Auto Updater" });

    // --- 字段名 ---
    new Setting(containerEl)
      .setName("字段名")
      .setDesc("需要在保存时自动更新的 YAML 字段名。")
      .addText((text) =>
        text
          .setPlaceholder("update_date")
          .setValue(this.plugin.settings.fieldName)
          .onChange(async (value) => {
            this.plugin.settings.fieldName = value.trim();
            await this.plugin.saveSettings();
          })
      );

    // --- 时间格式 ---
    new Setting(containerEl)
      .setName("时间格式")
      .setDesc("选择写入 frontmatter 的时间戳格式。")
      .addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(DATE_FORMAT_OPTIONS)) {
          dropdown.addOption(value, label);
        }
        dropdown.setValue(this.plugin.settings.dateFormat);
        dropdown.onChange(async (value) => {
          this.plugin.settings.dateFormat = value;
          await this.plugin.saveSettings();
        });
      });

    // --- 通知开关 ---
    new Setting(containerEl)
      .setName("更新通知")
      .setDesc("当 frontmatter 字段更新时，显示通知消息。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showNotice)
          .onChange(async (value) => {
            this.plugin.settings.showNotice = value;
            await this.plugin.saveSettings();
          })
      );

    // --- 忽略文件夹 ---
    this.buildIgnoreSection(
      "忽略文件夹",
      "输入路径或 glob 模式（支持 * 和 **），从下拉列表选择或输入后点击 + 添加。",
      this.plugin.settings.ignoreFolders,
      () => this.getAllFolderPaths(),
      "输入文件夹路径..."
    );

    // --- 忽略文件 ---
    this.buildIgnoreSection(
      "忽略文件",
      "输入路径或 glob 模式（支持 * 和 **），从下拉列表选择或输入后点击 + 添加。",
      this.plugin.settings.ignoreFiles,
      () => this.getAllFilePaths(),
      "输入文件路径..."
    );
  }

  onClose(): void {
    this._cleanup.forEach((fn) => fn());
    this._cleanup = [];
  }

  // ------------------------------------------------------------
  //  忽略区域构建
  // ------------------------------------------------------------

  private buildIgnoreSection(
    title: string,
    desc: string,
    items: string[],
    getPaths: () => string[],
    placeholder: string
  ): void {
    const { containerEl } = this;

    // 标题
    containerEl.createEl("h3", { text: title });

    // 说明
    const descEl = containerEl.createDiv();
    descEl.textContent = desc;
    descEl.style.cssText =
      "font-size: 12px; color: var(--text-muted); margin-bottom: 8px;";

    // 输入组：输入框 + 加号按钮
    const inputGroup = containerEl.createDiv();
    inputGroup.style.cssText =
      "display: flex; gap: 8px; align-items: center; margin-bottom: 4px;";

    const input = inputGroup.createEl("input");
    input.type = "text";
    input.placeholder = placeholder;
    input.style.flex = "1";

    const addBtn = inputGroup.createEl("button");
    addBtn.textContent = "+";
    addBtn.style.cssText =
      "width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 18px; cursor: pointer;";

    // 下拉列表（文档流内普通块元素，不会被 overflow 裁切）
    const dropdownEl = containerEl.createDiv();
    dropdownEl.style.cssText = [
      "display: none",
      "border: 1px solid var(--background-modifier-border)",
      "border-radius: 4px",
      "max-height: 200px",
      "overflow-y: auto",
      "margin-bottom: 8px",
      "background: var(--background-primary)",
      "box-shadow: 0 4px 12px rgba(0,0,0,0.15)",
    ].join("; ");

    // 已添加列表
    const listEl = containerEl.createDiv();
    listEl.style.marginBottom = "16px";

    // --- 渲染已添加列表 ---
    const renderList = (): void => {
      listEl.empty();
      if (items.length === 0) {
        listEl.createDiv({
          text: "暂无忽略项",
          cls: "setting-item-description",
        });
        return;
      }
      for (const item of items) {
        const row = listEl.createDiv();
        row.style.cssText =
          "display: flex; align-items: center; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid var(--background-modifier-border);";

        const label = row.createSpan({ text: item });
        label.style.cssText =
          "font-family: var(--font-monospace); font-size: 13px;";

        const delBtn = row.createEl("button");
        delBtn.textContent = "×";
        delBtn.style.cssText =
          "background: none; border: none; cursor: pointer; color: var(--text-muted); font-size: 16px; padding: 0 4px;";
        delBtn.addEventListener("click", async () => {
          const idx = items.indexOf(item);
          if (idx !== -1) {
            items.splice(idx, 1);
            await this.plugin.saveSettings();
            renderList();
          }
        });
      }
    };
    renderList();

    // --- 添加逻辑 ---
    const addItem = async (value: string): Promise<void> => {
      const trimmed = value.trim();
      if (!trimmed || items.includes(trimmed)) return;
      items.push(trimmed);
      input.value = "";
      await this.plugin.saveSettings();
      renderList();
      closeDropdown();
    };

    addBtn.addEventListener("click", () => addItem(input.value));

    // --- 下拉列表逻辑 ---
    const closeDropdown = (): void => {
      dropdownEl.empty();
      dropdownEl.style.display = "none";
    };

    const showDropdown = (): void => {
      const rawValue = input.value.trim();
      const lower = rawValue.toLowerCase();
      const allPaths = getPaths();

      // 过滤已有路径
      let filtered: string[];
      if (!lower) {
        // 输入为空时显示全部（最多 10 条）
        filtered = allPaths.filter((p) => !items.includes(p)).slice(0, 10);
      } else {
        filtered = allPaths
          .filter(
            (p) => p.toLowerCase().includes(lower) && !items.includes(p)
          )
          .slice(0, 10);
      }

      // 检测 glob 通配符
      const hasGlob = /[*?]/.test(rawValue);
      const globPattern: string | null =
 			 hasGlob && rawValue && !items.includes(rawValue) ? rawValue : null;

      dropdownEl.empty();

      if (filtered.length === 0 && !globPattern) {
        dropdownEl.style.display = "none";
        return;
      }

      dropdownEl.style.display = "block";

      // glob 模式选项
      if (globPattern) {
        const opt = dropdownEl.createDiv();
        opt.textContent = `添加 glob 模式: ${globPattern}`;
        opt.style.cssText = [
          "padding: 6px 12px",
          "cursor: pointer",
          "font-size: 13px",
          "color: var(--text-accent)",
          "font-style: italic",
          "border-bottom: 1px solid var(--background-modifier-border)",
        ].join("; ");
        opt.addEventListener("mouseenter", () => {
          opt.style.background = "var(--background-modifier-hover)";
        });
        opt.addEventListener("mouseleave", () => {
          opt.style.background = "";
        });
        opt.addEventListener("mousedown", (e) => {
          e.preventDefault();
          addItem(globPattern);
        });
      }

      // 已有路径选项
      for (let i = 0; i < filtered.length; i++) {
        const path = filtered[i] ?? "";
				if (!path) continue;
        const opt = dropdownEl.createDiv();
        opt.textContent = path;

        let css =
          "padding: 6px 12px; cursor: pointer; font-size: 13px; font-family: var(--font-monospace);";
        if (i < filtered.length - 1) {
          css += " border-bottom: 1px solid var(--background-modifier-border);";
        }
        opt.style.cssText = css;

        opt.addEventListener("mouseenter", () => {
          opt.style.background = "var(--background-modifier-hover)";
        });
        opt.addEventListener("mouseleave", () => {
          opt.style.background = "";
        });
        opt.addEventListener("mousedown", (e) => {
          e.preventDefault();
          addItem(path);
        });
      }
    };

    // --- 事件监听 ---
    const onFocus = (): void => showDropdown();
    const onInput = (): void => showDropdown();
    const onBlur = (): void => {
      setTimeout(closeDropdown, 150);
    };
    const onKeydown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        closeDropdown();
        input.blur();
      } else if (e.key === "Enter") {
        e.preventDefault();
        addItem(input.value);
      }
    };

    input.addEventListener("focus", onFocus);
    input.addEventListener("input", onInput);
    input.addEventListener("blur", onBlur);
    input.addEventListener("keydown", onKeydown);

    this._cleanup.push(() => {
      input.removeEventListener("focus", onFocus);
      input.removeEventListener("input", onInput);
      input.removeEventListener("blur", onBlur);
      input.removeEventListener("keydown", onKeydown);
    });
  }

  // ------------------------------------------------------------
  //  路径扫描
  // ------------------------------------------------------------

  private getAllFolderPaths(): string[] {
    const folders: string[] = [];
    const walk = (path: string): void => {
      const af = this.app.vault.getAbstractFileByPath(path);
      if (!af || !("children" in af)) return;
      const children = (af as any).children;
      if (!Array.isArray(children)) return;
      for (const child of children) {
        if (child && "children" in child && child.path) {
  			  const childPath: string = child.path;
  			  folders.push(childPath);
  			  walk(childPath);
  			}
      }
    };
    walk("");
    return folders;
  }

  private getAllFilePaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f) => "extension" in f && (f as any).extension === "md")
      .map((f) => f.path);
  }
}
