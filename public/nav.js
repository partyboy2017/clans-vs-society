(function(){
  const path = window.location.pathname;

  const links = [
    {
      section: 'Realm',
      items: [
        { href: '/dashboard', label: 'Overview', icon: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>' },
        { href: '/training',  label: 'Training',  icon: '<path d="M12 21V9M12 9l-5-5M12 9l5-5M5 16h14" stroke-linecap="round" stroke-linejoin="round"/>' },
        { href: '/skills',    label: 'Skills',    icon: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" stroke-linecap="round"/>' },
        { href: '/raids',     label: 'Raids',     icon: '<path d="M4 12c2-5 6-8 8-8s6 3 8 8c-2 5-6 8-8 8s-6-3-8-8z" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.4"/>' },
        { href: '/monsters',  label: 'Monsters',  icon: '<path d="M12 2c-4 0-7 3-7 7v6a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V9c0-4-3-7-7-7z" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 10v2M15 10v2M9 18l1 2M15 18l-1 2" stroke-linecap="round"/>' },
        { href: '/store',     label: 'General Store', icon: '<path d="M3 9l1.5-5h15L21 9M3 9h18M3 9v11h18V9" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 9c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3M9 20v-5h6v5" stroke-linecap="round" stroke-linejoin="round"/>' },
        { href: '/inventory', label: 'Inventory', icon: '<path d="M3 7l2-4h14l2 4M3 7v12a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V7M3 7h18" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 11a3 3 0 0 0 6 0" stroke-linecap="round"/>' },
        { href: '/wiki', label: 'Wiki', icon: '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5v-17z" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 7h8M8 11h8" stroke-linecap="round"/>' },
      ]
    },
    {
      section: 'Social',
      items: [
        { href: '/house',         label: 'House',         soon: true, disabled: true, icon: '<path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-0.5-8-4-8-9V7z" stroke-linecap="round" stroke-linejoin="round"/>' },
        { href: '/realm-map',     label: 'Realm Map',     icon: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>' },
        { href: '/market',        label: 'Market',        soon: true, disabled: true, icon: '<path d="M3 3h18v13H3z" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 21h8M12 17v4" stroke-linecap="round"/>' },
        { href: '/achievements',  label: 'Achievements',  soon: true, disabled: true, icon: '<path d="M12 2l2 7h7l-5.5 4 2 7L12 16l-5.5 4 2-7L3 9h7z" stroke-linejoin="round"/>' },
      ]
    },
    {
      section: 'Support',
      items: [
        { href: '/feedback', label: 'Feedback', icon: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" stroke-linecap="round" stroke-linejoin="round"/>' },
      ]
    }
  ];

  // Unspent stat points (D-035): a count on the links where they are spent —
  // Overview (stats) and Skills. Set from /api/me, and by pages after a spend
  // through window.cvsSetStatPoints(n).
  const POINTS_LINKS = ['/dashboard', '/skills'];
  function pointsBadge(item, push){
    if(!(item.points > 0) || item.disabled) return '';
    return `<span class="nav-points" title="${item.points} unspent stat point${item.points === 1 ? '' : 's'}" style="font-family:JetBrains Mono,monospace;font-size:0.6rem;color:var(--bg,#111);background:var(--brass,#c9a45c);border-radius:999px;padding:0.05rem 0.45rem;${push ? 'margin-left:auto;' : 'margin-left:0.3rem;'}">${item.points}</span>`;
  }
  let statPoints = 0;
  function setStatPoints(n){
    n = Math.max(0, Math.floor(Number(n) || 0));
    if(n === statPoints) return;
    statPoints = n;
    links.forEach(g => g.items.forEach(item => { if(POINTS_LINKS.includes(item.href)) item.points = n; }));
    buildNav();
    buildMobileNav();
  }
  window.cvsSetStatPoints = setStatPoints;

  function buildNav(){
    const sidebar = document.getElementById('sidebar');
    if(!sidebar) return;

    let html = '';
    links.forEach((group, gi) => {
      if(gi > 0) html += '<div class="nav-divider"></div>';
      html += `<span class="nav-label">${group.section}</span>`;
      group.items.forEach(item => {
        const active = path === item.href ? ' active' : '';
        const badgeText = item.badge || (item.soon ? 'SOON' : '');
        const badge = (badgeText
          ? `<span style="font-family:JetBrains Mono,monospace;font-size:0.55rem;letter-spacing:0.08em;color:var(--rust-bright);margin-left:auto;padding:0.1rem 0.4rem;border:1px solid var(--rust);opacity:0.8;">${badgeText}</span>`
          : '') + pointsBadge(item, !badgeText);

        if(item.disabled){
          html += `
            <span class="nav-item" style="opacity:0.35;cursor:not-allowed;pointer-events:none;">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">${item.icon}</svg>
              ${item.label}
              ${badge}
            </span>`;
        } else {
          html += `
            <a class="nav-item${active}" href="${item.href}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">${item.icon}</svg>
              ${item.label}
              ${badge}
            </a>`;
        }
      });
    });

    sidebar.innerHTML = html;
  }

  function buildMobileNav(){
    const mobileNav = document.getElementById('mobile-nav');
    if(!mobileNav) return;

    // Flatten all items from all groups
    const allItems = links.flatMap(g => g.items);

    const items = allItems.map(item => {
      const active = path === item.href ? ' active' : '';
      const badgeText = item.badge || (item.soon ? 'SOON' : '');
      const soonBadge = badgeText
        ? `<span style="font-family:JetBrains Mono,monospace;font-size:0.44rem;color:var(--rust-bright);display:block;letter-spacing:0.04em;">${badgeText}</span>`
        : '';
      const mobilePoints = item.points > 0 && !item.disabled
        ? `<span class="nav-points" title="${item.points} unspent stat point${item.points === 1 ? '' : 's'}" style="font-family:JetBrains Mono,monospace;font-size:0.5rem;color:var(--bg,#111);background:var(--brass,#c9a45c);border-radius:999px;padding:0 0.3rem;display:inline-block;">${item.points}</span>`
        : '';

      if(item.disabled){
        return `
          <span class="mn-item" style="opacity:0.32;cursor:not-allowed;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">${item.icon}</svg>
            ${item.label}
            ${soonBadge}
          </span>`;
      }
      return `
        <a class="mn-item${active}" href="${item.href}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">${item.icon}</svg>
          ${item.label}
          ${mobilePoints}
        </a>`;
    }).join('');

    mobileNav.innerHTML = `<div class="mobile-nav-inner">${items}</div>`;
  }

  // ── Announcements banner + admin link ──
  function esc(s){
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function dismissed(){
    try { return JSON.parse(sessionStorage.getItem('cvs-dismissed-ann') || '[]'); } catch(e){ return []; }
  }

  function showAnnouncements(list){
    const hidden = dismissed();
    const visible = list.filter(a => !hidden.includes(a.id));
    if(!visible.length) return;
    const main = document.querySelector('.main');
    if(!main) return;
    const wrap = document.createElement('div');
    wrap.className = 'announce-wrap';
    wrap.innerHTML = visible.map(a => `
      <div class="announce" data-id="${a.id}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" stroke-linejoin="round"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" stroke-linecap="round"/></svg>
        <span class="announce-text">${esc(a.message)}</span>
        <button class="announce-close" aria-label="Dismiss">&times;</button>
      </div>`).join('');
    wrap.addEventListener('click', e => {
      const btn = e.target.closest('.announce-close');
      if(!btn) return;
      const box = btn.closest('.announce');
      const ids = dismissed();
      ids.push(Number(box.dataset.id));
      try { sessionStorage.setItem('cvs-dismissed-ann', JSON.stringify(ids)); } catch(err){}
      box.remove();
    });
    main.prepend(wrap);
  }

  function addAdminLink(){
    links.push({
      section: 'Keepers',
      items: [
        { href: '/admin', label: 'Admin', icon: '<path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/>' },
      ]
    });
    buildNav();
    buildMobileNav();
  }

  function loadNavInfo(){
    fetch('/api/announcements', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(info => {
        if(!info) return;
        if(info.isAdmin) addAdminLink();
        if(Array.isArray(info.announcements)) showAnnouncements(info.announcements);
      })
      .catch(() => {});
  }

  // In a remote city, Aurelia's pages are closed (the server sends you back to
  // the city). Grey them out with an AURELIA badge and put the city at the top.
  const AURELIA_ONLY = ['/dashboard', '/training', '/raids', '/monsters', '/store', '/house', '/market', '/achievements'];
  const CITY_ICON = '<path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6" stroke-linecap="round" stroke-linejoin="round"/>';
  function applyLocation(loc){
    if (!loc || !loc.cityId) return;
    links.forEach(g => g.items.forEach(item => {
      if (AURELIA_ONLY.includes(item.href) && !item.disabled) { item.disabled = true; item.badge = 'AURELIA'; }
    }));
    const href = `/city/${encodeURIComponent(loc.cityId)}`;
    links[0].items.unshift({ href, label: esc(loc.name || loc.cityId), icon: CITY_ICON });
    buildNav();
    buildMobileNav();
  }

  function loadLocation(){
    fetch('/api/me', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(me => {
        if (!me) return;
        applyLocation(me.location);
        if (me.stats) setStatPoints(me.stats.statPoints);
      })
      .catch(() => {});
  }

  function init(){
    buildNav();
    buildMobileNav();
    loadNavInfo();
    loadLocation();
  }

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
