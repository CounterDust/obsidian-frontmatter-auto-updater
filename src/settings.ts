import { App, PluginSettingTab, Setting, TFolder, TFile, setIcon, normalizePath } from "obsidian";
import type FrontmatterAutoUpdater from "./main";
import { t } from "./i18n";

// ================================================================
//  类型定义
// ================================================================

export interface PluginSettings {
  fieldName: string;
  dateFormat: string;
  ignorePaths: string[];
  showNotice: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  fieldName: "update_date",
  dateFormat: "YYYY-MM-DD HH:mm",
  ignorePaths: [],
  showNotice: false,
};

// ================================================================
//  树结构
// ================================================================

interface TreeNode {
  name: string;
  fullPath: string;
  isFolder: boolean;
  children: TreeNode[];
  isExplicit: boolean;
  isRedundant: boolean;
}

function buildTree(paths: string[]): TreeNode[] {
  const sorted = [...new Set(paths)].sort();
  const root: TreeNode[] = [];
  const nodeMap = new Map<string, TreeNode>();

  for (const path of sorted) {
    const isFolder = path.endsWith("/");
    const segments = path.replace(/\/$/, "").split("/");

    let currentChildren = root;
    let builtPath = "";

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i] ?? "";
      builtPath = i === 0 ? segment : builtPath + "/" + segment;
      const isLast = i === segments.length - 1;
      const nodePath = isLast ? path : builtPath + "/";

      let existing = nodeMap.get(nodePath);
      if (!existing) {
        existing = {
          name: segment,
          fullPath: nodePath,
          isFolder: isLast ? isFolder : true,
          children: [],
          isExplicit: isLast,
          isRedundant: false,
        };
        nodeMap.set(nodePath, existing);
        currentChildren.push(existing);
      } else if (isLast) {
        existing.isExplicit = true;
        existing.isFolder = isFolder;
      }

      if (!isLast) {
        currentChildren = existing.children;
      }
    }
  }

  sortTreeNodes(root);
  markRedundancy(root, []);

  return root;
}

function sortTreeNodes(nodes: TreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const node of nodes) {
    sortTreeNodes(node.children);
  }
}

function markRedundancy(
  nodes: TreeNode[],
  ancestorFolderPaths: string[]
): void {
  for (const node of nodes) {
    if (node.isExplicit && ancestorFolderPaths.length > 0) {
      node.isRedundant = true;
    }
    const nextAncestors =
      node.isExplicit && node.isFolder
        ? [...ancestorFolderPaths, node.fullPath]
        : ancestorFolderPaths;
    markRedundancy(node.children, nextAncestors);
  }
}

