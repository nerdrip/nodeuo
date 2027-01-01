// A single set of destinations for the admin menu, bookmarks and each full-page editor.
(() => {
  const sections = [
    { key: 'studio', path: '/studio', label: 'Catalogues', rank: 3, keywords: 'content studio world rules quests profiles restore defaults' },
    { key: 'itemstudio', path: '/item-studio', label: 'Items', rank: 4, keywords: 'item studio equipment weapons clothing effects' },
    { key: 'npcstudio', path: '/npc-studio', label: 'NPCs & mobs', rank: 4, keywords: 'npc studio mobiles ai monsters creatures loot' },
    { key: 'puzzlestudio', path: '/puzzle-studio', label: 'Puzzles', rank: 4, keywords: 'puzzle studio trails secrets quests clues create world' },
    { key: 'dressingroom', path: '/dressing-room', label: 'Fitting room', rank: 4, keywords: 'wardrobe clothing paperdoll outfits dyes' },
    { key: 'assets', path: '/assets-workbench', label: 'Assets', rank: 3, keywords: 'asset studio art graphics multis buildings boats ships atlas files' },
    { key: 'modelstudio', path: '/model-studio', label: '3D models', rank: 4, keywords: '3d studio model packs bestiary glb' },
  ];
  const shortcuts = [...sections, {
    key: 'animations', path: '/npc-studio?kind=animations', label: 'Mobile animations', rank: 4,
    keywords: 'body sprite frames preview actions motion',
  }];

  function commands(core, rank, skipCurrent) {
    for (const section of shortcuts) {
      if (skipCurrent && section.key === 'studio') continue;
      core.addCommand({
        id: 'content:' + section.key, label: 'Open: ' + section.label,
        keywords: 'content ' + section.key + ' ' + section.keywords,
        visible: () => rank() >= section.rank,
        run: () => { if (rank() >= section.rank) location.assign(section.path); },
      });
    }
  }

  function mount(me) {
    const current = sections.find(entry => entry.path === location.pathname.replace(/\.html$/, ''));
    if (!current || window.top !== window || document.getElementById('content-nav')) return;
    // The specialist routes require an Admin session at the HTTP layer.
    // Catalogues and asset files also allow less privileged readers.
    const rank = current.rank === 4 || me?.scopes?.administer ? 4 : me?.scopes?.edit ? 3 : 1;
    const entries = sections.filter(entry => entry.rank <= rank || entry === current);
    const bar = document.createElement('div');
    bar.id = 'content-nav';
    bar.setAttribute('role', 'navigation');
    bar.setAttribute('aria-label', 'Content');
    const home = document.createElement('a');
    home.href = '/';
    home.textContent = '← Admin';
    const links = document.createElement('div');
    const compact = document.createElement('select');
    compact.setAttribute('aria-label', 'Content section');
    for (const entry of entries) {
      const link = document.createElement('a');
      link.textContent = entry.label;
      link.href = entry.path;
      if (entry === current) {
        link.setAttribute('aria-current', 'page');
        link.onclick = event => event.preventDefault();
      }
      links.append(link);
      const option = document.createElement('option');
      option.value = entry.path;
      option.textContent = entry.label;
      option.defaultSelected = entry === current;
      compact.append(option);
    }
    compact.value = current.path;
    compact.onchange = () => {
      const path = compact.value;
      compact.value = current.path;
      if (path !== current.path) location.assign(path);
    };
    bar.append(home, links, compact);
    document.body.dataset.content = current.key;
    document.body.prepend(bar);
    if (window.AdminCore) commands(window.AdminCore, () => rank, true);
  }
  window.ContentNav = { shortcuts, commands, mount };
  if (sections.some(entry => entry.path === location.pathname && entry.rank === 4)) {
    document.addEventListener('DOMContentLoaded', () => mount(), { once: true });
  }
})();
