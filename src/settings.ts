import { App, PluginSettingTab, Setting, moment } from "obsidian";
import type FrontmatterAutoUpdater from "./main";

// ================================================================
//  类型定义
// ================================================================

export interface PluginSettings {
  fieldName: string;
  dateFormat: string;
  ignoreFolders: string;
  ignoreFiles: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  fieldName: "update_date",
  dateFormat: "YYYY-MM-DD HH:mm",
  ignoreFolders: "",
  ignoreFiles: "",
};

// 预设的时间格式选项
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

  constructor(app: App, plugin: FrontmatterAutoUpdater) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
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

    // --- 忽略文件夹 ---
    new Setting(containerEl)
      .setName("忽略文件夹")
      .setDesc("每行一个文件夹路径，这些文件夹中的笔记不会被更新。")
      .addTextArea((text) =>
        text
          .setPlaceholder("templates\narchive")
          .setValue(this.plugin.settings.ignoreFolders)
          .onChange(async (value) => {
            this.plugin.settings.ignoreFolders = value;
            await this.plugin.saveSettings();
          })
      );

    // --- 忽略文件 ---
    new Setting(containerEl)
      .setName("忽略文件")
      .setDesc(
        "每行一个 glob 模式，匹配的文件不会被更新。支持 * 和 **。"
      )
      .addTextArea((text) =>
        text
          .setPlaceholder("**/template/*.md\ndraft-*.md")
          .setValue(this.plugin.settings.ignoreFiles)
          .onChange(async (value) => {
            this.plugin.settings.ignoreFiles = value;
            await this.plugin.saveSettings();
          })
      );
  }
}