function renderTreeNodes(
  container: HTMLElement,
  nodes: TreeNode[],
  depth: number,
  onDelete: (path: string) => void
): void {
  for (const node of nodes) {
    const row = container.createDiv();
    row.style.cssText = [
      "display: flex",
      "align-items: center",
      "justify-content: space-between",
      `padding: 5px 4px 5px ${12 + depth * 20}px`,
      "border-radius: 4px",
      "transition: background 0.1s ease",
    ].join("; ");

    row.addEventListener("mouseenter", () => {
      row.style.background = "var(--background-modifier-hover)";
    });
    row.addEventListener("mouseleave", () => {
      row.style.background = "";
    });

    const left = row.createDiv();
    left.style.cssText =
      "display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0;";

    if (node.isFolder) {
      const arrow = left.createSpan({ text: "▼" });
      arrow.style.cssText =
        "font-size: 7px; color: var(--text-muted); flex-shrink: 0;";
    }

    if (node.isExplicit && node.isRedundant) {
      const warnIcon = left.createSpan();
      setIcon(warnIcon, "alert-circle");
      warnIcon.style.cssText = [
        "display: flex",
        "align-items: center",
        "flex-shrink: 0",
        "color: var(--text-error)",
      ].join("; ");
    }

    const nameSpan = left.createSpan({ text: node.name });
    nameSpan.title = node.fullPath;

    if (!node.isExplicit) {
      nameSpan.style.cssText =
        "font-family: var(--font-monospace); font-size: 12px; color: var(--text-muted); font-style: italic;";
    } else if (node.isRedundant) {
      nameSpan.style.cssText = [
        "font-family: var(--font-monospace)",
        "font-size: 13px",
        "color: var(--text-error)",
        "font-weight: 600",
      ].join("; ");

      const badge = left.createSpan({ text: t("tag-redundant") });
      badge.style.cssText = [
        "font-size: 10px",
        "font-weight: 700",
        "letter-spacing: 0.3px",
        "padding: 1px 6px",
        "border-radius: 3px",
        "border: 1px solid var(--text-error)",
        "color: var(--text-error)",
        "background: transparent",
        "line-height: 1.5",
        "flex-shrink: 0",
      ].join("; ");
    } else {
      nameSpan.style.cssText = [
        "font-family: var(--font-monospace)",
        "font-size: 13px",
        "color: var(--text-normal)",
        node.isFolder ? "font-weight: 600" : "",
      ]
        .filter(Boolean)
        .join("; ");
    }

    if (node.isExplicit) {
      const delBtn = row.createEl("button");
      setIcon(delBtn, "trash");
      delBtn.classList.add("clickable-icon");
      delBtn.setAttribute("aria-label", "Remove");

      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onDelete(node.fullPath);
      });
    }


    if (node.children.length > 0) {
      renderTreeNodes(container, node.children, depth + 1, onDelete);
    }
  }
}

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

    new Setting(containerEl)
      .setName(t("setting-fieldName"))
      .setDesc(t("setting-fieldName-desc"))
      .addText((text) =>
        text
          .setPlaceholder("update_date")
          .setValue(this.plugin.settings.fieldName)
          .onChange(async (value) => {
            this.plugin.settings.fieldName = value.trim();
            await this.plugin.saveSettings();
          })
      );

    const dateOptions: Record<string, string> = {
      "YYYY-MM-DD": "YYYY-MM-DD",
      "YYYY-MM-DD HH:mm": "YYYY-MM-DD HH:mm",
      "YYYY-MM-DD HH:mm:ss": "YYYY-MM-DD HH:mm:ss",
      unix: t("setting-dateFormat-unix"),
    };

    new Setting(containerEl)
      .setName(t("setting-dateFormat"))
      .setDesc(t("setting-dateFormat-desc"))
      .addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(dateOptions)) {
          dropdown.addOption(value, label);
        }
        dropdown.setValue(this.plugin.settings.dateFormat);
        dropdown.onChange(async (value) => {
          this.plugin.settings.dateFormat = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName(t("setting-showNotice"))
      .setDesc(t("setting-showNotice-desc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showNotice)
          .onChange(async (value) => {
            this.plugin.settings.showNotice = value;
            await this.plugin.saveSettings();
          })
      );

    this.buildIgnoreSection(
      t("setting-ignore"),
      t("setting-ignore-desc"),
      this.plugin.settings.ignorePaths,
      t("placeholder-path")
    );
  }

  onClose(): void {
    this._closeAllDropdowns.forEach((fn) => fn());
    this._closeAllDropdowns = [];
    this._cleanup.forEach((fn) => fn());
    this._cleanup = [];
  }

  // ------------------------------------------------------------
  //  冗余检测（★ normalizePath）
  // ------------------------------------------------------------

  private isRedundant(item: string, items: string[]): boolean {
    const ni = normalizePath(item);
    return items.some((other) => {
      const no = normalizePath(other);
      if (no === ni) return false;
      if (no.endsWith("/") && ni.startsWith(no)) return true;
      if (ni.endsWith("/") && no.startsWith(ni)) return true;
      return false;
    });
  }

  // ------------------------------------------------------------
  //  忽略区域构建
  // ------------------------------------------------------------

  private buildIgnoreSection(
    title: string,
    desc: string,
    items: string[],
    placeholder: string
  ): void {
    const { containerEl } = this;
    const allPaths = [...this._cachedFolderPaths, ...this._cachedFilePaths];

    containerEl.createEl("h3", { text: title });
    new Setting(containerEl).setDesc(desc);

    // ③ 输入框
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

    inputSetting.addButton((btn) => {
      btn.setIcon("plus").setTooltip("Add").onClick(() => {
        addItem(input.value);
      });
    });

    // ④ 已忽略列表
    const listSetting = new Setting(containerEl);
    listSetting.infoEl.style.display = "none";
    listSetting.controlEl.style.width = "100%";
    listSetting.controlEl.style.display = "flex";
    listSetting.controlEl.style.flexDirection = "column";

    const listEl = listSetting.controlEl.createDiv();
    listEl.style.width = "100%";
    listEl.style.textAlign = "left";

    // ⑤ 下拉浮层
    const dropdownEl = document.createElement("div");
    dropdownEl.style.cssText = [
      "display: none",
      "position: fixed",
      "z-index: 99999",
      "max-height: 280px",
      "overflow-y: auto",
      "background: var(--background-secondary)",
      "border: 1px solid var(--background-modifier-border)",
      "border-radius: 6px",
      "box-shadow: 0 8px 24px rgba(0,0,0,0.4)",
      "padding: 4px",
    ].join("; ");
    document.body.appendChild(dropdownEl);

    // --- 渲染已忽略列表 ---
    const renderList = (): void => {
      listEl.empty();

      if (items.length === 0) {
        const emptyRow = listEl.createDiv();
        emptyRow.style.cssText =
          "padding: 6px 0; color: var(--text-muted); font-size: 13px; font-style: italic;";
        emptyRow.textContent = t("dropdown-empty");
        return;
      }

      const tree = buildTree(items);
      const treeContainer = listEl.createDiv();
      treeContainer.style.cssText = [
        "display: flex",
        "flex-direction: column",
        "padding: 4px 0",
        "max-height: 200px",
        "overflow-y: auto",
        "border: 1px solid var(--background-modifier-border)",
        "border-radius: 6px",
      ].join("; ");

      renderTreeNodes(treeContainer, tree, 0, async (path) => {
        const idx = items.indexOf(path);
        if (idx !== -1) {
          items.splice(idx, 1);
          await this.plugin.saveSettings();
          renderList();
        }
      });
    };
    renderList();

    // --- 定位下拉浮层 ---
    const positionDropdown = (): void => {
      const rect = input.getBoundingClientRect();
      const vh = window.innerHeight;
      const gap = 4;
      const maxH = 280;

      const spaceBelow = vh - rect.bottom - gap;
      const spaceAbove = rect.top - gap;

      if (spaceBelow >= 150) {
        dropdownEl.style.top = `${rect.bottom + gap}px`;
        dropdownEl.style.maxHeight = `${Math.min(maxH, spaceBelow)}px`;
      } else if (spaceAbove > spaceBelow) {
        const h = Math.min(maxH, spaceAbove);
        dropdownEl.style.top = `${rect.top - gap - h}px`;
        dropdownEl.style.maxHeight = `${h}px`;
      } else {
        dropdownEl.style.top = `${rect.bottom + gap}px`;
        dropdownEl.style.maxHeight = `${Math.max(100, spaceBelow)}px`;
      }

      dropdownEl.style.left = `${rect.left}px`;
      dropdownEl.style.width = `${rect.width}px`;
    };

    const closeDropdown = (): void => {
      dropdownEl.empty();
      dropdownEl.style.display = "none";
    };

    this._closeAllDropdowns.push(closeDropdown);

    // --- 添加逻辑（★ normalizePath） ---
    const addItem = async (value: string): Promise<void> => {
      let trimmed = value.trim();
      if (!trimmed || trimmed === "/") return;

      trimmed = normalizePath(trimmed);

      if (!trimmed.endsWith("/")) {
        const asFolder = trimmed + "/";
        if (allPaths.includes(asFolder)) {
          trimmed = asFolder;
        }
      }

      if (items.includes(trimmed)) return;

      items.push(trimmed);
      input.value = "";
      await this.plugin.saveSettings();
      renderList();
      closeDropdown();
    };

    // --- 下拉选项构建 ---
    const createDropdownOption = (
      container: HTMLDivElement,
      fullPath: string,
      isFolder: boolean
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

      if (isFolder) {
        const folderIcon = opt.createSpan();
        setIcon(folderIcon, "folder");
        folderIcon.style.cssText =
          "display: flex; align-items: center; margin-right: 6px; color: var(--text-muted); flex-shrink: 0;";
        const span = opt.createSpan({ text: fullPath });
        span.style.cssText =
          "font-family: var(--font-monospace); font-weight: 600; color: var(--text-normal);";
      } else {
        const fileIcon = opt.createSpan();
        setIcon(fileIcon, "file-text");
        fileIcon.style.cssText =
          "display: flex; align-items: center; margin-right: 6px; color: var(--text-muted); flex-shrink: 0;";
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
          const span = opt.createSpan({ text: fullPath });
          span.style.cssText =
            "color: var(--text-normal); font-weight: 600; font-family: var(--font-monospace);";
        }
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

    // --- 显示下拉（★ normalizePath 过滤输入） ---
    const showDropdown = (): void => {
      this._closeAllDropdowns.forEach((fn) => {
        if (fn !== closeDropdown) fn();
      });

      const rawValue = input.value.trim();
      const lower = normalizePath(rawValue).toLowerCase();

      const allMatchingFolders = this._cachedFolderPaths.filter(
        (p) => !items.includes(p) && p.toLowerCase().includes(lower)
      );
      const allMatchingFiles = this._cachedFilePaths.filter(
        (p) => !items.includes(p) && p.toLowerCase().includes(lower)
      );

      const filteredFolders = allMatchingFolders.slice(0, 5);
      const filteredFiles = allMatchingFiles.slice(0, 5);
      const needsRefine =
        allMatchingFolders.length > 5 || allMatchingFiles.length > 5;

      dropdownEl.empty();

      if (filteredFolders.length === 0 && filteredFiles.length === 0) {
        dropdownEl.style.display = "none";
        return;
      }

      positionDropdown();
      dropdownEl.style.display = "block";

      if (filteredFolders.length > 0) {
        for (const folder of filteredFolders) {
          createDropdownOption(dropdownEl, folder, true);
        }
      }

      if (filteredFolders.length > 0 && filteredFiles.length > 0) {
        const divider = dropdownEl.createDiv();
        divider.style.cssText =
          "height: 1px; background: var(--background-modifier-border); margin: 4px 8px;";
      }

      if (filteredFiles.length > 0) {
        for (const file of filteredFiles) {
          createDropdownOption(dropdownEl, file, false);
        }
      }

      if (needsRefine) {
        const hint = dropdownEl.createDiv();
        hint.style.cssText = [
          "padding: 6px 10px",
          "margin: 2px 4px",
          "font-size: 12px",
          "color: var(--text-muted)",
          "font-style: italic",
          "text-align: center",
          "border-top: 1px solid var(--background-modifier-border)",
        ].join("; ");
        hint.textContent = t("dropdown-refine");
      }
    };

    // document capture scroll 监听
    const onScroll = (): void => {
      if (dropdownEl.style.display !== "none") {
        const rect = input.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) {
          closeDropdown();
        } else {
          positionDropdown();
        }
      }
    };

    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });

    // --- 事件监听 ---
    const onFocus = (): void => {
      requestAnimationFrame(() => showDropdown());
    };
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
      document.removeEventListener("scroll", onScroll, { capture: true });
      dropdownEl.remove();
    });
  }

  // ------------------------------------------------------------
  //  路径扫描（★ normalizePath 安全兜底）
  // ------------------------------------------------------------

  private scanFolderPaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter(
        (f) => f instanceof TFolder && f.path.replace(/^\/+$/, "").length > 0
      )
      .map((f) => {
        const p = normalizePath(f.path);
        return p.endsWith("/") ? p : p + "/";
      });
  }

  private scanFilePaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f): f is TFile => f instanceof TFile && f.extension === "md")
      .map((f) => normalizePath(f.path));
  }
}
