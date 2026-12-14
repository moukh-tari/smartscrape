import type { FieldDef, FieldSource } from '../shared/types';
import { newField } from '../shared/defaults';
import { processRecord } from '../shared/validate';
import { loosenSelector, readField, relativeSelector, safeQuery, safeQueryAll, stableClasses, uniqueSelector } from './dom';
import { buildItemSelector, inferType, nameFor } from './analyzer';
import { extractItems } from './extractor';
import { selectorForClickable } from './pagination';

interface PickerOptions {
  projectId: string;
  itemSelector?: string;
  fields?: FieldDef[];
  nextSelector?: string;
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: "Segoe UI", system-ui, -apple-system, sans-serif; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
.box { position: fixed; pointer-events: none; border-radius: 3px; }
.hover { outline: 2px solid #0E7C86; background: rgba(14,124,134,.10); }
.item { outline: 1px dashed #0E7C86; background: rgba(14,124,134,.05); }
.field { outline: 2px solid #E8962A; background: rgba(242,169,59,.18); }
.next { outline: 2px solid #7C3AED; background: rgba(124,58,237,.12); }
.panel { position: fixed; right: 16px; bottom: 16px; width: 380px; max-height: 70vh; display: flex; flex-direction: column;
  background: #fff; color: #1B2333; border: 1px solid #D5DBE5; border-radius: 12px; box-shadow: 0 18px 50px rgba(27,35,51,.28);
  pointer-events: auto; z-index: 2147483647; font-size: 13px; }
.head { padding: 12px 14px; border-bottom: 1px solid #E6EAF0; display: flex; align-items: center; gap: 8px; cursor: move; }
.dot { width: 10px; height: 10px; border-radius: 3px; background: #0E7C86; }
.title { font-weight: 600; font-size: 14px; flex: 1; }
.status { padding: 10px 14px; color: #4A5568; background: #F4F7FA; line-height: 1.45; }
.status b { color: #0E7C86; }
.tools { display: flex; gap: 6px; padding: 10px 14px; flex-wrap: wrap; border-bottom: 1px solid #E6EAF0; }
button { font: inherit; border: 1px solid #D5DBE5; background: #fff; color: #1B2333; border-radius: 7px; padding: 6px 10px; cursor: pointer; }
button:hover { border-color: #0E7C86; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #0E7C86; outline-offset: 1px; }
button.primary { background: #0E7C86; border-color: #0E7C86; color: #fff; font-weight: 600; }
button.on { background: #EDE9FE; border-color: #7C3AED; color: #5B21B6; }
button:disabled { opacity: .45; cursor: default; }
.fields { overflow: auto; padding: 6px 14px; flex: 1; }
.empty { color: #718096; padding: 12px 0; }
.row { border: 1px solid #E6EAF0; border-radius: 8px; padding: 8px; margin: 6px 0; }
.row-top { display: flex; gap: 6px; }
.row input { flex: 1; min-width: 0; border: 1px solid #D5DBE5; border-radius: 6px; padding: 5px 7px; font: inherit; }
.row select { border: 1px solid #D5DBE5; border-radius: 6px; padding: 4px; font: inherit; background: #fff; }
.val { margin-top: 6px; color: #4A5568; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.x { padding: 4px 8px; }
.foot { display: flex; gap: 8px; padding: 12px 14px; border-top: 1px solid #E6EAF0; justify-content: flex-end; }
.msg { color: #B45309; padding: 0 14px 8px; font-size: 12px; }
`;

export class VisualPicker {
  private host: HTMLDivElement;
  private root: ShadowRoot;
  private layer: HTMLDivElement;
  private panel: HTMLDivElement;
  private hoverBox: HTMLDivElement;
  private opts: PickerOptions;
  private itemSelector: string;
  private levels: Element[] = [];
  private levelIndex = 0;
  private fields: FieldDef[];
  private nextSelector?: string;
  private pickingNext = false;
  private message = '';
  private raf = 0;
  private onDone: () => void;

  constructor(opts: PickerOptions, onDone: () => void) {
    this.opts = opts;
    this.onDone = onDone;
    this.itemSelector = opts.itemSelector ?? '';
    this.fields = (opts.fields ?? []).map((f) => ({ ...f }));
    this.nextSelector = opts.nextSelector;
    this.host = document.createElement('div');
    this.host.setAttribute('data-smartscrape', 'picker');
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.layer = document.createElement('div');
    this.layer.className = 'layer';
    this.hoverBox = document.createElement('div');
    this.hoverBox.className = 'box hover';
    this.panel = document.createElement('div');
    this.panel.className = 'panel';
    this.root.append(style, this.layer, this.hoverBox, this.panel);
    document.documentElement.appendChild(this.host);
    document.addEventListener('mousemove', this.onMove, true);
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('mousedown', this.block, true);
    document.addEventListener('mouseup', this.block, true);
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('scroll', this.schedule, true);
    window.addEventListener('resize', this.schedule);
    this.render();
  }

  private isOwn(e: Event): boolean {
    return e.composedPath().includes(this.host);
  }

  private block = (e: Event) => {
    if (this.isOwn(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancel();
    }
  };

  private onMove = (e: MouseEvent) => {
    if (this.isOwn(e)) {
      this.hoverBox.style.display = 'none';
      return;
    }
    const el = e.target as Element;
    if (!el || el === document.documentElement || el === document.body) return;
    this.place(this.hoverBox, el);
  };

  private onClick = (e: MouseEvent) => {
    if (this.isOwn(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const el = e.target as Element;
    if (!el || el === document.documentElement || el === document.body) return;
    this.message = '';
    if (this.pickingNext) {
      const clickable = el.closest('a, button, [role="button"], input') ?? el;
      this.nextSelector = selectorForClickable(clickable);
      this.pickingNext = false;
    } else {
      this.addField(el);
    }
    this.render();
  };

  private place(box: HTMLElement, el: Element) {
    const r = el.getBoundingClientRect();
    box.style.display = r.width || r.height ? 'block' : 'none';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
  }

  private findLevels(el: Element): Element[] {
    const levels: Element[] = [];
    let node: Element | null = el;
    while (node && node !== document.body && node.parentElement) {
      const parent: Element = node.parentElement;
      const key = node.tagName + (stableClasses(node, 1)[0] ?? '');
      const similar = Array.from(parent.children).filter((c) => c.tagName + (stableClasses(c, 1)[0] ?? '') === key);
      if (similar.length >= 2) levels.push(node);
      node = parent;
    }
    return levels;
  }

  private setLevel(i: number) {
    const node = this.levels[i];
    if (!node?.parentElement) return;
    const key = node.tagName + (stableClasses(node, 1)[0] ?? '');
    const items = Array.from(node.parentElement.children).filter((c) => c.tagName + (stableClasses(c, 1)[0] ?? '') === key);
    const oldItems = this.itemSelector ? safeQueryAll(document, this.itemSelector) : [];
    const oldItem = oldItems.find((it) => it.contains(node) || node.contains(it));
    this.levelIndex = i;
    this.itemSelector = buildItemSelector(document, node.parentElement, items);
    if (oldItem) {
      this.fields = this.fields.map((f) => {
        const target = f.selector ? safeQuery(oldItem, f.selector) : oldItem;
        return target && node.contains(target) ? { ...f, selector: relativeSelector(node, target) } : f;
      });
    }
  }

  private addField(el: Element) {
    let item: Element | null = null;
    if (!this.itemSelector && !this.fields.length) {
      this.levels = this.findLevels(el);
      if (this.levels.length) {
        const best = this.levels.findIndex((lv) => {
          const p = lv.parentElement;
          return !!p && Array.from(p.children).filter((c) => c.tagName === lv.tagName).length >= 3 && lv !== el;
        });
        this.setLevel(best >= 0 ? best : 0);
      }
    }
    if (this.itemSelector) {
      item = safeQueryAll(document, this.itemSelector).find((it) => it.contains(el)) ?? null;
      if (!item) {
        this.message = 'That element is outside the highlighted items. Click inside an item, or use "Wider" to select a larger repeated block.';
        return;
      }
    }
    const tag = el.tagName;
    let source: FieldSource = tag === 'IMG' ? 'src' : 'text';
    const target = tag === 'IMG' ? el : el.closest('a') && !(el.textContent ?? '').trim() ? el.closest('a')! : el;
    if (target.tagName === 'A' && !(target.textContent ?? '').trim()) source = 'href';
    const selector = item ? loosenSelector(safeQueryAll(document, this.itemSelector).slice(0, 300), relativeSelector(item, target), target) : uniqueSelector(target);
    if (this.fields.some((f) => f.selector === selector && f.source === source)) {
      this.message = 'That element is already selected.';
      return;
    }
    const samples = (this.itemSelector ? safeQueryAll(document, this.itemSelector).slice(0, 10) : [document.documentElement]).map((it) => {
      const t = selector && item ? safeQuery(it, selector) : target;
      return t ? readField(t, { source }) : '';
    });
    const type = inferType(source, samples);
    let name = nameFor(target, source, type, samples);
    const used = new Set(this.fields.map((f) => f.name));
    if (used.has(name)) {
      let n = 2;
      while (used.has(`${name} ${n}`)) n++;
      name = `${name} ${n}`;
    }
    this.fields.push(newField({ name, selector, source, type }));
    if (target.tagName === 'A' && source === 'text' && !this.fields.some((f) => f.selector === selector && f.source === 'href')) {
      this.fields.push(newField({ name: `${name} URL`, selector, source: 'href', type: 'url' }));
    }
  }

  private preview(): Record<string, string> {
    if (!this.fields.length) return {};
    const raw = extractItems(document, this.itemSelector, this.fields).records[0] ?? {};
    return processRecord(raw, this.fields, location.href).data;
  }

  private schedule = () => {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.drawHighlights());
  };

  private drawHighlights() {
    this.layer.textContent = '';
    const frag = document.createDocumentFragment();
    const items = this.itemSelector ? safeQueryAll(document, this.itemSelector).slice(0, 300) : [];
    const vh = window.innerHeight;
    const add = (el: Element, cls: string) => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || (!r.width && !r.height)) return;
      const b = document.createElement('div');
      b.className = `box ${cls}`;
      this.place(b, el);
      frag.appendChild(b);
    };
    items.forEach((it) => add(it, 'item'));
    const roots: ParentNode[] = items.length ? items.slice(0, 100) : [document];
    for (const f of this.fields) {
      for (const r of roots) {
        const el = f.selector ? safeQuery(r, r === document ? f.selector.replace(/^:scope\s*>\s*/, '') : f.selector) : (r as Element);
        if (el && el.nodeType === 1) add(el as Element, 'field');
      }
    }
    if (this.nextSelector) {
      const n = safeQuery(document, this.nextSelector);
      if (n) add(n, 'next');
    }
    this.layer.appendChild(frag);
  }

  private esc(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  }

  private render() {
    const count = this.itemSelector ? safeQueryAll(document, this.itemSelector).length : 0;
    const pv = this.preview();
    const status = this.pickingNext
      ? 'Click the <b>Next page</b> button or link on the page.'
      : !this.fields.length
        ? 'Click any value you want to extract (a title, price, image…). Similar elements are detected automatically.'
        : this.itemSelector
          ? `<b>${count}</b> similar items highlighted. Keep clicking values inside one item to add fields.`
          : 'No repeating pattern found. Each run extracts one record per page.';
    const srcOpt = (f: FieldDef, v: FieldSource, label: string) => `<option value="${v}" ${f.source === v ? 'selected' : ''}>${label}</option>`;
    this.panel.innerHTML = `
      <div class="head"><span class="dot"></span><span class="title">SmartScrape visual selector</span><button class="x" data-act="cancel" title="Close (Esc)">✕</button></div>
      <div class="status">${status}</div>
      <div class="tools">
        <button data-act="narrow" ${this.levelIndex <= 0 || !this.levels.length ? 'disabled' : ''} title="Use a smaller repeated block">Narrower</button>
        <button data-act="wider" ${this.levelIndex >= this.levels.length - 1 ? 'disabled' : ''} title="Use a larger repeated block">Wider</button>
        <button data-act="next" class="${this.pickingNext ? 'on' : ''}">${this.nextSelector ? 'Next button ✓' : 'Pick Next button'}</button>
        <button data-act="reset" ${this.fields.length ? '' : 'disabled'}>Reset</button>
      </div>
      ${this.message ? `<div class="msg" style="padding-top:8px">${this.esc(this.message)}</div>` : ''}
      <div class="fields">
        ${
          this.fields.length
            ? this.fields
                .map(
                  (f, i) => `<div class="row">
              <div class="row-top">
                <input data-i="${i}" data-k="name" value="${this.esc(f.name)}" aria-label="Field name" />
                <select data-i="${i}" data-k="source" aria-label="Value">${srcOpt(f, 'text', 'Text')}${srcOpt(f, 'href', 'Link')}${srcOpt(f, 'src', 'Image')}${srcOpt(f, 'attr', 'Attribute')}</select>
                <button class="x" data-act="remove" data-i="${i}" title="Remove field">✕</button>
              </div>
              ${f.source === 'attr' ? `<div class="row-top" style="margin-top:6px"><input data-i="${i}" data-k="attr" placeholder="attribute name, e.g. data-id" value="${this.esc(f.attr ?? '')}" /></div>` : ''}
              <div class="val" title="${this.esc(pv[f.name] ?? '')}">${this.esc(pv[f.name] || '(empty in first item)')}</div>
            </div>`,
                )
                .join('')
            : '<div class="empty">No fields yet.</div>'
        }
      </div>
      <div class="foot"><button data-act="cancel">Cancel</button><button class="primary" data-act="save" ${this.fields.length ? '' : 'disabled'}>Save ${this.fields.length} field${this.fields.length === 1 ? '' : 's'}</button></div>`;
    this.panel.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => b.addEventListener('click', (e) => this.onAction(e, b.dataset.act!, Number(b.dataset.i))));
    this.panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((inp) =>
      inp.addEventListener('change', () => {
        const f = this.fields[Number(inp.dataset.i)];
        const k = inp.dataset.k as 'name' | 'source' | 'attr';
        if (k === 'source') {
          f.source = inp.value as FieldSource;
          f.type = f.source === 'src' ? 'image' : f.source === 'href' ? 'url' : f.type === 'url' || f.type === 'image' ? 'text' : f.type;
        } else if (k === 'name') f.name = inp.value.trim() || f.name;
        else f.attr = inp.value.trim();
        this.render();
      }),
    );
    this.enableDrag();
    this.schedule();
  }

  private enableDrag() {
    const head = this.panel.querySelector<HTMLElement>('.head');
    if (!head) return;
    head.onmousedown = (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const r = this.panel.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      const move = (ev: MouseEvent) => {
        this.panel.style.left = `${Math.max(0, ev.clientX - dx)}px`;
        this.panel.style.top = `${Math.max(0, ev.clientY - dy)}px`;
        this.panel.style.right = 'auto';
        this.panel.style.bottom = 'auto';
      };
      const up = () => {
        window.removeEventListener('mousemove', move, true);
        window.removeEventListener('mouseup', up, true);
      };
      window.addEventListener('mousemove', move, true);
      window.addEventListener('mouseup', up, true);
    };
  }

  private onAction(e: Event, act: string, i: number) {
    e.preventDefault();
    e.stopPropagation();
    this.message = '';
    switch (act) {
      case 'cancel':
        return this.cancel();
      case 'save':
        return this.save();
      case 'remove':
        this.fields.splice(i, 1);
        break;
      case 'reset':
        this.fields = [];
        this.itemSelector = '';
        this.levels = [];
        this.levelIndex = 0;
        break;
      case 'next':
        this.pickingNext = !this.pickingNext;
        break;
      case 'narrow':
        this.setLevel(this.levelIndex - 1);
        break;
      case 'wider':
        this.setLevel(this.levelIndex + 1);
        break;
    }
    this.render();
  }

  private save() {
    chrome.runtime
      .sendMessage({
        type: 'picker:result',
        result: { projectId: this.opts.projectId, itemSelector: this.itemSelector, fields: this.fields, nextSelector: this.nextSelector, url: location.href },
      })
      .catch(() => undefined);
    this.destroy();
  }

  private cancel() {
    chrome.runtime.sendMessage({ type: 'picker:cancel', projectId: this.opts.projectId }).catch(() => undefined);
    this.destroy();
  }

  destroy() {
    document.removeEventListener('mousemove', this.onMove, true);
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('mousedown', this.block, true);
    document.removeEventListener('mouseup', this.block, true);
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('scroll', this.schedule, true);
    window.removeEventListener('resize', this.schedule);
    cancelAnimationFrame(this.raf);
    this.host.remove();
    this.onDone();
  }
}
