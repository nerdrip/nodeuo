// Native scripts register and dispose independently of data.js. Keep their
// definitions available even while an admin override wins at lookup time.
// Both layers use the same registry normalization and alias rules.
export class MobileRegistry {
  constructor() {
    this.templates = new Map();
    this.local = null;
  }

  installLocal(rows) {
    const next = new this.constructor();
    for (const row of rows) next.register(row);
    this.local = next;
    return () => { if (this.local === next) this.local = null; };
  }

  defaultDefinitions() { return [...this.templates.values()]; }

  get(key) {
    if (this.local?.templates.has(key)) return this.local.templates.get(key);
    const base = this.getDefault(key);
    if (!this.local) return base;
    // Keep references through old class aliases working on overrides.
    return base ? this.local.templates.get(base.definitionId) ?? base : this.local.getDefault(key);
  }

  kinds() {
    if (!this.local) return [...this.templates.keys()].sort();
    return [...new Set([...this.templates.keys(), ...this.local.templates.keys()])].sort();
  }

  variants(bodyId) {
    const id = Number(bodyId);
    const all = this.local ? new Map([...this.templates, ...this.local.templates]) : this.templates;
    return [...all.values()].filter(template => template.bodyId === id);
  }
}
