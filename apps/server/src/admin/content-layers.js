// Shared by the visual and JSON editors. Keep a draft row's published index
// across insertions and deletions. A null index denotes an addition, while
// negative indices address installed rows currently hidden by the profile.
(function (global) {
  'use strict';
  const same = (left, right) => left === right || JSON.stringify(left) === JSON.stringify(right);
  const title = type => type[0].toUpperCase() + type.slice(1);
  const warning = file => file === 'world/xmlspawners.json'
    ? ' Saved spawn groups use row positions. Changing the order can affect existing spawners.' : '';

  class Layers {
    constructor(payload) {
      this.info = payload.layers;
      this.published = payload.data;
      this.origins = payload.origins;
      this.added = new Set(this.info?.custom);
      this.hidden = new Map(this.info?.removed?.map(({key,value}) => [key, value]));
      this.array = this.info?.type === 'array';
      this.groups = new Map();
      if(this.info?.type==='object')for (const [name,data] of Object.entries(payload.data)) {
        if (!Array.isArray(data) || this.added.has(name)) continue;
        const layers=this.info.groups?.[name]??{type:'array',overrides:{},custom:[],removed:[]};
        this.groups.set(name,new Layers({layers,data}));
      }
      if (this.origins) this.definitions = new Map(payload.data.map(row => [row.definitionId, row]));
    }
    get enabled() { return !!(this.info || this.origins); }
    // A snapshot stores the row identity map by reference. Structural edits
    // replace that map instead of modifying earlier undo entries.
    snapshot() { return { keys:this.keys, base:this.base, imported:this.imported,
      groups:Object.fromEntries([...this.groups].map(([key,group])=>[key,group.snapshot()])) }; }
    resume({ keys, base, imported, groups } = {}) {
      for (const [key,group] of this.groups) group.resume(groups?.[key] ?? {base:base?.[key],imported});
      this.keys = keys;
      this.base = base;
      this.imported = imported;
    }
    rowKeys(data) {
      if (!this.array || this.base || this.imported) return;
      if (this.keys?.length === data.length) return this.keys;
      if (this.published.length === data.length) return Array.from(data.keys());
    }
    splice(length, index, count, ...inserted) {
      if (!this.array || this.imported) return;
      this.keys = this.keys ? [...this.keys] : Array.from({length}, (_,i) => i);
      this.keys.splice(index, count, ...inserted);
    }
    source(key) { return this.keys ? this.keys[key] : key; }
    // Row positions are not identities. Inserting a restored entry at its
    // raw installed index can shift other rows if earlier ones are hidden.
    rank(source) {
      if (source == null) return null;
      if (this.base) return source;
      if (source < 0) return -source - 1;
      if (!this.added.size && !this.hidden.size && !this.info.moved) return source;
      if (!this.ranks) {
        this.ranks = [];
        const reserved = new Set([...this.hidden.keys(),...Object.values(this.info.moved ?? {})]);
        let next=0;
        for (const key of this.published.keys()) {
          if (this.added.has(key)) this.ranks.push(null);
          else if (this.info.moved?.[key]!=null) this.ranks.push(this.info.moved[key]);
          else {
            while (reserved.has(next)) next++;
            this.ranks.push(next++);
          }
        }
      }
      return this.ranks[source];
    }
    moved(key) {
      if (!this.array || this.base || !this.info.moved) return false;
      if (!this.keys) return this.info.moved[key]!=null;
      if (this.sequence!==this.keys) {
        this.sequence=this.keys;
        const ranks=this.keys.map(source=>this.rank(source));
        const sorted=ranks.filter(index=>index!=null).sort((a,b)=>a-b);
        let cursor=0;
        this.moves=ranks.map(index=>index!=null && sorted[cursor++]!==index);
      }
      return this.moves[key];
    }
    insert(data, source, value) {
      const rank=this.rank(source);
      let index=0;
      for (let i=0;i<data.length;i++) {
        const other=this.rank(this.source(i));
        if (other==null) continue;
        if (other>rank) { index=i;break; }
        index=i+1;
      }
      this.splice(data.length,index,0,source);
      data.splice(index,0,structuredClone(value));
      return index;
    }
    original(key) {
      const index = this.source(key);
      if (index == null) return;
      if (this.base) return Object.hasOwn(this.base,index) ? this.base[index] : undefined;
      if (this.array && index < 0) return this.hidden.get(-index - 1);
      if (this.added.has(index)) return;
      if (Object.hasOwn(this.info.overrides, index)) return this.info.overrides[index];
      if (Object.hasOwn(this.published,index)) return this.published[index];
      if (!this.array) return this.hidden.get(index);
    }
    status(data, key) {
      if (this.origins) {
        const row = data[key], id = row?.definitionId;
        if (this.base) {
          if (this.base !== this.lastBase) {
            this.lastBase = this.base;
            this.installed = new Map(this.base.map(item => [item.definitionId,item]));
          }
          return !this.installed.has(id) ? 'custom' : same(this.installed.get(id),row) ? 'default' : 'override';
        }
        if (!this.definitions.has(id)) return 'custom';
        if (Object.hasOwn(this.origins,id)) return this.origins[id];
        return same(row,this.definitions.get(id)) ? 'default' : 'override';
      }
      if (!this.info) return '';
      if (this.imported && this.array) return 'imported';
      const original = this.original(key);
      return original === undefined ? 'custom' : !this.moved(key) && same(data[key],original) ? 'default' : 'override';
    }
    // Compute the review list only on demand. Comparing a six-figure
    // decoration catalogue for every keystroke stalls the entire editor.
    changes(data) {
      const rows = [];
      if (this.imported && this.array) return rows;
      const keys = Array.isArray(data) ? data.keys() : Object.keys(data);
      for (const key of keys) {
        const group=this.groups.get(key);
        if(group&&Array.isArray(data[key])&&!group.imported){
          for(const row of group.changes(data[key]))rows.push({...row,group:key});
          continue;
        }
        const type = this.status(data,key);
        if (type !== 'default') rows.push({key,type});
      }
      if (this.origins) return rows;
      const installed = this.base ?? this.published;
      if (this.array) {
        const kept = this.keys && new Set(this.keys);
        if (kept) for (const index of installed.keys()) {
          if (!kept.has(index) && (this.base || !this.added.has(index))) {
            rows.push({key:index,type:'removed',source:index,
              value:!this.base && Object.hasOwn(this.info.overrides,index) ? this.info.overrides[index] : installed[index]});
          }
        }
        if (!this.base) for (const [key,value] of this.hidden) {
          const source = -key - 1;
          if (!kept?.has(source)) rows.push({key,type:'removed',source,value});
        }
      } else {
        for (const key of new Set([...Object.keys(installed), ...(this.base ? [] : this.hidden.keys())])) {
          if (Object.hasOwn(data,key)) continue;
          const value = this.original(key);
          if (value !== undefined) rows.push({key,type:'removed',value});
        }
      }
      return rows;
    }
    restore(data, entry) {
      const {key,type} = entry;
      if (type === 'removed') {
        if (this.array) {
          return this.insert(data, entry.source, entry.value);
        }
        Object.defineProperty(data,key,{value:structuredClone(entry.value),enumerable:true,writable:true,configurable:true});
      } else if (type === 'override') {
        if (this.moved(key)) {
          const source=this.source(key),original=this.original(key);
          this.splice(data.length,key,1);data.splice(key,1);
          return this.insert(data,source,original);
        }
        data[key] = structuredClone(this.original(key));
        this.groups.get(key)?.resume({base:this.original(key)});
      }
      return key;
    }
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, action) {
    const node = element('button',text);
    node.type = 'button';
    node.onclick = action;
    return node;
  }
  function badge(type) {
    const node = element('span',title(type),'content-badge');
    node.dataset.origin = type;
    return node;
  }
  function label(key, value) {
    const name = value?.name ?? value?.definitionId ?? value?.id ?? value?.title ?? value?.type ?? '';
    const coords = value?.x != null ? ` · map ${value.map} · ${value.x}, ${value.y}, ${value.z}` : '';
    return `${key} · ${name}${coords}`;
  }
  function definitionURL(file,id) {
    const path = {
      'config/items.json':'/item-studio?',
      'config/item-types.json':'/item-studio?',
      'config/npcs.json':'/npc-studio?kind=npcs&',
      'config/monsters.json':'/npc-studio?kind=monsters&',
    }[file];
    return path && id ? path + 'id=' + encodeURIComponent(id) : '';
  }

  // This dialog only changes the draft. The editor owns publishing,
  // permissions, undo history and the optimistic revision check.
  function review({layers, file, data, revision, writable, before, changed, reset, key, canOpenStudio, group}) {
    const modal = element('dialog',null,'content-review');
    modal.setAttribute('aria-label','Review local changes');
    const head = element('header');
    const close = button('Close',() => modal.close());
    head.append(element('h2','Review local changes'),close);
    const intro = element('p',`${file}${group ? ' / '+group : ''} · The installed source stays unchanged. Restore actions update this draft until you save.`);
    const content = element('section');
    const foot = element('footer');
    const error = element('p',null,'content-error');
    error.setAttribute('role','alert');
    modal.append(head,intro,content,error,foot);
    modal.onclose = () => modal.remove();
    document.body.append(modal);
    function fileRestore() {
      const action = button('Restore entire file', async () => {
        if (!global.confirm(`Load the installed version of ${file} into the draft? This removes every override, local addition and unpublished change in this file.${warning(file)}`)) return;
        action.disabled = true;
        try {
          const response = await fetch('/api/data-tree/file?base=1&path=' + encodeURIComponent(file), {cache:'no-store'});
          const result = await response.json();
          if (!response.ok || result.error) throw Error(result.error || 'Unable to load defaults.');
          if (result.revision && revision !== result.revision) throw Error('This file has changed. Reload it before restoring defaults.');
          if (!modal.open) return;
          before();
          layers.resume({base:result.data});
          reset(structuredClone(result.data));
          modal.close();
        } catch (e) { error.textContent = e.message; action.disabled = false; }
      });
      action.dataset.restoreFile = '';
      if (writable && !group) foot.append(action);
    }
    function compare(entry) {
      const {key,type} = entry;
      const source = entry.group!=null ? layers.groups.get(entry.group) : layers;
      const records = entry.group!=null ? data[entry.group] : data;
      const row = type === 'removed' ? undefined : records[key];
      const original = type === 'removed' ? entry.value : source.origins ? undefined : source.original(key);
      const heading = element('h3',label(entry.group!=null ? entry.group+'/'+key : key,row ?? original));
      if (type==='override'&&source.moved(key)) heading.append(' · moved from row '+source.rank(source.source(key)));
      heading.prepend(badge(type));
      const columns = element('div',null,'content-compare');
      for (const [title,value] of [['Installed',original],['Current draft',row]]) {
        const panel = element('div');
        const empty = title === 'Current draft' ? 'Hidden locally' :
          layers.origins && type !== 'custom' ? 'See the dedicated studio for the original definition.' : 'Local addition';
        panel.append(element('b',title),element('pre',value === undefined ? empty : JSON.stringify(value,null,2)));
        columns.append(panel);
      }
      content.replaceChildren(heading,columns);
      if (type==='override' && original && row && typeof row==='object' && typeof original==='object' && !Array.isArray(row)) {
        const fields=[...new Set([...Object.keys(original),...Object.keys(row)])].filter(key=>!same(original[key],row[key]));
        if(fields.length){
          const details=element('p','Changed fields · '+fields.slice(0,12).join(', ')+(fields.length>12?' …':''));
          columns.before(details);
        }
      }
      foot.replaceChildren(button('All changes',list));
      if (layers.origins) {
        const url = canOpenStudio && definitionURL(file,row.definitionId);
        if (url) {
          const link = element('a','Open definition ↗');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener';
          foot.append(link);
        }
      } else if (writable && (type === 'removed' || type === 'override')) {
        const restore = button('Restore default', () => {
          if ((type === 'removed'||source.moved(key)) && warning(file) && !global.confirm('Restore this entry?' + warning(file))) return;
          before();
          changed(source.restore(records,entry),entry.group);
          modal.close();
        });
        restore.dataset.restoreEntry = '';
        foot.append(restore);
      }
      if (modal.open) foot.lastElementChild.focus();
    }
    function list() {
      const rows = layers.changes(data);
      content.replaceChildren();
      foot.replaceChildren();
      fileRestore();
      if (!rows.length) {
        const message = layers.imported && layers.array ? 'Imported rows will be matched when published. Use Diff to review this draft.' :
          'No overrides or additions. The file uses installed defaults.';
        content.append(element('p',message));
        return;
      }
      const totals = ['override','custom','removed'].map(type => title(type)+' '+rows.filter(row => row.type===type).length);
      content.append(element('h3',totals.join('  ·  ')));
      const search = element('input');
      search.type = 'search';
      search.placeholder = 'Filter changes by key, name, location or layer…';
      search.setAttribute('aria-label','Filter changes');
      const items = element('div',null,'content-entries');
      const draw = (start=0) => {
        const query = search.value.toLowerCase();
        items.replaceChildren();
        for (let i=start;i<rows.length;i++) {
          const row=rows[i];
          const records=row.group!=null ? data[row.group]:data;
          const text = label(row.group!=null ? row.group+'/'+row.key:row.key,row.type === 'removed' ? row.value : records[row.key]);
          if (query && !(row.type+' '+text).toLowerCase().includes(query)) continue;
          const choice = button(text,()=>compare(row));
          choice.prepend(badge(row.type));
          items.append(choice);
          if (items.childElementCount === 100) {
            if (i+1<rows.length)items.append(button('Next matches →',()=>draw(i+1)));
            break;
          }
        }
        if (!items.childElementCount) items.append(element('p','No more matches.'));
        if(start)items.prepend(button('← First matches',()=>draw()));
        items.scrollTop=0;
      };
      search.oninput = ()=>draw();
      content.append(search,items);
      draw();
      if (modal.open) search.focus();
    }
    if (key == null) list();
    else compare({key, type:layers.status(data,key)});
    modal.showModal();
  }
  function conflict(host, message, reset) {
    host.hidden=!message;
    host.replaceChildren();
    if (!message) return;
    host.append(element('strong','Local changes conflict with the installed version'),
      element('p',message),element('p','Only installed data is shown. Editing is disabled. To keep these changes, fix the local records and reload.'));
    if (reset) {
      const restore=button('Reset this file',reset);
      restore.dataset.resetConflicts='';
      host.append(restore);
    }
  }
  global.ContentLayers = {Layers,review,badge,warning,definitionURL,conflict};
})(window);
