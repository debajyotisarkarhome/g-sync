// Minimal Obsidian API stubs for unit tests.
export class Plugin {
  app: any;
  manifest: any;
  constructor(app?: any, manifest?: any) { this.app = app; this.manifest = manifest; }
  async loadData() { return null; }
  async saveData(_d: any) {}
  addCommand(_c: any) {}
  addRibbonIcon(_i: string, _t: string, _cb: any) { return document.createElement("div"); }
  addSettingTab(_t: any) {}
  registerObsidianProtocolHandler(_a: string, _cb: any) {}
  registerInterval(id: number) { return id; }
}
export class PluginSettingTab { app: any; plugin: any; containerEl: any;
  constructor(app: any, plugin: any) { this.app = app; this.plugin = plugin; this.containerEl = { empty() {}, createEl() { return {}; } }; }
}
export class Setting {
  constructor(_el: any) {}
  setName() { return this; } setDesc() { return this; }
  addText(cb: any) { cb({ setValue: () => ({ onChange: () => {} }), setPlaceholder: () => ({ setValue: () => ({ onChange: () => {} }) }) }); return this; }
  addToggle(cb: any) { cb({ setValue: () => ({ onChange: () => {} }) }); return this; }
  addButton(cb: any) { cb({ setButtonText: () => ({ onClick: () => {} }) }); return this; }
}
export class Notice { constructor(_m: string) {} }
export class TFile { path = ""; }
export function normalizePath(p: string) { return p.replace(/\\/g, "/").replace(/\/+/g, "/"); }
export async function requestUrl(_opts: any): Promise<any> { throw new Error("requestUrl not mocked in this test"); }
