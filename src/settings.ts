import { App, PluginSettingTab, Setting, TFolder } from "obsidian";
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
  private _closeAllDropdowns: (() => void)[] = [];
  private _cachedFolderPaths: string[] = [];
  private _cachedFilePaths: string[] = [];

  constructor(app: App, plugin: FrontmatterAutoUpdater) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    this._cleanup.forEach((fn) => fn());
    this._cleanup = [];
    this._closeAllDropdowns = [];

    this._cachedFolderPaths = this.scanFolderPaths();
    this._cachedFilePaths = this.scanFilePaths();

    const { containerEl } = this;
    containerEl.empty();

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
      this._cachedFolderPaths,
      "输入文件夹路径..."
    );

    // --- 忽略文件 ---
    this.buildIgnoreSection(
      "忽略文件",
      "输入路径或 glob 模式（支持 * 和 **），从下拉列表选择或输入后点击 + 添加。",
      this.plugin.settings.ignoreFiles,
      this._cachedFilePaths,
      "输入文件路径..."
    );
  }

  onClose(): void {
    this._closeAllDropdowns.forEach((fn) => fn());
    this._closeAllDropdowns = [];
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
    allPaths: string[],
    placeholder: string
  ): void {
    const { containerEl } = this;

    // ① 标题
    containerEl.createEl("h3", { text: title });

    // ② 描述 Setting
    new Setting(containerEl).setDesc(desc);

    // ③ 输入框 Setting
    const inputSetting = new Setting(containerEl);
    inputSetting.infoEl.style.display = "none";
    inputSetting.controlEl.style.width = "100%";
    inputSetting.controlEl.style.display = "flex";
    inputSetting.controlEl.style.gap = "4px";
    inputSetting.controlEl.style.alignItems = "center";

    const input = inputSetting.controlEl.createEl("input");
    input.type = "text";
    input.placeholder = placeholder;
    input.style.flex = "1";

    const addBtn = inputSetting.controlEl.createEl("button");
    addBtn.textContent = "+";
    addBtn.style.cssText =
      "width: 32px; height: 32px; flex-shrink: 0; font-size: 18px; cursor: pointer; display: flex; align-items: center; justify-content: center;";

    // ④ 已添加列表 Setting
    const listSetting = new Setting(containerEl);
    listSetting.infoEl.style.display = "none";
    listSetting.controlEl.style.width = "100%";
    listSetting.controlEl.style.display = "flex";
    listSetting.controlEl.style.flexDirection = "column";

    const listEl = listSetting.controlEl.createDiv();
    listEl.style.width = "100%";
    listEl.style.textAlign = "left";

    // --- fixed 定位的下拉浮层 ---
    const dropdownEl = document.createElement("div");
    dropdownEl.style.cssText = [
      "display: none",
      "position: fixed",
      "z-index: 99999",
      "max-height: 220px",
      "overflow-y: auto",
      "background: var(--background-secondary)",
      "border: 1px solid var(--background-modifier-border)",
      "border-radius: 6px",
      "box-shadow: 0 8px 24px rgba(0,0,0,0.4)",
      "padding: 4px",
    ].join("; ");
    document.body.appendChild(dropdownEl);

    // --- 渲染已添加列表（胶囊样式） ---
    const renderList = (): void => {
      listEl.empty();

      if (items.length === 0) {
        const emptyRow = listEl.createDiv();
        emptyRow.style.cssText =
          "padding: 6px 0; color: var(--text-muted); font-size: 13px; font-style: italic;";
        emptyRow.textContent = "暂无忽略项";
        return;
      }

      const pillsContainer = listEl.createDiv();
      pillsContainer.style.cssText =
        "display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 0;";

      for (const item of items) {
        const pill = pillsContainer.createDiv();
        pill.style.cssText = [
          "display: inline-flex",
          "align-items: center",
          "gap: 6px",
          "padding: 4px 4px 4px 10px",
          "background: var(--background-modifier-border)",
          "border-radius: 12px",
          "font-family: var(--font-monospace)",
          "font-size: 12px",
          "color: var(--text-normal)",
          "line-height: 1.4",
          "transition: background 0.15s ease",
        ].join("; ");

        const label = pill.createSpan({ text: item });
        label.style.cssText =
          "max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";

        const delBtn = pill.createEl("button");
        delBtn.textContent = "×";
        delBtn.style.cssText = [
          "width: 20px",
          "height: 20px",
          "display: flex",
          "align-items: center",
          "justify-content: center",
          "background: transparent",
          "border: none",
          "border-radius: 50%",
          "cursor: pointer",
          "color: var(--text-muted)",
          "font-size: 14px",
          "line-height: 1",
          "padding: 0",
          "transition: background 0.15s ease, color 0.15s ease",
          "flex-shrink: 0",
        ].join("; ");

        delBtn.addEventListener("mouseenter", () => {
          delBtn.style.background = "var(--background-modifier-hover)";
          delBtn.style.color = "var(--text-normal)";
        });
        delBtn.addEventListener("mouseleave", () => {
          delBtn.style.background = "transparent";
          delBtn.style.color = "var(--text-muted)";
        });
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

    // --- 定位下拉浮层 ---
    const positionDropdown = (): void => {
      const rect = input.getBoundingClientRect();
      dropdownEl.style.top = `${rect.bottom + 4}px`;
      dropdownEl.style.left = `${rect.left}px`;
      dropdownEl.style.width = `${rect.width}px`;
    };

    // --- 关闭当前下拉 ---
    const closeDropdown = (): void => {
      dropdownEl.empty();
      dropdownEl.style.display = "none";
    };

    this._closeAllDropdowns.push(closeDropdown);

    // --- 添加逻辑 ---
    const addItem = async (value: string): Promise<void> => {
      const trimmed = value.trim();
      if (!trimmed || trimmed === "/" || items.includes(trimmed)) return;
      items.push(trimmed);
      input.value = "";
      await this.plugin.saveSettings();
      renderList();
      closeDropdown();
    };

    const onAddBtnClick = (): void => {
      addItem(input.value);
    };
    addBtn.addEventListener("click", onAddBtnClick);

    // --- 构建带路径层次的选项 DOM ---
    const createPathOption = (
      container: HTMLDivElement,
      fullPath: string
    ): void => {
      const opt = container.createDiv();
      opt.style.cssText = [
        "padding: 6px 10px",
        "margin: 2px 4px",
        "border-radius: 4px",
        "cursor: pointer",
        "display: flex",
        "align-items: baseline",
        "font-size: 13px",
        "transition: background 0.1s ease",
      ].join("; ");

      const lastSlash = fullPath.lastIndexOf("/");
      if (lastSlash > 0) {
        const dirPart = fullPath.substring(0, lastSlash + 1);
        const namePart = fullPath.substring(lastSlash + 1);

        const dirSpan = opt.createSpan({ text: dirPart });
        dirSpan.style.cssText =
          "color: var(--text-muted); font-family: var(--font-monospace);";

        const nameSpan = opt.createSpan({ text: namePart });
        nameSpan.style.cssText =
          "color: var(--text-normal); font-weight: 600; font-family: var(--font-monospace);";
      } else {
        const nameSpan = opt.createSpan({ text: fullPath });
        nameSpan.style.cssText =
          "color: var(--text-normal); font-weight: 600; font-family: var(--font-monospace);";
      }

      opt.addEventListener("mouseenter", () => {
        opt.style.background = "var(--background-modifier-hover)";
      });
      opt.addEventListener("mouseleave", () => {
        opt.style.background = "";
      });
      opt.addEventListener("mousedown", (e) => {
        e.preventDefault();
        input.value = fullPath;
        closeDropdown();
        input.focus();
      });
    };

    // --- 显示下拉 ---
    const showDropdown = (): void => {
      this._closeAllDropdowns.forEach((fn) => {
        if (fn !== closeDropdown) fn();
      });

      const rawValue = input.value.trim();
      const lower = rawValue.toLowerCase();

      let filtered: string[];
      if (!lower) {
        filtered = allPaths.filter((p) => !items.includes(p)).slice(0, 10);
      } else {
        filtered = allPaths
          .filter(
            (p) => p.toLowerCase().includes(lower) && !items.includes(p)
          )
          .slice(0, 10);
      }

      const hasGlob = /[*?]/.test(rawValue);
      const globPattern: string | null =
        hasGlob && rawValue && !items.includes(rawValue) ? rawValue : null;

      dropdownEl.empty();

      if (filtered.length === 0 && !globPattern) {
        dropdownEl.style.display = "none";
        return;
      }

      positionDropdown();
      dropdownEl.style.display = "block";

      // glob 模式选项
      if (globPattern) {
        const opt = dropdownEl.createDiv();
        opt.style.cssText = [
          "padding: 6px 10px",
          "margin: 2px 4px",
          "border-radius: 4px",
          "cursor: pointer",
          "font-size: 13px",
          "color: var(--text-accent)",
          "font-style: italic",
          "font-weight: 600",
          "transition: background 0.1s ease",
        ].join("; ");
        opt.textContent = `添加 glob 模式: ${globPattern}`;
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
        createPathOption(dropdownEl, path);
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
      addBtn.removeEventListener("click", onAddBtnClick);
      dropdownEl.remove();
    });
  }

  // ------------------------------------------------------------
  //  路径扫描（过滤掉 vault 根目录）
  // ------------------------------------------------------------

  private scanFolderPaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter(
        (f) =>
          f instanceof TFolder &&
          f.path.replace(/^\/+$/, "").length > 0
      )
      .map((f) => f.path);
  }

  private scanFilePaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f) => "extension" in f && (f as any).extension === "md")
      .map((f) => f.path);
  }
}
