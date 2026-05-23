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

  // 全局下拉管理：任何下拉打开前先关闭其他
  private _closeAllDropdowns: (() => void)[] = [];

  // 路径缓存（display 时一次性扫描）
  private _cachedFolderPaths: string[] = [];
  private _cachedFilePaths: string[] = [];

  constructor(app: App, plugin: FrontmatterAutoUpdater) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    // 清理上一次的事件监听和下拉
    this._cleanup.forEach((fn) => fn());
    this._cleanup = [];
    this._closeAllDropdowns = [];

    // 一次性扫描并缓存路径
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
    // 关闭所有下拉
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

    // 使用 Setting 构建，保持与其他配置条目一致的容器宽度
    const setting = new Setting(containerEl).setName(title).setDesc(desc);

    // 纵向布局
    setting.settingEl.style.flexDirection = "column";
    setting.settingEl.style.alignItems = "stretch";
    setting.infoEl.style.flex = "none";

    // 输入控制栏
    setting.controlEl.style.flex = "none";
    setting.controlEl.style.width = "100%";
    setting.controlEl.style.marginTop = "8px";
    setting.controlEl.style.display = "flex";
    setting.controlEl.style.gap = "4px";
    setting.controlEl.style.alignItems = "center";

    // 输入框
    const input = setting.controlEl.createEl("input");
    input.type = "text";
    input.placeholder = placeholder;
    input.style.flex = "1";

    // 加号按钮
    const addBtn = setting.controlEl.createEl("button");
    addBtn.textContent = "+";
    addBtn.style.cssText =
      "width: 32px; height: 32px; flex-shrink: 0; font-size: 18px; cursor: pointer; display: flex; align-items: center; justify-content: center;";

    // fixed 定位的下拉浮层（挂载到 body，脱离所有祖先 overflow）
    const dropdownEl = document.createElement("div");
    dropdownEl.style.cssText = [
      "display: none",
      "position: fixed",
      "z-index: 99999",
      "max-height: 200px",
      "overflow-y: auto",
      "background: var(--background-primary)",
      "border: 1px solid var(--background-modifier-border)",
      "border-radius: 4px",
      "box-shadow: 0 6px 20px rgba(0,0,0,0.35)",
    ].join("; ");
    document.body.appendChild(dropdownEl);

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

    // 注册到全局关闭数组
    this._closeAllDropdowns.push(closeDropdown);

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

    const onAddBtnClick = (): void => {
      addItem(input.value);
    };
    addBtn.addEventListener("click", onAddBtnClick);

    // --- 显示下拉 ---
    const showDropdown = (): void => {
      // 先关闭所有其他下拉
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

      // 定位并显示
      positionDropdown();
      dropdownEl.style.display = "block";

      // glob 模式选项
      if (globPattern) {
        const opt = dropdownEl.createDiv();
        opt.textContent = `添加 glob 模式: ${globPattern}`;
        opt.style.cssText =
          "padding: 6px 12px; cursor: pointer; font-size: 13px; color: var(--text-accent); font-style: italic; border-bottom: 1px solid var(--background-modifier-border);";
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

    // 窗口滚动/缩放时重新定位下拉
    const onScroll = (): void => {
      if (dropdownEl.style.display === "block") {
        positionDropdown();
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
      // 移除下拉浮层
      dropdownEl.remove();
    });
  }

  // ------------------------------------------------------------
  //  路径扫描
  // ------------------------------------------------------------

  private scanFolderPaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f) => f instanceof TFolder)
      .map((f) => f.path);
  }

  private scanFilePaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f) => "extension" in f && (f as any).extension === "md")
      .map((f) => f.path);
  }
}
