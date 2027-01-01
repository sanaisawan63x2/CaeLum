(() => {
  "use strict";

  const records = window.CaeLumRecords;
  const CONFIG = {
    owner: "sanaisawan63x2",
    repo: "CaeLum",
    branch: "main",
    dataPath: "data/world.json",
    rawDataUrl: "data/world.json"
  };

  let db = { schemaVersion:4, version:1, project:{}, novel:{chapters:[]}, sections:[], entries:[] };
  let authorMode = false;
  let adminToken = sessionStorage.getItem("caelum_admin_token") || "";
  let remoteSha = "";
  let editingEntryId = null;
  let editingSectionId = null;
  let editingChapterId = null;
  let searchQuery = "";
  let searchScope = "all";
  const openRootGroups = new Set();
  const closedRootGroups = new Set();
  let readingScrollHandler = null;
  let glossaryPopover = null;
  let currentEntryTab = "basic";
  let expandedNav = new Set();
  let routeHistory = [];
  try {
    routeHistory = JSON.parse(sessionStorage.getItem("caelum_route_history") || "[]");
    if (!Array.isArray(routeHistory)) routeHistory = [];
  } catch {
    routeHistory = [];
  }

  try {
    expandedNav = new Set(JSON.parse(localStorage.getItem("caelum_wiki_nav_open_v2") || "[]"));
  } catch {
    expandedNav = new Set();
  }

  const SIDEBAR_MIN = 260;
  const SIDEBAR_MAX = 560;
  const SIDEBAR_DEFAULT = 280;
  let sidebarWidth = Number(localStorage.getItem("caelum_sidebar_width") || SIDEBAR_DEFAULT);

  function clampSidebarWidth(value) {
    return Math.max(SIDEBAR_MIN,Math.min(SIDEBAR_MAX,Number(value)||SIDEBAR_DEFAULT));
  }

  function applySidebarWidth(value,persist=true) {
    sidebarWidth = clampSidebarWidth(value);
    document.documentElement.style.setProperty("--sidebar",sidebarWidth + "px");
    if (persist) localStorage.setItem("caelum_sidebar_width",String(sidebarWidth));
  }

  applySidebarWidth(sidebarWidth,false);

  const $ = id => document.getElementById(id);
  const content = $("content");
  const categoryNav = $("categoryNav");
  const searchInput = $("searchInput");
  const sidebarSearch = $("sidebarSearch");
  const adminModal = $("adminModal");
  const editorModal = $("editorModal");
  const sectionModal = $("sectionModal");

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"
    })[ch]);
  }

  function uid(prefix) {
    return prefix + "-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
  }

  function normalizeDb(value) {
    const safe = value && typeof value === "object" ? value : {};
    safe.project = safe.project || {};
    safe.project.assets = safe.project.assets || {};
    safe.novel = safe.novel && typeof safe.novel === "object" ? safe.novel : {};
    safe.novel.chapters = Array.isArray(safe.novel.chapters) ? safe.novel.chapters : [];
    safe.sections = Array.isArray(safe.sections) ? safe.sections : [];
    safe.entries = Array.isArray(safe.entries) ? safe.entries : [];
    safe.monsterProfiles = safe.monsterProfiles && typeof safe.monsterProfiles === "object" && !Array.isArray(safe.monsterProfiles) ? safe.monsterProfiles : {};
    safe.schemaVersion = safe.schemaVersion || 4;
    safe.version = Number(safe.version || 1);
    return safe;
  }

  function sectionById(id) { return db.sections.find(x => x.id === id) || null; }
  function entryById(id) { return db.entries.find(x => x.id === id) || null; }
  function chapterById(id) { return (db.novel.chapters || []).find(x => x.id === id) || null; }
  function isVisible(item) { if(!item)return false; if(authorMode)return true; if(item.visibility==="author-only")return false; const parent=item.sectionId||item.parentId; return !parent||ancestorChain(parent).every(s=>s.visibility!=="author-only"); }
  function visibleSections() { return db.sections.filter(isVisible); }
  function visibleEntries() { return db.entries.filter(isVisible); }
  function visibleChapters() {
    return (db.novel.chapters || [])
      .filter(ch => authorMode || (ch.visibility !== "author-only" && ch.status === "published"))
      .sort((a,b) => (Number(a.number)||0) - (Number(b.number)||0));
  }

  function childrenOf(parentId) {
    const parent = parentId || null;
    return visibleSections()
      .filter(s => {
        const primary = (s.parentId || null) === parent;
        if (parent === null) return primary;
        const secondary = Array.isArray(s.secondaryParentIds) && s.secondaryParentIds.includes(parent);
        return primary || secondary;
      })
      .sort((a,b) => (Number(a.sort)||0) - (Number(b.sort)||0) || String(a.name).localeCompare(String(b.name),"th"));
  }

  function rootOf(sectionId) {
    let current = sectionById(sectionId);
    const seen = new Set();
    while (current && current.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      current = sectionById(current.parentId);
    }
    return current;
  }

  function descendantSectionIds(sectionId) {
    const ids = new Set([sectionId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const s of visibleSections()) {
        if ((s.parentId && ids.has(s.parentId) || (s.secondaryParentIds||[]).some(p=>ids.has(p))) && !ids.has(s.id)) {
          ids.add(s.id);
          changed = true;
        }
      }
    }
    return ids;
  }

  function entriesIn(sectionId, deep) {
    const ids = deep ? descendantSectionIds(sectionId) : new Set([sectionId]);
    return visibleEntries().filter(e => ids.has(e.sectionId));
  }

  function countUnder(sectionId) { return entriesIn(sectionId,true).length; }

  function ancestorChain(sectionId) {
    const chain = [];
    let current = sectionById(sectionId);
    const seen = new Set();
    while (current && !seen.has(current.id)) {
      chain.unshift(current);
      seen.add(current.id);
      current = current.parentId ? sectionById(current.parentId) : null;
    }
    return chain;
  }

  function assetFor(sectionOrKey) {
    let key = "";
    if (typeof sectionOrKey === "string") {
      const section = sectionById(sectionOrKey);
      key = section ? section.imageKey : sectionOrKey;
    } else if (sectionOrKey) key = sectionOrKey.imageKey;
    return db.project.assets[key] || db.project.assets.bangkokNight || {};
  }

  function styleBg(url) {
    return url ? "background-image:url('" + String(url).replace(/'/g,"%27") + "')" : "";
  }

  function toast(message,type) {
    const node = document.createElement("div");
    node.className = "toast " + (type || "");
    node.textContent = message;
    $("toastStack").appendChild(node);
    setTimeout(() => node.remove(),3600);
  }

  function setBusy(button,busy,label) {
    if (!button) return;
    if (busy) {
      button.dataset.oldLabel = button.textContent;
      button.textContent = label || "กำลังทำงาน…";
      button.disabled = true;
    } else {
      button.textContent = button.dataset.oldLabel || button.textContent;
      button.disabled = false;
    }
  }

  function updateVersion() {
    $("versionLabel").textContent = "ข้อมูลเวอร์ชัน " + (db.version || 1);
  }

  function updateTopbar(label) {
    $("topbarContext").textContent = label || "หน้าหลัก";
  }

  function safeDecode(s){try{return decodeURIComponent(s)}catch{return s}}
  function route() {
    const raw = location.hash.replace(/^#/,"");
    if (!raw || raw === "home") return {type:"home"};
    if (raw === "novel") return {type:"novel"};
    if (raw === "all") return {type:"all"};
    if (raw === "design") return {type:"design"};
    if (raw === "sources") return {type:"sources"};
    if (raw === "database" || raw === "database/monsters") return {type:"database",id:"monsters"};
    if (raw === "database/spells") return {type:"database",id:"spells"};
    if (raw.startsWith("spell/")) return {type:"spell",id:safeDecode(raw.slice(6))};
    if (raw.startsWith("monster/")) return {type:"monster",id: safeDecode(raw.slice(8))};
    if (raw.startsWith("search/")) return {type:"search",id:safeDecode(raw.slice(7))};
    const parts = raw.split("/");
    const type = parts.shift();
    const id = safeDecode(parts.join("/"));
    if (type === "chapter" && chapterById(id)) return {type:type,id:id};
    if (type === "section" && sectionById(id)) return {type:type,id:id};
    if (type === "entry" && entryById(id)) return {type:type,id:id};
    return {type:"home"};
  }

  function saveRouteHistory() {
    sessionStorage.setItem("caelum_route_history",JSON.stringify(routeHistory.slice(-40)));
  }

  function navigate(type,id,options={}) {
    closeGlossaryPopover();
    if (readingScrollHandler) {
      window.removeEventListener("scroll",readingScrollHandler);
      readingScrollHandler = null;
    }
    let next = "#home";
    if (type === "novel") next = "#novel";
    else if (type === "all") next = "#all";
    else if (type === "design") next = "#design";
    else if (type === "sources") next = "#sources";
    else if (id) next = "#" + type + "/" + encodeURIComponent(id);

    if (searchQuery) { searchQuery=""; syncSearchInputs(""); }
    const current = location.hash || "#home";
    if (!options.skipHistory && current !== next) {
      routeHistory.push(current);
      saveRouteHistory();
    }

    if (location.hash === next) renderAll();
    else location.hash = next;
    document.body.classList.remove("nav-open");

  }

  function goBack(fallbackType="all",fallbackId=null) {
    while (routeHistory.length) {
      const previous = routeHistory.pop();
      saveRouteHistory();
      if (previous && previous !== (location.hash || "#home")) {
        closeGlossaryPopover();
        location.hash = previous;
        document.body.classList.remove("nav-open");
    
        return;
      }
    }
    navigate(fallbackType,fallbackId,{skipHistory:true});
  }

  function pageBackHtml(fallbackType="all",fallbackId=null) {
    return '<button class="page-back" data-page-back type="button" data-fallback-type="' + esc(fallbackType) + '"' +
      (fallbackId ? ' data-fallback-id="' + esc(fallbackId) + '"' : '') +
      '><span aria-hidden="true">←</span><span>ย้อนกลับ</span></button>';
  }

  function bindPageBack() {
    content.querySelectorAll("[data-page-back]").forEach(btn => btn.addEventListener("click",() => {
      goBack(btn.dataset.fallbackType || "all",btn.dataset.fallbackId || null);
    }));
  }

  function clearExpandedSubtree(sectionId) {
    descendantSectionIds(sectionId).forEach(id => expandedNav.delete(id));
  }

  function openNavPath(sectionId) {
    const chain = ancestorChain(sectionId);
    chain.slice(0,-1).forEach(section => expandedNav.add(section.id));
  }

  const ROOT_GROUPS = [
    {id:"core",label:"โลกและระบบ",description:"กฎพื้นฐาน ประวัติศาสตร์ และคำสำคัญ"},
    {id:"institutions",label:"สถาบันและผู้คน",description:"องค์กร มหาวิทยาลัย และตัวละคร"},
    {id:"lived",label:"สังคมและชีวิต",description:"สถานที่ กฎหมาย เศรษฐกิจ การเมือง และเทคโนโลยี"},
    {id:"danger",label:"ภัยและเนื้อเรื่อง",description:"มอนสเตอร์ เหตุการณ์ และปมที่เปิดเผยแล้ว"},
    {id:"dev",label:"ระบบเกมสำหรับ Developer",description:"ข้อกำหนด Gameplay, Logic, State และขอบเขตการพัฒนาระบบเกม"},
    {id:"other",label:"หัวข้ออื่น",description:"ข้อมูลที่ยังไม่เข้ากลุ่มหลัก"}
  ];

  function groupedRootSections() {
    const roots = childrenOf(null);
    return ROOT_GROUPS.map(group => ({
      ...group,
      sections: roots.filter(section => (ROOT_GROUPS.some(g=>g.id===section.group)?section.group:"other") === group.id)
    })).filter(group => group.sections.length);
  }

  const DESIGN_GROUPS = [
    {label:"ภาพรวมและการเริ่มเกม",ids:["direction","presets","opening","calendar","daily"]},
    {label:"การเรียนและความสามารถ",ids:["learning","exams","progression","resources","signature"]},
    {label:"เมือง การต่อสู้ และเศรษฐกิจ",ids:["city","night","encounters","economy"]},
    {label:"NPC ความสัมพันธ์ และภารกิจ",ids:["npc","relationships","quests"]},
    {label:"Co-op และการบันทึก",ids:["coop","sync","save"]},
    {label:"เนื้อเรื่องและขอบเขตงาน",ids:["narrative","world-events","finale","scope"]}
  ];
  function sectionWorkspace(sectionId) {
    const root=rootOf(sectionId);
    return root && root.group==="dev" ? "design" : "all";
  }
  function currentWorkspace() {
    const r=route();
    if (r.type==="design") return "design";
    if (r.type==="section") return sectionWorkspace(r.id);
    if (r.type==="entry") return sectionWorkspace((entryById(r.id)||{}).sectionId);
    return "all";
  }
  function designGroups() {
    const kids=childrenOf("dev-game");
    const groups=DESIGN_GROUPS.map(g=>({label:g.label,sections:g.ids.map(id=>kids.find(s=>s.id==="dev-game-"+id)).filter(Boolean)})).filter(g=>g.sections.length);
    const used=new Set(groups.flatMap(g=>g.sections.map(s=>s.id)));
    const other=kids.filter(s=>!used.has(s.id));
    if(other.length) groups.push({label:"ระบบเพิ่มเติม",sections:other});
    return groups;
  }
  function workspaceSwitchHtml(workspace) {
    return '<div class="workspace-switch" aria-label="เลือกคลังข้อมูล"><button data-nav-go="all" type="button" class="'+(workspace==="all"?"is-active":"")+'" '+(workspace==="all"?'aria-current="page"':'')+'>World Bible<small>โลกและเซตติ้ง</small></button><button data-nav-go="design" type="button" class="'+(workspace==="design"?"is-active":"")+'" '+(workspace==="design"?'aria-current="page"':'')+'>Game Design<small>ระบบเกม</small></button></div>';
  }
  function navSimple(type,icon,label,active) {
    return '<div class="nav-node-row"><button class="nav-toggle placeholder" tabindex="-1">+</button>' +
      '<button class="nav-btn' + (active ? ' active' : '') + '" data-nav-go="' + esc(type) + '">' +
      '<span class="nav-icon">' + esc(icon) + '</span><span class="nav-label">' + esc(label) + '</span></button></div>';
  }

  function navSectionNode(section,activeSection,depth) {
    const kids = childrenOf(section.id);
    const active = activeSection === section.id;
    const activeChain = activeSection ? ancestorChain(activeSection).map(s => s.id) : [];
    const inPath = !active && activeChain.includes(section.id);
    const open = expandedNav.has(section.id);
    let html = '<div class="nav-node"><div class="nav-node-row">';
    if (kids.length) html += '<button class="nav-toggle' + (open ? ' open' : '') + '" data-nav-toggle="' + esc(section.id) + '" type="button" aria-label="' + (open ? 'ยุบหมวด' : 'ขยายหมวด') + '">' + (open ? '⌄' : '›') + '</button>';
    else html += '<button class="nav-toggle placeholder" tabindex="-1">›</button>';
    html += '<button class="nav-btn nav-indent-' + Math.min(depth,3) + (active ? ' active' : '') + (inPath ? ' in-path' : '') + '" data-section-go="' + esc(section.id) + '">' +
      '<span class="nav-icon">' + esc(section.icon || "·") + '</span><span class="nav-label">' + esc(section.readerLabel || section.name) + '</span><span class="nav-count" title="' + (kids.length ? esc(kids.length + " หมวดย่อย") : esc(countUnder(section.id) + " รายการ")) + '">' + (kids.length ? esc(kids.length + " หมวด") : countUnder(section.id)) + '</span></button></div>';
    if (kids.length && open) html += '<div class="nav-children">' + kids.map(k => navSectionNode(k,activeSection,depth+1)).join("") + '</div>';
    html += '</div>';
    return html;
  }

  function renderNav() {
    const r = route();
    const activeSection = r.type === "section" ? r.id : r.type === "entry" ? (entryById(r.id) || {}).sectionId : null;
    if (activeSection) openNavPath(activeSection);
    localStorage.setItem("caelum_wiki_nav_open_v2",JSON.stringify(Array.from(expandedNav)));

    let html = '<div class="nav-tree">';
    html += navSimple("home","⌂","หน้าหลัก",r.type === "home");
    if (visibleChapters().length || authorMode) html += navSimple("novel","◫","นิยาย",r.type === "novel" || r.type === "chapter");

    if (r.type === "novel" || r.type === "chapter") {
      const chapters = visibleChapters();
      let navChapters = chapters.slice(0,5);
      if (r.type === "chapter") {
        const currentIndex = chapters.findIndex(ch => ch.id === r.id);
        if (currentIndex >= 0) {
          const start = Math.max(0,Math.min(currentIndex-2,Math.max(0,chapters.length-5)));
          navChapters = chapters.slice(start,start+5);
        }
      }
      const chapterRows = navChapters.map(ch =>
        '<button class="nav-chapter-link' + (r.type === "chapter" && r.id === ch.id ? ' active' : '') + '" data-chapter-go="' + esc(ch.id) + '">' +
        '<span>ตอน ' + esc(ch.number) + '</span><b>' + esc(ch.title) + '</b></button>'
      ).join("");
      if (chapterRows) html += '<div class="nav-novel-chapters">' + chapterRows +
        (chapters.length > navChapters.length ? '<button class="nav-chapter-more" data-nav-go="novel" type="button">ดูสารบัญทั้งหมด · ' + chapters.length + ' ตอน</button>' : '') +
        '</div>';
    }

    html += navSimple("all","▤","สารบัญทั้งหมด",r.type==="all");
    html += '<div class="wiki-nav-heading">คลังข้อมูลเกม</div>';
    html += '<a class="wiki-nav-direct'+((r.type==="monster"||(r.type==="database"&&r.id==="monsters"))?' active':'')+'" href="#database/monsters">มอนสเตอร์ <small>Monster Archive</small></a>';
    html += '<a class="wiki-nav-direct'+((r.type==="spell"||(r.type==="database"&&r.id==="spells"))?' active':'')+'" href="#database/spells">เวทมนตร์ <small>Spell Archive</small></a>';
    groupedRootSections().forEach(group=>{
      const activeRoot=activeSection&&rootOf(activeSection);
      const open=openRootGroups.has(group.id)||(!closedRootGroups.has(group.id)&&(!activeRoot||group.sections.some(s=>s.id===activeRoot.id)||group.id==="core"));
      html += '<button class="nav-group-toggle" data-group-toggle="'+esc(group.id)+'" type="button" aria-expanded="'+!!open+'"><span>'+esc(group.id==="dev"?"ระบบเกมและการพัฒนา":group.label)+'</span><span>'+(open?"−":"+")+'</span></button>';
      if(open) group.sections.forEach(root=>{html+=navSectionNode(root,activeSection,0);});
    });
    html += '</div>';
    categoryNav.innerHTML = html;

    categoryNav.querySelectorAll("[data-nav-go]").forEach(btn => btn.addEventListener("click",() => navigate(btn.dataset.navGo)));
    categoryNav.querySelectorAll("[data-entry-go]").forEach(btn=>btn.addEventListener("click",()=>navigate("entry",btn.dataset.entryGo)));
    categoryNav.querySelectorAll("[data-group-toggle]").forEach(btn=>btn.addEventListener("click",()=>{const key=btn.dataset.groupToggle;if(btn.getAttribute("aria-expanded")==="true"){openRootGroups.delete(key);closedRootGroups.add(key);}else{closedRootGroups.delete(key);openRootGroups.add(key);}renderNav();}));
    categoryNav.querySelectorAll("[data-chapter-go]").forEach(btn => btn.addEventListener("click",() => navigate("chapter",btn.dataset.chapterGo)));
    categoryNav.querySelectorAll("[data-section-go]").forEach(btn => btn.addEventListener("click",() => {
      const id = btn.dataset.sectionGo;
      if (childrenOf(id).length) expandedNav.add(id);
      ancestorChain(id).slice(0,-1).forEach(section => expandedNav.add(section.id));
      localStorage.setItem("caelum_wiki_nav_open_v2",JSON.stringify(Array.from(expandedNav)));
      navigate("section",id);
    }));
    categoryNav.querySelectorAll("[data-nav-toggle]").forEach(btn => btn.addEventListener("click",e => {
      e.stopPropagation();
      const id = btn.dataset.navToggle;
      const target = sectionById(id);
      if (!target) return;
      if (expandedNav.has(id)) {
        clearExpandedSubtree(id);
      } else {
        ancestorChain(id).slice(0,-1).forEach(section => expandedNav.add(section.id));
        expandedNav.add(id);
      }
      localStorage.setItem("caelum_wiki_nav_open_v2",JSON.stringify(Array.from(expandedNav)));
      renderNav();
    }));
  }

  function authorStripHtml(sectionId) {
    if (!authorMode) return "";
    return '<div class="author-strip"><div class="author-strip-copy"><strong>Author Mode</strong><span>แก้ไขได้เฉพาะบัญชีเจ้าของ CaeLum และบันทึกลง GitHub โดยตรง</span></div>' +
      '<div class="author-tools"><button class="button secondary" data-author-action="chapter" type="button">+ ตอนนิยาย</button>' +
      '<button class="button secondary" data-author-action="section" data-section="' + esc(sectionId || "") + '" type="button">+ หมวด</button>' +
      '<button class="button primary" data-author-action="entry" data-section="' + esc(sectionId || "") + '" type="button">+ ข้อมูล</button>' +
      '<button class="button ghost" data-author-action="export" type="button">Export JSON</button><button class="button ghost" data-author-action="logout" type="button">ออกจากโหมด</button></div></div>';
  }

  function bindAuthorStrip() {
    content.querySelectorAll("[data-author-action]").forEach(btn => btn.addEventListener("click",() => {
      const action = btn.dataset.authorAction;
      if (action === "chapter") openChapterEditor(null);
      if (action === "section") openSectionEditor(null,btn.dataset.section || null);
      if (action === "entry") openEntryEditor(null,btn.dataset.section || null);
      if (action === "export") exportBackup();
      if (action === "logout") logoutAuthor();
    }));
  }

  function novelHomeSpotlightHtml() {
    const chapters = visibleChapters();
    if (!chapters.length) return "";
    const lastId = localStorage.getItem("caelum_last_chapter");
    const last = chapters.find(ch => ch.id === lastId) || chapters[0];
    const p = readProgressMap()[last.id] || 0;
    const buttonLabel = p > .05 && p < .96 ? "อ่านต่อ " + Math.round(p*100) + "%" : "เริ่มอ่านนิยาย";
    return '<section class="novel-spotlight"><div class="novel-spotlight-copy"><span class="novel-label">นิยาย CaeLum</span><h2>' + esc(db.novel.title || "CaeLum") + '</h2>' +
      '<p>' + esc(db.novel.description || "") + '</p><div class="novel-spotlight-actions"><button class="button novel-primary" data-home-chapter="' + esc(last.id) + '" type="button">' + esc(buttonLabel) + '</button>' +
      '<button class="button novel-secondary" data-home-novel type="button">ดูสารบัญนิยาย</button></div></div>' +
      '<div class="novel-spotlight-meta"><span>ตอนที่เปิดอ่าน</span><strong>' + chapters.length + '</strong><small>ตอนล่าสุด · ' + esc(chapters[chapters.length-1].title) + '</small></div></section>';
  }

  function bindHomeNovelSpotlight() {
    const a = content.querySelector("[data-home-chapter]");
    const b = content.querySelector("[data-home-novel]");
    if (a) a.addEventListener("click",() => navigate("chapter",a.dataset.homeChapter));
    if (b) b.addEventListener("click",() => navigate("novel"));
  }

  function sectionCardHtml(section) {
    const asset = assetFor(section);
    const kids = childrenOf(section.id);
    const childPreview = kids.length
      ? '<div class="topic-card-children">' + kids.slice(0,5).map(k => '<button data-section-jump="' + esc(k.id) + '" type="button">' + esc(k.readerLabel || k.name) + '</button>').join("") +
        (kids.length > 5 ? '<span>+' + (kids.length-5) + '</span>' : '') + '</div>'
      : "";
    return '<article class="topic-card' + (kids.length ? ' has-children' : '') + '" data-section-card="' + esc(section.id) + '"><div class="topic-card-image" style="' + styleBg(asset.url) + '"></div><div class="topic-card-copy"><span>' + esc(section.icon || "·") + '</span><h3>' + esc(section.readerLabel || section.name) + '</h3><p>' + esc(section.description || "") + '</p>' + childPreview + '<small>' + countUnder(section.id) + ' รายการ' + (kids.length ? ' · ' + kids.length + ' หมวดย่อย' : '') + '</small></div></article>';
  }

  function bindSectionCards() {
    content.querySelectorAll("[data-section-card]").forEach(card => card.addEventListener("click",() => navigate("section",card.dataset.sectionCard)));
    content.querySelectorAll("[data-section-jump]").forEach(btn => btn.addEventListener("click",event => {
      event.stopPropagation();
      navigate("section",btn.dataset.sectionJump);
    }));
  }

  function subsectionChoiceHtml(section,index) {
    const count=entriesIn(section.id,false).length;
    const number=String(index+1).padStart(2,"0");
    return '<button class="section-choice" data-section-jump="' + esc(section.id) + '" type="button">' +
      '<span class="section-choice-no">' + number + '</span>' +
      '<span class="section-choice-copy"><strong>' + esc(section.readerLabel || section.name) + '</strong><span>' + esc(section.description || "") + '</span></span>' +
      '<span class="section-choice-meta">' + count + ' เรื่อง</span>' +
      '<span class="section-choice-arrow" aria-hidden="true">→</span>' +
    '</button>';
  }

  function formatCharacterAge(value) {
    const v=String(value||"").trim();
    if(!v) return "";
    return /^\d+(?:\s*[–-]\s*\d+)?$/.test(v) ? v + " ปี" : v;
  }

  function characterDisplayName(entry) {
    const c=(entry&&entry.character)||{};
    return String(c.thaiName||entry.title||"").trim();
  }

  function characterEnglishName(entry) {
    const c=(entry&&entry.character)||{};
    return c.thaiName && entry.title && c.thaiName!==entry.title ? entry.title : "";
  }

  function characterQuickMeta(entry) {
    if(!isCharacterSection(entry.sectionId)) return "";
    const c=entry.character||{};
    const items=[c.gender,formatCharacterAge(c.age),c.origin,c.affiliation].filter(Boolean);
    if(!items.length) return "";
    return '<div class="entry-character-meta">' + items.map(x=>'<span>' + esc(x) + '</span>').join("") + '</div>';
  }

  function entryCardHtml(entry) {
    const character=isCharacterSection(entry.sectionId);
    const displayName=character?characterDisplayName(entry):entry.title;
    const englishName=character?characterEnglishName(entry):"";
    return '<article class="entry-card' + (character?' character-entry-card':'') + '" data-entry-card="' + esc(entry.id) + '"><div><span class="entry-section">' + esc((sectionById(entry.sectionId) || {}).readerLabel || (sectionById(entry.sectionId) || {}).name || "CaeLum") + '</span><h3>' + esc(displayName) + '</h3>' + (englishName?'<span class="character-card-english-name">'+esc(englishName)+'</span>':'') + characterQuickMeta(entry) + '<p>' + esc(entry.summary || "") + '</p></div><span class="entry-arrow">→</span></article>';
  }

  function archiveChoiceHtml(section) {
    return '<button class="archive-choice" data-section-jump="'+esc(section.id)+'" type="button"><span class="archive-choice-icon">'+esc(section.icon||"·")+'</span><span class="archive-choice-text"><strong>'+esc(section.readerLabel||section.name)+'</strong><small>'+countUnder(section.id)+' เรื่อง</small></span><span aria-hidden="true">→</span></button>';
  }
  function archiveStartHtml() {
    const world=visibleEntries().filter(e=>sectionWorkspace(e.sectionId)==="all").length;
    const game=visibleEntries().filter(e=>sectionWorkspace(e.sectionId)==="design").length;
    return '<section class="archive-start-grid"><button class="archive-start" data-workspace-go="all" type="button"><span class="archive-start-kicker">01 · WORLD BIBLE</span><strong>คลังโลกและเซตติ้ง</strong><p>มหาวิทยาลัย เวทมนตร์ เมือง สังคม ประวัติศาสตร์ และกฎของโลก</p><small>'+world+' บทความ · เปิดสารบัญ →</small></button><button class="archive-start" data-workspace-go="design" type="button"><span class="archive-start-kicker">02 · GAME DESIGN</span><strong>ระบบเกมและการพัฒนา</strong><p>Gameplay Loop, การเรียน, Co-op, ระบบต่อสู้ และ Narrative Design</p><small>'+game+' บทความ · เปิดสารบัญ →</small></button></section>';
  }
  function bindWorkspaceLinks() {
    content.querySelectorAll("[data-workspace-go]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.workspaceGo)));
  }
  function wikiGroupHtml(group) {
    return '<section class="wiki-group"><h2>'+esc(group.id==="dev"?"ระบบเกมและการพัฒนา":group.label)+'</h2><div class="wiki-group-items">'+group.sections.map(s=>'<a href="#section/'+esc(encodeURIComponent(s.id))+'" class="wiki-topic"><span><strong>'+esc(s.readerLabel||s.name)+'</strong><small>'+countUnder(s.id)+' บทความ</small></span><span aria-hidden="true">›</span></a>').join("")+'</div></section>';
  }
  function wikiIndexHtml() {
    return '<div class="wiki-groups">'+groupedRootSections().map(wikiGroupHtml).join("")+'</div>';
  }
  function renderHome() {
    content.innerHTML='<header class="wiki-home-intro"><div><p class="wiki-overline">CaeLum Wiki</p><h1>สำรวจโลก CaeLum</h1><p>'+esc(db.project.readerIntro||"")+'</p><form id="homeSearchForm" class="wiki-home-search"><input id="homeSearch" type="search" aria-label="ค้นหาข้อมูล" placeholder="ค้นหาเวทมนตร์ สถานที่ ระบบเกม หรือชื่อมอนสเตอร์"><button type="submit">ค้นหา</button></form></div></header>'+
      authorStripHtml()+novelHomeSpotlightHtml()+
      '<section class="wiki-feature"><h2>เริ่มต้นสำรวจ</h2><div class="wiki-quick-grid">'+[
      ["section/overview","โลกของ CaeLum","ประวัติศาสตร์และกฎของโลก"],
      ["section/caelum","มหาวิทยาลัย","สถานที่ การเรียน และชีวิตนักศึกษา"],
      ["section/magic","เวทมนตร์","หลักการและศาสตร์เวท"],
      ["database/monsters","คลังมอนสเตอร์","รายชื่อและข้อมูลจากฐานข้อมูลเกม"],
      ["database/spells","คลังเวทมนตร์","คุณสมบัติเวทและวิธีปลดล็อก"],
      ["design","คู่มือระบบเกม","การเล่น การต่อสู้ และ Co-op"],
      ["sources","แหล่งข้อมูล","ข้อมูลต้นฉบับและลิงก์อ้างอิง"]
    ].map(([path,title,desc])=>'<a class="wiki-quick" href="#'+path+'"><strong>'+title+'</strong><small>'+desc+'</small><span aria-hidden="true">→</span></a>').join("")+'</div></section><h2 class="wiki-section-title">สารบัญทั้งหมด</h2>'+wikiIndexHtml();
    $("homeSearchForm").addEventListener("submit",e=>{e.preventDefault();const val=$("homeSearch").value.trim();if(val)navigate("search",val);});
    bindAuthorStrip();bindHomeNovelSpotlight();updateTopbar("หน้าหลัก");
  }

  function readProgressMap() {
    try {
      const obj = JSON.parse(localStorage.getItem("caelum_chapter_progress") || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }

  function writeChapterProgress(id,ratio) {
    const map = readProgressMap();
    map[id] = Math.max(0,Math.min(1,Number(ratio)||0));
    localStorage.setItem("caelum_chapter_progress",JSON.stringify(map));
    localStorage.setItem("caelum_last_chapter",id);
  }

  function getReadingPrefs() {
    try {
      const x = JSON.parse(localStorage.getItem("caelum_reading_prefs") || "{}");
      return {
        size:Math.max(16,Math.min(25,Number(x.size)||19)),
        line:[1.72,1.86,2].includes(Number(x.line)) ? Number(x.line) : 1.86,
        theme:["paper","sepia","night"].includes(x.theme) ? x.theme : "paper",
        width:x.width === "wide" ? "wide" : "normal"
      };
    } catch {
      return {size:19,line:1.86,theme:"paper",width:"normal"};
    }
  }

  function setReadingPrefs(p) {
    localStorage.setItem("caelum_reading_prefs",JSON.stringify(p));
    const reader = content.querySelector(".novel-reader");
    if (!reader) return;
    reader.style.setProperty("--novel-font-size",p.size + "px");
    reader.style.setProperty("--novel-line-height",p.line);
    reader.dataset.theme = p.theme;
    reader.classList.toggle("novel-wide",p.width === "wide");
    const t = reader.querySelector("[data-reader-theme]");
    if (t) t.textContent = p.theme === "paper" ? "กระดาษ" : p.theme === "sepia" ? "ซีเปีย" : "กลางคืน";
    const w = reader.querySelector("[data-reader-width]");
    if (w) w.textContent = p.width === "wide" ? "แคบ" : "กว้าง";
  }

  function estimateReadMinutes(body) {
    return Math.max(1,Math.ceil(String(body || "").replace(/\s+/g,"").length/650));
  }

  function glossaryEntries() {
    return visibleEntries().filter(e => e.sectionId === "glossary");
  }

  function glossaryLinkedNovelText(raw,used) {
    const source = String(raw || "");
    const lower = source.toLocaleLowerCase("en");
    const candidates = [];
    glossaryEntries().forEach(entry => {
      if (used.has(entry.id)) return;
      const aliases = Array.isArray(entry.glossaryTerms) && entry.glossaryTerms.length ? entry.glossaryTerms : [entry.title];
      let best = null;
      aliases.forEach(v => {
        const alias = String(v || "").trim();
        if (!alias) return;
        const index = lower.indexOf(alias.toLocaleLowerCase("en"));
        if (index < 0) return;
        if (!best || index < best.index || (index === best.index && alias.length > best.length)) best = {index:index,length:alias.length,entryId:entry.id};
      });
      if (best) candidates.push(best);
    });
    candidates.sort((a,b) => a.index-b.index || b.length-a.length);
    const chosen = [];
    let end = -1;
    candidates.forEach(m => {
      if (m.index < end) return;
      chosen.push(m);
      end = m.index + m.length;
      used.add(m.entryId);
    });
    if (!chosen.length) return esc(source);
    let out = "", cursor = 0;
    chosen.forEach(m => {
      out += esc(source.slice(cursor,m.index));
      const label = source.slice(m.index,m.index+m.length);
      out += '<button class="novel-glossary-term" data-novel-glossary="' + esc(m.entryId) + '" type="button">' + esc(label) + '</button>';
      cursor = m.index + m.length;
    });
    out += esc(source.slice(cursor));
    return out;
  }

  function novelProseHtml(body) {
    const used = new Set();
    return String(body || "").replace(/\r\n|\r/g,"\n").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(block => {
      if (block === "---") return '<div class="novel-scene-break" aria-hidden="true">◆</div>';
      return '<p>' + glossaryLinkedNovelText(block,used).replace(/\n/g,"<br>") + '</p>';
    }).join("");
  }

  function closeGlossaryPopover() {
    if (glossaryPopover) glossaryPopover.remove();
    glossaryPopover = null;
  }

  function showGlossaryPopover(button,entry) {
    closeGlossaryPopover();
    const pop = document.createElement("div");
    pop.className = "novel-glossary-popover";
    pop.setAttribute("role","dialog");
    pop.setAttribute("aria-label","คำอธิบาย " + String(entry.title || ""));
    pop.innerHTML = '<button class="popover-close" type="button" aria-label="ปิด">×</button><span class="popover-label">คำจากโลก CaeLum</span><strong>' + esc(entry.title) + '</strong><p>' + esc(entry.summary || entry.details || "") + '</p><button class="popover-wiki-link" type="button"><span>ดูข้อมูลเพิ่มเติม</span><span aria-hidden="true">→</span></button>';
    document.body.appendChild(pop);
    glossaryPopover = pop;
    const rect = button.getBoundingClientRect();
    const width = Math.min(430,window.innerWidth-32);
    pop.style.width = width + "px";
    pop.style.left = Math.min(window.innerWidth-width-12,Math.max(12,rect.left+rect.width/2-width/2)) + "px";
    let top = rect.bottom + 10;
    if (top + 300 > window.innerHeight) top = Math.max(12,rect.top-300);
    pop.style.top = top + "px";
    pop.querySelector(".popover-close").addEventListener("click",closeGlossaryPopover);
    pop.querySelector(".popover-wiki-link").addEventListener("click",() => { closeGlossaryPopover(); navigate("entry",entry.id); });
  }

  function bindNovelGlossary() {
    content.querySelectorAll("[data-novel-glossary]").forEach(btn => btn.addEventListener("click",e => {
      e.stopPropagation();
      const entry = entryById(btn.dataset.novelGlossary);
      if (entry) showGlossaryPopover(btn,entry);
    }));
  }


  function openNovelMap() {
    const existing = document.querySelector(".map-dialog");
    if (existing) existing.remove();

    const dialog = document.createElement("dialog");
    dialog.className = "map-dialog";
    dialog.setAttribute("aria-label","แผนที่บริเวณรอบ CaeLum");
    dialog.innerHTML =
      '<div class="map-dialog-shell">' +
        '<header class="map-dialog-bar"><div><span>แผนที่ประกอบเรื่อง</span><strong>บริเวณรอบ CaeLum</strong></div><button class="map-dialog-close" type="button" aria-label="ปิดแผนที่">×</button></header>' +
        '<div class="map-dialog-body"><img src="assets/caelum-bang-bua-map.svg" alt="ผังตำแหน่ง CaeLum สถานีบางบัว ถนน และประตูหลัก"></div>' +
      '</div>';

    document.body.appendChild(dialog);
    dialog.querySelector(".map-dialog-close").addEventListener("click",() => dialog.close());
    dialog.addEventListener("click",event => {
      const rect = dialog.getBoundingClientRect();
      const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) dialog.close();
    });
    dialog.addEventListener("close",() => dialog.remove(),{once:true});
    dialog.showModal();
  }

  function renderNovelHome() {
    const chapters = visibleChapters();
    const cover = db.project.assets[db.novel.coverAssetKey] || db.project.assets.gothicCampus || {};
    const lastId = localStorage.getItem("caelum_last_chapter");
    const progress = readProgressMap();
    content.innerHTML =
      '<section class="novel-library-hero"><div class="novel-library-cover" style="' + styleBg(cover.url) + '"></div><div class="novel-library-hero-copy"><span class="novel-label">นิยาย</span><h1>' + esc(db.novel.title || "CaeLum") + '</h1><p>' + esc(db.novel.description || "") + '</p>' +
      (chapters.length ? '<button class="button novel-primary" data-open-first type="button">' + (lastId && chapterById(lastId) ? 'อ่านต่อ' : 'เริ่มอ่าน') + '</button>' : '') + '</div></section>' +
      authorStripHtml() +
      '<div class="reader-heading novel-heading"><div><h2>สารบัญนิยาย</h2><p>' + chapters.length + ' ตอนที่เปิดให้อ่าน</p></div>' + (authorMode ? '<button class="button primary" data-add-chapter type="button">+ เพิ่มตอน</button>' : '') + '</div>' +
      '<section class="novel-map-feature" aria-label="แผนที่ CaeLum ก่อนเริ่มตอนที่ 1">' +
        '<div class="novel-map-copy"><span class="novel-map-kicker">แผนที่ประกอบเรื่อง</span><h3>บริเวณรอบ CaeLum</h3><p>ผังคร่าว ๆ ของพื้นที่โดยรอบมหาวิทยาลัยและทางเข้าหลัก สำหรับใช้อ้างอิงตำแหน่งระหว่างอ่านเรื่อง</p><div class="novel-map-meta"><span>ทางเข้าหลัก</span><span>พื้นที่โดยรอบ</span><span>ไม่ใช่มาตราส่วนจริง</span></div><button class="button novel-map-button" data-open-map type="button">เปิดแผนที่เต็ม <span aria-hidden="true">↗</span></button></div>' +
        '<button class="novel-map-preview" data-open-map type="button" aria-label="เปิดแผนที่บริเวณรอบ CaeLum แบบเต็มจอ"><img src="assets/caelum-bang-bua-map.svg" alt="ผังบริเวณรอบ CaeLum" loading="eager"><span class="novel-map-zoom">ดูแผนที่เต็ม</span></button>' +
      '</section>' +
      '<section class="chapter-list">' + (chapters.length ? chapters.map(ch => {
        const p = progress[ch.id] || 0;
        return '<article class="chapter-card" data-open-chapter="' + esc(ch.id) + '"><div class="chapter-no">ตอน ' + esc(ch.number) + '</div><div class="chapter-card-copy"><h3>' + esc(ch.title) + '</h3>' +
          (ch.subtitle ? '<span>' + esc(ch.subtitle) + '</span>' : '') + '<p>' + esc(ch.summary || "") + '</p><div class="chapter-card-meta"><span>≈ ' + estimateReadMinutes(ch.body) + ' นาที</span>' +
          (p > .02 ? '<span>อ่านแล้ว ' + Math.round(p*100) + '%</span>' : '') + (authorMode ? '<span>' + esc(ch.status || "draft") + '</span>' : '') + '</div></div><span class="chapter-arrow">→</span></article>';
      }).join("") : '<div class="empty-state">ยังไม่มีตอนที่เผยแพร่</div>') + '</section>';

    const first = content.querySelector("[data-open-first]");
    if (first) first.addEventListener("click",() => {
      const target = chapters.find(ch => ch.id === lastId) || chapters[0];
      if (target) navigate("chapter",target.id);
    });
    content.querySelectorAll("[data-open-chapter]").forEach(card => card.addEventListener("click",() => navigate("chapter",card.dataset.openChapter)));
    content.querySelectorAll("[data-open-map]").forEach(button => button.addEventListener("click",openNovelMap));
    const add = content.querySelector("[data-add-chapter]");
    if (add) add.addEventListener("click",() => openChapterEditor(null));
    bindAuthorStrip();
    updateTopbar("นิยาย");
  }

  function chapterBottomNav(chapter,chapters) {
    const i = chapters.findIndex(ch => ch.id === chapter.id);
    const prev = i > 0 ? chapters[i-1] : null;
    const next = i >= 0 && i < chapters.length-1 ? chapters[i+1] : null;
    return '<nav class="chapter-bottom-nav">' +
      (prev ? '<button class="chapter-nav-side prev" data-chapter-nav="' + esc(prev.id) + '" type="button"><small>← ตอนก่อนหน้า</small><b>' + esc(prev.title) + '</b></button>' : '<span></span>') +
      '<button class="chapter-nav-toc" data-back-toc type="button">สารบัญ</button>' +
      (next ? '<button class="chapter-nav-side next" data-chapter-nav="' + esc(next.id) + '" type="button"><small>ตอนถัดไป →</small><b>' + esc(next.title) + '</b></button>' : '<span></span>') + '</nav>';
  }

  function renderChapter(id) {
    const chapter = chapterById(id);
    if (!chapter || !(authorMode || (chapter.visibility !== "author-only" && chapter.status === "published"))) return navigate("novel");
    const chapters = visibleChapters();
    const prefs = getReadingPrefs();
    const saved = readProgressMap()[id] || 0;
    const index = chapters.findIndex(ch => ch.id === id);
    const prev = index > 0 ? chapters[index-1] : null;
    const next = index >= 0 && index < chapters.length-1 ? chapters[index+1] : null;
    localStorage.setItem("caelum_last_chapter",id);

    content.innerHTML =
      '<div class="reading-progress-track"><span id="readingProgressBar"></span></div>' +
      '<article class="novel-reader' + (prefs.width === "wide" ? ' novel-wide' : '') + '" data-theme="' + esc(prefs.theme) + '" style="--novel-font-size:' + prefs.size + 'px;--novel-line-height:' + prefs.line + '">' +
      '<div class="novel-reader-toolbar"><button class="reader-menu-toggle" data-reader-menu-toggle type="button" aria-expanded="false">Aa <span>การอ่าน</span></button><div class="reader-tools-panel" id="readerToolsPanel"><button class="reader-tool" data-back-toc type="button">☰ <span>สารบัญ</span></button>' +
      '<label class="chapter-select-wrap"><span>ตอน</span><select data-chapter-select>' + chapters.map(ch => '<option value="' + esc(ch.id) + '"' + (ch.id===id ? ' selected' : '') + '>' + esc(ch.number) + ' · ' + esc(ch.title) + '</option>').join("") + '</select></label>' +
      '<div class="reader-tools-right"><button class="reader-tool compact" data-font-down type="button">A−</button><button class="reader-tool compact" data-font-up type="button">A+</button><button class="reader-tool" data-reader-line type="button">ระยะบรรทัด</button><button class="reader-tool" data-reader-width type="button">' + (prefs.width === "wide" ? 'แคบ' : 'กว้าง') + '</button><button class="reader-tool" data-reader-theme type="button">' + (prefs.theme === "paper" ? 'กระดาษ' : prefs.theme === "sepia" ? 'ซีเปีย' : 'กลางคืน') + '</button><button class="reader-tool" data-share-chapter type="button">แชร์</button></div></div></div>' +
      '<header class="novel-chapter-head"><span class="novel-label">CAE LUM · ตอนที่ ' + esc(chapter.number) + '</span><h1>' + esc(chapter.title) + '</h1>' +
      (chapter.subtitle ? '<p class="chapter-subtitle">' + esc(chapter.subtitle) + '</p>' : '') + '<div class="chapter-reading-meta"><span>ประมาณ ' + estimateReadMinutes(chapter.body) + ' นาที</span><span>ตอน ' + (index+1) + ' จาก ' + chapters.length + '</span>' + (authorMode ? '<span>' + esc(chapter.status) + '</span>' : '') + '</div>' +
      (saved > .06 && saved < .94 ? '<button class="resume-reading" data-resume-reading type="button">อ่านต่อจาก ' + Math.round(saved*100) + '% ↓</button>' : '') + '</header>' +
      '<section class="novel-prose" id="novelProse">' + novelProseHtml(chapter.body) + '</section>' +
      (authorMode ? '<div class="reader-edit-row"><button class="button primary" data-edit-chapter type="button">แก้ไขตอนนี้</button></div>' : '') + chapterBottomNav(chapter,chapters) + '</article>' +
      '<div class="mobile-chapter-nav">' + (prev ? '<button data-chapter-nav="' + esc(prev.id) + '" type="button">←</button>' : '<span></span>') + '<button data-back-toc type="button">ตอน ' + esc(chapter.number) + '</button>' + (next ? '<button data-chapter-nav="' + esc(next.id) + '" type="button">→</button>' : '<span></span>') + '</div>';

    bindNovelGlossary();
    const menuToggle = content.querySelector("[data-reader-menu-toggle]");
    const readerToolsPanel = content.querySelector(".reader-tools-panel");
    let readerMenuOpenedAt = window.scrollY;
    const closeReaderMenu = () => {
      if (!menuToggle || !readerToolsPanel) return;
      menuToggle.setAttribute("aria-expanded","false");
      readerToolsPanel.classList.remove("is-open");
    };
    if (menuToggle && readerToolsPanel) {
      menuToggle.addEventListener("click",() => {
        const isOpen = readerToolsPanel.classList.toggle("is-open");
        menuToggle.setAttribute("aria-expanded",String(isOpen));
        if (isOpen) readerMenuOpenedAt = window.scrollY;
      });
    }
    content.querySelectorAll("[data-back-toc]").forEach(btn => btn.addEventListener("click",() => navigate("novel")));
    content.querySelectorAll("[data-chapter-nav]").forEach(btn => btn.addEventListener("click",() => navigate("chapter",btn.dataset.chapterNav)));
    const chooser = content.querySelector("[data-chapter-select]");
    if (chooser) chooser.addEventListener("change",e => navigate("chapter",e.target.value));
    const edit = content.querySelector("[data-edit-chapter]");
    if (edit) edit.addEventListener("click",() => openChapterEditor(id));

    function changePrefs(fn) {
      const p = getReadingPrefs();
      fn(p);
      setReadingPrefs(p);
    }
    content.querySelector("[data-font-down]").addEventListener("click",() => changePrefs(p => p.size=Math.max(16,p.size-1)));
    content.querySelector("[data-font-up]").addEventListener("click",() => changePrefs(p => p.size=Math.min(25,p.size+1)));
    content.querySelector("[data-reader-line]").addEventListener("click",() => changePrefs(p => p.line=p.line===1.72?1.86:p.line===1.86?2:1.72));
    content.querySelector("[data-reader-width]").addEventListener("click",() => changePrefs(p => p.width=p.width==="wide"?"normal":"wide"));
    content.querySelector("[data-reader-theme]").addEventListener("click",() => changePrefs(p => p.theme=p.theme==="paper"?"sepia":p.theme==="sepia"?"night":"paper"));
    content.querySelector("[data-share-chapter]").addEventListener("click",async () => {
      try {
        const data={title:(db.novel.title||"CaeLum")+" — ตอน "+chapter.number,text:chapter.title,url:location.href};
        if (navigator.share) await navigator.share(data);
        else { await navigator.clipboard.writeText(location.href); toast("คัดลอกลิงก์ตอนแล้ว","success"); }
      } catch {}
    });

    const prose = $("novelProse");
    const resume = content.querySelector("[data-resume-reading]");
    if (resume) resume.addEventListener("click",() => {
      const max=Math.max(1,prose.offsetHeight-window.innerHeight*.55);
      window.scrollTo({top:prose.offsetTop+saved*max,behavior:"smooth"});
    });

    const updateProgress = () => {
      if (readerToolsPanel?.classList.contains("is-open") && Math.abs(window.scrollY-readerMenuOpenedAt)>36) closeReaderMenu();
      const start=prose.offsetTop-90;
      const max=Math.max(1,prose.offsetHeight-window.innerHeight*.55);
      const ratio=Math.max(0,Math.min(1,(window.scrollY-start)/max));
      const bar=$("readingProgressBar");
      if (bar) bar.style.width=(ratio*100).toFixed(1)+"%";
      writeChapterProgress(id,ratio);
    };
    readingScrollHandler=updateProgress;
    window.addEventListener("scroll",readingScrollHandler,{passive:true});
    requestAnimationFrame(updateProgress);
    updateTopbar("ตอน " + chapter.number + " · " + chapter.title);
  }

  function breadcrumbsHtml(sectionId) {
    let html='<button data-crumb-home type="button">คลังโลก</button>';
    ancestorChain(sectionId).forEach(s => {
      html+='<span class="sep">/</span><button data-crumb-section="' + esc(s.id) + '" type="button">' + esc(s.readerLabel || s.name) + '</button>';
    });
    return html;
  }

  function bindBreadcrumbs() {
    content.querySelectorAll("[data-crumb-home]").forEach(btn => btn.addEventListener("click",() => navigate("all")));
    content.querySelectorAll("[data-crumb-section]").forEach(btn => btn.addEventListener("click",() => navigate("section",btn.dataset.crumbSection)));
  }

  function proseHtml(value,currentEntryId) {
    const raw=String(value || "").replace(/\\r\\n|\\n|\\r/g,"\n");
    return raw.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean).map(block => '<p>' + wikiGlossaryHtml(block,currentEntryId) + '</p>').join("");
  }

  function isDeveloperCombatEntry(entry) {
    if (!entry || !entry.sectionId) return false;
    const root=rootOf(entry.sectionId);
    return !!(root && root.group==="dev");
  }

  function developerCombatEntries(rootId) {
    const docs=[];
    childrenOf(rootId).forEach(section => {
      entriesIn(section.id,false)
        .slice()
        .sort((a,b)=>(Number(a.sort)||0)-(Number(b.sort)||0)||String(a.title).localeCompare(String(b.title),"th"))
        .forEach(entry=>docs.push(entry));
    });
    return docs;
  }

  function developerSpecHtml(value,currentEntryId) {
    const raw=String(value || "").replace(/\\r\\n|\\r/g,"\n");
    const lines=raw.split("\n");
    let html="";
    let sectionOpen=false;
    let listType="";

    function closeList() {
      if (!listType) return;
      html += "</" + listType + ">";
      listType="";
    }

    function closeSection() {
      closeList();
      if (!sectionOpen) return;
      html += "</section>";
      sectionOpen=false;
    }

    function openDefaultSection() {
      if (sectionOpen) return;
      html += '<section class="dev-spec-block">';
      sectionOpen=true;
    }

    lines.forEach(line => {
      const trimmed=line.trim();
      if (!trimmed) {
        closeList();
        return;
      }

      if (trimmed.startsWith("## ")) {
        closeSection();
        html += '<section class="dev-spec-block"><h2>' + esc(trimmed.slice(3)) + '</h2>';
        sectionOpen=true;
        return;
      }

      openDefaultSection();

      if (trimmed.startsWith("- ")) {
        if (listType!=="ul") {
          closeList();
          html += "<ul>";
          listType="ul";
        }
        html += "<li>" + wikiGlossaryHtml(trimmed.slice(2),currentEntryId) + "</li>";
        return;
      }

      const numbered=trimmed.match(/^(\\d+)\\.\\s+(.+)$/);
      if (numbered) {
        if (listType!=="ol") {
          closeList();
          html += "<ol>";
          listType="ol";
        }
        html += "<li>" + wikiGlossaryHtml(numbered[2],currentEntryId) + "</li>";
        return;
      }

      if (trimmed.startsWith("> ")) {
        closeList();
        html += '<div class="dev-spec-note">' + wikiGlossaryHtml(trimmed.slice(2),currentEntryId) + "</div>";
        return;
      }

      closeList();
      html += "<p>" + wikiGlossaryHtml(trimmed,currentEntryId) + "</p>";
    });

    closeSection();
    return html || '<section class="dev-spec-block"><p>—</p></section>';
  }

  function developerCombatNavHtml(entry) {
    const root=rootOf(entry.sectionId);
    if (!root) return "";
    const rootLabel=root.readerLabel || root.name;
    const docs=developerCombatEntries(root.id);
    const currentIndex=docs.findIndex(x=>x.id===entry.id);
    if (currentIndex<0) return "";
    const prev=currentIndex>0 ? docs[currentIndex-1] : null;
    const next=currentIndex<docs.length-1 ? docs[currentIndex+1] : null;

    function docLabel(doc) {
      const section=sectionById(doc.sectionId);
      return section ? (section.readerLabel || section.name) : doc.title;
    }

    const topics=docs.map((doc,i) =>
      '<button class="dev-topic-chip' + (doc.id===entry.id ? ' is-current' : '') + '" data-dev-topic="' + esc(doc.id) + '" type="button"' +
      (doc.id===entry.id ? ' aria-current="page"' : '') + '><span>' + (i+1) + '</span>' + esc(docLabel(doc)) + '</button>'
    ).join("");

    const prevCard=prev
      ? '<button class="dev-step-card prev" data-dev-topic="' + esc(prev.id) + '" type="button"><span>← หัวข้อก่อนหน้า</span><strong>' + esc(docLabel(prev)) + '</strong></button>'
      : '<button class="dev-step-card prev root" data-dev-root="' + esc(root.id) + '" type="button"><span>← กลับหน้ารวม</span><strong>' + esc(rootLabel) + '</strong></button>';

    const nextCard=next
      ? '<button class="dev-step-card next" data-dev-topic="' + esc(next.id) + '" type="button"><span>หัวข้อถัดไป →</span><strong>' + esc(docLabel(next)) + '</strong></button>'
      : '<button class="dev-step-card next root" data-dev-root="' + esc(root.id) + '" type="button"><span>อ่านครบแล้ว</span><strong>กลับหน้ารวม ' + esc(rootLabel) + ' →</strong></button>';

    return '<section class="dev-reading-nav">' +
      '<header class="dev-reading-nav-head"><div><span>' + (root.id==="dev-combat" ? "COMBAT DOCUMENTATION" : "GAME DESIGN DOCUMENTATION") + '</span><h2>อ่านหัวข้ออื่นต่อ</h2></div><strong>' + (currentIndex+1) + ' / ' + docs.length + '</strong></header>' +
      '<details class="dev-topic-details"><summary>ดูสารบัญทุกหัวข้อ</summary><div class="dev-topic-strip" aria-label="เลือกหัวข้อเอกสาร Developer">' + topics + '</div></details>' +
      '<div class="dev-step-grid">' + prevCard + nextCard + '</div>' +
      '</section>';
  }

  function bindDeveloperCombatNav() {
    content.querySelectorAll("[data-dev-topic]").forEach(btn => btn.addEventListener("click",()=>navigate("entry",btn.dataset.devTopic)));
    content.querySelectorAll("[data-dev-root]").forEach(btn => btn.addEventListener("click",()=>navigate("section",btn.dataset.devRoot)));
  }

  function wikiGlossaryHtml(raw,currentEntryId) {
    const lower=String(raw).toLocaleLowerCase("en");
    let best=null;
    glossaryEntries().forEach(entry => {
      if (entry.id===currentEntryId) return;
      const aliases=entry.glossaryTerms && entry.glossaryTerms.length ? entry.glossaryTerms : [entry.title];
      aliases.forEach(v => {
        const alias=String(v || "").trim();
        const i=lower.indexOf(alias.toLocaleLowerCase("en"));
        if (i>=0 && (!best || i<best.index || (i===best.index && alias.length>best.length))) best={index:i,length:alias.length,id:entry.id};
      });
    });
    if (!best) return esc(raw).replace(/\n/g,"<br>");
    return esc(raw.slice(0,best.index)) + '<button class="glossary-term" data-wiki-glossary="' + esc(best.id) + '" type="button">' + esc(raw.slice(best.index,best.index+best.length)) + '</button>' + esc(raw.slice(best.index+best.length)).replace(/\n/g,"<br>");
  }

  function wikiStatus(e){return e.status?'<span class="wiki-data-status" data-status="'+esc(e.status)+'">'+esc(({canon:"Canon",draft:"Draft",idea:"Idea"})[e.status]||e.status)+'</span>':"";}
  function wikiSectionGroup(section,rootId) {
    const entries=entriesIn(section.id,false).slice().sort((a,b)=>(Number(a.sort)||100000)-(Number(b.sort)||100000)||String(a.title).localeCompare(String(b.title),"th"));
    return '<section class="wiki-section-group" id="group-'+esc(section.id)+'"><h2><a href="#section/'+esc(encodeURIComponent(section.id))+'">'+esc(section.id===rootId?'บทความในหมวดนี้':section.readerLabel||section.name)+'</a></h2>'+
      (section.id!==rootId&&section.description?'<p class="wiki-section-description">'+esc(section.description)+'</p>':'')+
      entries.map(e=>'<article class="wiki-entry-row"><a class="wiki-entry-title" href="#entry/'+esc(encodeURIComponent(e.id))+'">'+esc(isCharacterSection(e.sectionId)?characterDisplayName(e):e.title)+' <span aria-hidden="true">↗</span></a>'+wikiStatus(e)+'<p>'+esc(e.summary||"")+'</p>'+
      '<details class="wiki-inline-reading"><summary>อ่านรายละเอียดในหน้านี้</summary><div class="wiki-inline-body">'+((isDeveloperCombatEntry(e)||/(^|\n)## /.test(String(e.details||"")))?developerSpecHtml(e.details||"—",e.id):proseHtml(e.details||"—",e.id))+
      (e.publicKnowledge?'<h3>สิ่งที่คนในโลกรับรู้</h3>'+proseHtml(e.publicKnowledge,e.id):'')+'<p><a href="#entry/'+esc(encodeURIComponent(e.id))+'">เปิดบทความพร้อมรูปภาพและข้อมูลที่เกี่ยวข้อง →</a></p></div></details></article>').join("")+
      (!entries.length?'<p class="wiki-muted">ยังไม่มีบทความโดยตรงในหมวดนี้</p>':'')+'</section>';
  }
  function renderSection(id) {
    const section=sectionById(id);
    if(!section||!isVisible(section))return navigate("all");
    const ids=descendantSectionIds(id);
    const ordered=[section,...visibleSections().filter(s=>s.id!==id&&ids.has(s.id)).sort((a,b)=>(Number(a.sort)||0)-(Number(b.sort)||0))];
    const extra=id==="monsters"?'<a class="wiki-inline-link" href="#database/monsters">เปิด Monster Archive — รายชื่อและข้อมูลการต่อสู้ →</a>':"";
    content.innerHTML='<div class="wiki-breadcrumb">'+breadcrumbsHtml(id)+'</div><header class="wiki-page-head"><h1>'+esc(section.readerLabel||section.name)+'</h1><p>'+esc(section.description||"")+'</p>'+extra+'</header>'+authorStripHtml(id)+
      (authorMode?'<button class="button secondary" data-edit-section type="button">แก้หมวดนี้</button>':'')+
      '<div class="wiki-reading-layout"><div class="wiki-section-content">'+ordered.map(s=>wikiSectionGroup(s,id)).join("")+'</div><aside class="wiki-toc-rail"><details open><summary>ในหน้านี้</summary>'+ordered.map(s=>'<button type="button" data-jump-group="'+esc(s.id)+'">'+esc(s.id===id?'บทความในหมวดนี้':s.readerLabel||s.name)+'</button>').join("")+'</details></aside></div>';
    bindBreadcrumbs();bindAuthorStrip();
    content.querySelectorAll("[data-jump-group]").forEach(b=>b.onclick=()=>document.getElementById("group-"+b.dataset.jumpGroup)?.scrollIntoView({block:"start"}));
    content.querySelectorAll("[data-wiki-glossary]").forEach(b=>b.onclick=()=>navigate("entry",b.dataset.wikiGlossary));
    const edit=content.querySelector("[data-edit-section]");if(edit)edit.onclick=()=>openSectionEditor(id);
    updateTopbar(section.readerLabel||section.name);
  }

  function relationTarget(value) {
    return entryById(value) || visibleEntries().find(e => e.title===value) || sectionById(value) || visibleSections().find(s => s.name===value || s.readerLabel===value);
  }

  function characterFact(label,value) {
    const raw=String(value||"").trim();
    const display=label==="อายุ" ? formatCharacterAge(raw) : raw;
    const empty=!display;
    return '<div class="character-fact' + (empty?' is-empty':'') + '"><span>' + esc(label) + '</span><strong>' + esc(display||"—") + '</strong></div>';
  }

  function characterSectionHtml(title,value,entryId) {
    if(!value) return "";
    return '<section class="character-profile-section"><h2>' + esc(title) + '</h2><div>' + proseHtml(value,entryId) + '</div></section>';
  }

  function characterEntryHtml(entry,section,related) {
    const c=entry.character||{};
    const displayName=characterDisplayName(entry);
    const englishName=characterEnglishName(entry);
    const initial=(displayName||entry.title||"?").trim().slice(0,1).toUpperCase();
    const portrait=c.portrait
      ? '<figure class="character-portrait has-image"><img src="' + esc(c.portrait) + '" alt="ภาพตัวละคร ' + esc(displayName) + '" loading="eager"></figure>'
      : '<div class="character-portrait character-portrait-empty" aria-hidden="true"><span>' + esc(initial) + '</span></div>';

    const facts=[
      characterFact("เพศ",c.gender),
      characterFact("อายุ",c.age),
      c.origin ? characterFact("ถิ่นที่มา",c.origin) : "",
      characterFact("สังกัด / สถานะ",c.affiliation),
      c.handedness ? characterFact("มือข้างถนัด",c.handedness) : "",
      c.firstAppearance ? characterFact("ปรากฏตัวครั้งแรก",c.firstAppearance) : ""
    ].join("");

    const lifestyleItems=[
      c.hobbies ? ["งานอดิเรก",c.hobbies] : null,
      c.favoriteMusic ? ["เพลง / แนวเพลงที่ชอบ",c.favoriteMusic] : null,
      c.favoriteFood ? ["อาหารที่ชอบ",c.favoriteFood] : null,
      c.likes ? ["สิ่งที่ชอบ",c.likes] : null,
      c.dislikes ? ["สิ่งที่ไม่ชอบ",c.dislikes] : null,
      c.habits ? ["นิสัยเล็ก ๆ",c.habits] : null
    ].filter(Boolean);

    const lifestyle=lifestyleItems.length
      ? '<section class="character-about-card character-lifestyle-card"><span class="character-info-kicker">Daily life</span><h2>ชีวิตประจำวันและความชอบ</h2><div class="character-lifestyle-grid">' +
        lifestyleItems.map(item=>'<div class="character-lifestyle-item"><span>'+esc(item[0])+'</span><strong>'+esc(item[1])+'</strong></div>').join("") +
        '</div></section>'
      : '';

    const cards=[
      c.personality ? '<section class="character-info-card"><span class="character-info-kicker">Personality</span><h2>บุคลิก</h2><div>' + proseHtml(c.personality,entry.id) + '</div></section>' : '',
      c.background ? '<section class="character-info-card"><span class="character-info-kicker">Background</span><h2>พื้นหลัง</h2><div>' + proseHtml(c.background,entry.id) + '</div></section>' : '',
      c.appearance ? '<section class="character-info-card"><span class="character-info-kicker">Appearance</span><h2>ลักษณะภายนอก</h2><div>' + proseHtml(c.appearance,entry.id) + '</div></section>' : '',
      c.abilities ? '<section class="character-info-card"><span class="character-info-kicker">Abilities</span><h2>เวทมนตร์และความสามารถ</h2><div>' + proseHtml(c.abilities,entry.id) + '</div></section>' : '',
      c.relationships ? '<section class="character-info-card"><span class="character-info-kicker">Relations</span><h2>ความสัมพันธ์</h2><div>' + proseHtml(c.relationships,entry.id) + '</div></section>' : ''
    ].filter(Boolean).join("");

    return '<div class="section-page-nav character-page-nav">' + pageBackHtml("section",entry.sectionId) +
      '<div class="breadcrumbs article-breadcrumbs">' + breadcrumbsHtml(entry.sectionId) + '<span class="sep">/</span><span>' + esc(displayName) + '</span></div></div>' +
      authorStripHtml(entry.sectionId) +
      '<article class="character-page">' +
        '<header class="character-profile-hero">' +
          '<div class="character-visual">' + portrait + '</div>' +
          '<div class="character-profile-intro">' +
            '<p class="reader-category">' + esc(section ? section.readerLabel || section.name : "ตัวละคร") + '</p>' +
            (entry.kicker ? '<p class="reader-kicker">' + esc(entry.kicker) + '</p>' : '') +
            '<h1>' + esc(displayName) + '</h1>' +
            (englishName ? '<p class="character-english-name">' + esc(englishName) + '</p>' : '') +
            (c.role ? '<p class="character-role">' + esc(c.role) + '</p>' : '') +
            (entry.summary ? '<p class="reader-lead">' + esc(entry.summary) + '</p>' : '') +
            '<section class="character-basics"><div class="character-basics-head"><span>ข้อมูลพื้นฐาน</span><small>ข้อมูลที่เปิดเผยในปัจจุบัน</small></div><div class="character-facts">' + facts + '</div></section>' +
          '</div>' +
        '</header>' +
        (entry.details ? '<section class="character-about-card"><span class="character-info-kicker">Profile</span><h2>เกี่ยวกับตัวละคร</h2><div>' + proseHtml(entry.details,entry.id) + '</div></section>' : '') +
        lifestyle +
        (cards ? '<div class="character-public-grid">' + cards + '</div>' : '') +
        (entry.publicKnowledge ? '<section class="character-about-card character-public-knowledge"><span class="character-info-kicker">Known information</span><h2>ข้อมูลที่เปิดเผยแล้ว</h2><div>' + proseHtml(entry.publicKnowledge,entry.id) + '</div></section>' : '') +
        (authorMode && entry.storyUse ? '<section class="reader-section author-reader-section"><h2>ใช้กับเนื้อเรื่องอย่างไร</h2><div class="reader-section-copy">' + proseHtml(entry.storyUse,entry.id) + '</div></section>' : '') +
        (authorMode && entry.continuityNotes ? '<section class="reader-section author-reader-section"><h2>ข้อควรจำเวลาเขียน</h2><div class="reader-section-copy">' + proseHtml(entry.continuityNotes,entry.id) + '</div></section>' : '') +
        (authorMode && entry.openQuestions ? '<section class="reader-section author-reader-section"><h2>สิ่งที่ยังไม่ล็อก</h2><div class="reader-section-copy">' + proseHtml(entry.openQuestions,entry.id) + '</div></section>' : '') +
        (related.length ? '<section class="reader-related character-related"><h2>อ่านต่อ</h2><div class="reader-related-list">' + related.map(x => '<button data-related="' + esc(x.id) + '" data-related-type="' + (x.sectionId ? 'entry':'section') + '" type="button">' + esc(x.title || x.readerLabel || x.name) + '</button>').join("") + '</div></section>' : '') +
        (authorMode ? '<div class="reader-edit-row character-edit-row"><button class="button primary" data-edit-entry type="button">แก้ไขข้อมูลนี้</button></div>' : '') +
      '</article>';
  }

  function bindArticleContents() {
    const body=content.querySelector(".reader-body");
    if(!body)return;
    const headings=Array.from(content.querySelectorAll(".reader-body h2,.reader-section h2,.reader-related h2"));
    if(headings.length<2)return;
    const toc=document.createElement("details");
    toc.className="article-toc wiki-article-toc";
    toc.open=true;
    toc.innerHTML='<summary>สารบัญบทความ <small>'+headings.length+' หัวข้อ</small></summary><div>'+headings.map((h,i)=>'<button type="button" data-toc-index="'+i+'">'+esc(h.textContent)+'</button>').join("")+'</div>';
    body.before(toc);
    const article=body.closest(".reader-article");if(article){const layout=document.createElement("div");layout.className="wiki-full-article";article.before(layout);layout.append(article,toc);}
    toc.querySelectorAll("[data-toc-index]").forEach(b=>b.addEventListener("click",()=>headings[Number(b.dataset.tocIndex)].scrollIntoView({behavior:"smooth",block:"start"})));
  }
  function renderEntry(id) {
    const entry=entryById(id);
    if(!entry || !isVisible(entry)) return navigate("all");
    const section=sectionById(entry.sectionId);
    const related=(entry.links || []).map(relationTarget).filter(x=>x&&isVisible(x));
    const developerCombat=isDeveloperCombatEntry(entry);
    const hasHeadings=/(^|\n)## /.test(String(entry.details||""));
    if(isCharacterSection(entry.sectionId)) {
      content.innerHTML=characterEntryHtml(entry,section,related);
      bindBreadcrumbs();
      bindPageBack();
      bindAuthorStrip();
      content.querySelectorAll("[data-wiki-glossary]").forEach(btn => btn.addEventListener("click",() => navigate("entry",btn.dataset.wikiGlossary)));
      content.querySelectorAll("[data-related]").forEach(btn => btn.addEventListener("click",() => navigate(btn.dataset.relatedType,btn.dataset.related)));
      const edit=content.querySelector("[data-edit-entry]");
      if(edit) edit.addEventListener("click",() => openEntryEditor(id));
      updateTopbar(characterDisplayName(entry));
      return;
    }
    const mapFigure=entry.id==="caelum-bang-bua-map" ? '<figure class="location-map"><img src="assets/caelum-bang-bua-map.svg" alt="ผังตั้งต้น แสดง CaeLum ถนนหน้าเมือง รางรถไฟฟ้ายกระดับ สถานีบางบัว บันไดลง และทางข้ามเข้าสู่ประตูหลัก"><figcaption>จุดยืนยันของผัง: สถานีบางบัว → บันไดลง → ทางเท้า → ทางข้ามถนน → ประตูหลัก</figcaption></figure>' : "";
    const campusNames=["อาคารเรียน A","อาคารเรียน B","ห้องสมุด","อาคารบริหาร","อาคารฝึกเวท","อาคารวิจัย","พื้นที่ชีวิตนักศึกษา","หอพักนักศึกษา","สำนักงานอาจารย์","ห้องพยาบาล","รักษาความปลอดภัย"];
    // Exact pixel rectangles from the owner's approved 656 × 988 reference image.
    const campusRects=[[6.2,54,39.9,100.1],[56,54,80.1,39.9],[65,150,50.2,39.9],[80.1,231.2,80.1,34.8],[158.5,104.9,75,45.1],[158.5,49.9,75,45.1],[163.3,165.5,65,35.1],[70.1,5.8,100.1,39.9],[8.6,165.5,35.1,29.9],[15.8,251.9,29.9,20],[199.8,254.6,19.9,15.1]];
    const campusImage="assets/caelum-campus-rev07.svg";
    const campusMatch=/^caelum-campus-b(0[1-9]|1[01])$/.exec(entry.id);
    const campusIndex=campusMatch?Number(campusMatch[1])-1:-1;
    const campusFull='<a href="'+campusImage+'" target="_blank" rel="noopener" style="display:block;max-width:656px;margin:0 auto"><div style="position:relative;line-height:0"><img src="'+campusImage+'" alt="ผังมหาวิทยาลัย CaeLum Revision 07 Greybox V2" style="display:block;width:100%;height:auto;max-height:none;margin:0">'+(campusIndex<0?'':(()=>{const [x,y,w,h]=campusRects[campusIndex];return '<span aria-hidden="true" style="position:absolute;box-sizing:border-box;left:'+100*x/240+'%;top:'+100*y/320+'%;width:'+100*w/240+'%;height:'+100*h/320+'%;border:3px solid #1676d2;outline:2px solid #17212b;box-shadow:0 0 0 3px #fff;pointer-events:none"></span>';})())+'</div></a>';
    const campusCrop=campusIndex<0?'':(()=>{const [x,y,w,h]=campusRects[campusIndex],pad=18,cx=Math.max(0,x-pad),cy=Math.max(0,y-pad),cw=Math.min(240,x+w+pad)-cx,ch=Math.min(320,y+h+pad)-cy;return '<div style="max-width:460px;margin:0 auto 16px"><div style="position:relative;overflow:hidden;aspect-ratio:'+cw+'/'+ch+';border-radius:8px"><img src="'+campusImage+'" alt="ภาพขยาย '+esc(campusNames[campusIndex])+'" style="position:absolute;display:block;width:'+100*240/cw+'%;height:auto;max-width:none;max-height:none;left:'+(-100*cx/cw)+'%;top:'+(-100*cy/ch)+'%;margin:0"><span aria-hidden="true" style="position:absolute;box-sizing:border-box;left:'+100*(x-cx)/cw+'%;top:'+100*(y-cy)/ch+'%;width:'+100*w/cw+'%;height:'+100*h/ch+'%;border:3px solid #1676d2;outline:2px solid #17212b;pointer-events:none"></span></div><figcaption>ภาพขยาย — B'+campusMatch[1]+' '+esc(campusNames[campusIndex])+'</figcaption></div>';})();
    const campusFigure=(campusIndex>=0||["caelum-university","caelum-main-gate","caelum-bang-bua-map","caelum-campus-master-plan","caelum-campus-buildings","dev-game-campus-production"].includes(entry.id)||entry.sectionId==="caelum-campus") ? '<figure class="location-map">'+campusCrop+campusFull+'<figcaption>'+(campusIndex>=0?'กรอบสีน้ำเงิน = B'+campusMatch[1]+' '+esc(campusNames[campusIndex])+' บนผังมหาวิทยาลัย':'ผังมหาวิทยาลัย CaeLum — Revision 07 / Greybox V2 · ผังประมาณจากภาพ Unity')+' · คลิกเพื่อเปิดต้นฉบับ</figcaption><p style="text-align:center;font-size:.85rem"><a href="assets/caelum-campus-rev07.svg" target="_blank" rel="noopener">เปิดผังต้นแบบล่าสุด Revision 07</a></p></figure>' : "";
    content.innerHTML =
      '<div class="section-page-nav article-page-nav">' + pageBackHtml("section",entry.sectionId) + '<div class="breadcrumbs article-breadcrumbs">' + breadcrumbsHtml(entry.sectionId) + '<span class="sep">/</span><span>' + esc(entry.title) + '</span></div></div>' + authorStripHtml(entry.sectionId) +
      '<article class="reader-article"><header class="reader-article-head"><p class="reader-category">' + esc(section ? section.readerLabel || section.name : "CaeLum") + ' '+wikiStatus(entry)+'</p>' +
      (entry.kicker ? '<p class="reader-kicker">' + esc(entry.kicker) + '</p>' : '') + '<h1>' + esc(entry.title) + '</h1><p class="reader-lead">' + esc(entry.summary || "") + '</p></header>' +
      mapFigure + campusFigure +
      '<section class="reader-body' + ((developerCombat||hasHeadings) ? ' dev-spec-body' : '') + '">' + ((developerCombat||hasHeadings) ? developerSpecHtml(entry.details || "—",entry.id) : proseHtml(entry.details || "—",entry.id)) + '</section>' +
      (entry.publicKnowledge ? '<section class="reader-section"><h2>สิ่งที่คนในโลกรับรู้</h2><div class="reader-section-copy">' + proseHtml(entry.publicKnowledge,entry.id) + '</div></section>' : '') +
      (authorMode && entry.storyUse ? '<section class="reader-section author-reader-section"><h2>ใช้กับเนื้อเรื่องอย่างไร</h2><div class="reader-section-copy">' + proseHtml(entry.storyUse,entry.id) + '</div></section>' : '') +
      (authorMode && entry.continuityNotes ? '<section class="reader-section author-reader-section"><h2>ข้อควรจำเวลาเขียน</h2><div class="reader-section-copy">' + proseHtml(entry.continuityNotes,entry.id) + '</div></section>' : '') +
      (authorMode && entry.openQuestions ? '<section class="reader-section author-reader-section"><h2>สิ่งที่ยังไม่ล็อก</h2><div class="reader-section-copy">' + proseHtml(entry.openQuestions,entry.id) + '</div></section>' : '') +
      (related.length ? '<section class="reader-related"><h2>อ่านต่อ</h2><div class="reader-related-list">' + related.map(x => '<button data-related="' + esc(x.id) + '" data-related-type="' + (x.sectionId ? 'entry':'section') + '" type="button">' + esc(x.title || x.readerLabel || x.name) + '</button>').join("") + '</div></section>' : '') +
      (developerCombat ? developerCombatNavHtml(entry) : '') +
      (authorMode ? '<div class="reader-edit-row"><button class="button primary" data-edit-entry type="button">แก้ไขข้อมูลนี้</button></div>' : '') + '</article>';
    bindBreadcrumbs();
    bindPageBack();
    bindAuthorStrip();
    content.querySelectorAll("[data-wiki-glossary]").forEach(btn => btn.addEventListener("click",() => navigate("entry",btn.dataset.wikiGlossary)));
    content.querySelectorAll("[data-related]").forEach(btn => btn.addEventListener("click",() => navigate(btn.dataset.relatedType,btn.dataset.related)));
    if(developerCombat) bindDeveloperCombatNav();
    bindArticleContents();
    const edit=content.querySelector("[data-edit-entry]");
    if(edit) edit.addEventListener("click",() => openEntryEditor(id));
    updateTopbar(entry.title);
  }

  function designDocHtml(section) {
    const doc=entriesIn(section.id,false)[0];
    if(!doc)return archiveChoiceHtml(section);
    return '<button type="button" class="design-doc" data-doc-go="'+esc(doc.id)+'"><span><strong>'+esc(section.readerLabel||section.name)+'</strong><small>'+esc(doc.summary||"")+'</small></span><span aria-hidden="true">→</span></button>';
  }
  function renderDesign(focus="") {
    const game=sectionById("dev-game"),combat=sectionById("dev-combat");
    const tabs='<div class="design-tabbar"><button type="button" data-workspace-go="design" class="'+(!focus?"is-active":"")+'">ภาพรวม</button>'+[game,combat].filter(Boolean).map(s=>'<button type="button" data-section-jump="'+esc(s.id)+'" class="'+(focus===s.id?"is-active":"")+'">'+(s.id==="dev-game"?"Game Design":"Combat Specification")+'</button>').join("")+'</div>';
    const header='<div class="archive-page-head"><p class="eyebrow">GAME DESIGN · DEVELOPER</p><h1>'+(focus==="dev-combat"?"ระบบการต่อสู้":focus==="dev-game"?"Game Design":"ระบบเกมและการพัฒนา")+'</h1><p>ข้อกำหนด Gameplay และสเปกเทคนิค แยกจากข้อเท็จจริงใน World Bible</p><button class="button secondary" data-workspace-go="all" type="button">← ไปคลังโลก</button></div>';
    const gameIndex=game?'<section class="design-index"><h2>Game Design <small>'+countUnder(game.id)+' เรื่อง</small></h2><div class="design-index-grid">'+designGroups().map((g,i)=>'<details class="design-index-group" '+(focus==="dev-game"&&i===0?"open":"")+'><summary><span>'+String(i+1).padStart(2,"0")+'</span><strong>'+esc(g.label)+'</strong><small>'+g.sections.length+' เรื่อง</small></summary><div class="design-group-docs">'+g.sections.map(designDocHtml).join("")+'</div></details>').join("")+'</div></section>':"";
    const combatIndex=combat?'<section class="design-index"><h2>Combat Specification <small>'+countUnder(combat.id)+' เรื่อง</small></h2><details class="design-index-group" '+(focus==="dev-combat"?"open":"")+'><summary><span>⚔</span><strong>รายละเอียดระบบต่อสู้</strong><small>'+countUnder(combat.id)+' เรื่อง</small></summary><div class="design-group-docs">'+childrenOf(combat.id).map(designDocHtml).join("")+'</div></details></section>':"";
    content.innerHTML=header+tabs+authorStripHtml(focus)+
      (focus==="dev-combat"?combatIndex:focus==="dev-game"?gameIndex:gameIndex+combatIndex)+
      (authorMode&&focus?'<div class="section-actions"><button class="button secondary" data-edit-design-section type="button">แก้หมวดนี้</button></div>':"");
    bindWorkspaceLinks();
    bindAuthorStrip();
    bindSectionCards();
    content.querySelectorAll("[data-doc-go]").forEach(b=>b.addEventListener("click",()=>navigate("entry",b.dataset.docGo)));
    const edit=content.querySelector("[data-edit-design-section]");if(edit)edit.addEventListener("click",()=>openSectionEditor(focus));
    updateTopbar(focus==="dev-combat"?"Combat Specification":"Game Design");
  }

  function renderAllTopics() {
    content.innerHTML='<header class="wiki-page-head"><h1>สารบัญ CaeLum</h1><p>ข้อมูลโลกและการพัฒนาเกมทั้งหมดในที่เดียว</p><a class="wiki-inline-link" href="#database/monsters">คลังข้อมูลมอนสเตอร์ →</a> · <a class="wiki-inline-link" href="#database/spells">คลังข้อมูลเวทมนตร์ →</a></header>'+authorStripHtml()+wikiIndexHtml();
    bindAuthorStrip();updateTopbar("สารบัญทั้งหมด");
  }

  function renderSearch(query) {
    const q=String(query).toLocaleLowerCase().trim();
    const terms=q.split(/\s+/).filter(Boolean);
    const items=[];
    function score(title,summary,body){
      const t=String(title||"").toLocaleLowerCase(),s=String(summary||"").toLocaleLowerCase(),b=String(body||"").toLocaleLowerCase();
      if(!terms.every(term=>(t+" "+s+" "+b).includes(term)))return -1;
      return (t===q?100:t.includes(q)?55:0)+terms.reduce((n,term)=>n+(t.includes(term)?16:s.includes(term)?7:1),0)+(s.includes(q)?10:0);
    }
    function add(item,body){const n=score(item.title,item.text,[item.id,body].join(" "));if(n>=0)items.push({...item,score:n});}
    visibleChapters().forEach(ch=>add({type:"chapter",id:ch.id,title:"ตอน "+ch.number+" — "+ch.title,text:ch.summary,workspace:"all",label:"นิยาย"},ch.body));
    visibleSections().forEach(s=>add({type:"section",id:s.id,title:s.readerLabel||s.name,text:s.description,workspace:sectionWorkspace(s.id),label:"หมวด"},s.importance));
    visibleEntries().forEach(e=>{
      const char=isCharacterSection(e.sectionId);
      const title=char?characterDisplayName(e):e.title;
      const secondary=char?characterEnglishName(e):"";
      const sec=sectionById(e.sectionId);
      const workspace=sectionWorkspace(e.sectionId);
      add({type:"entry",id:e.id,title:title+(secondary?" ("+secondary+")":""),text:e.summary,workspace,label:sec?(sec.readerLabel||sec.name):"บทความ"},[e.kicker,e.details,e.publicKnowledge,e.glossaryTerms,e.links].concat(authorMode?[e.storyUse,e.continuityNotes,e.openQuestions]:[]).concat(e.tags||[]).join(" "));
    });
    records.state.rows.forEach(row=>add({type:"monster",id:row.MonsterID,title:row.MonsterName+" · "+row.MonsterID,text:row.Description,workspace:"database",label:"Monster Archive"},Object.values(row).join(" ")));
    records.sources.spells.rows.forEach(row=>add({type:"spell",id:row.SpellID,title:row.SpellName+" · "+row.SpellID,text:row.Description,workspace:"database",label:"Spell Archive"},[...Object.values(row),...Object.values(records.progressionFor(row.SpellID)||{})].join(" ")));
    const counts={database:items.filter(x=>x.workspace==="database").length,all:items.length,world:items.filter(x=>x.workspace==="all").length,design:items.filter(x=>x.workspace==="design").length};
    const visible=items.filter(x=>searchScope==="all"||x.workspace===(searchScope==="world"?"all":searchScope)).sort((a,b)=>b.score-a.score||Number(b.type==="entry")-Number(a.type==="entry")||a.title.localeCompare(b.title,"th"));
    content.innerHTML='<div class="search-head"><p class="eyebrow">ค้นหา</p><h1>ผลการค้นหา “'+esc(query)+'”</h1><p>พบ '+visible.length+' รายการ · เรียงตามความเกี่ยวข้อง</p></div><div class="search-scope" aria-label="กรองผลการค้นหา">'+[["all","ทั้งหมด"],["world","โลกและเนื้อเรื่อง"],["design","ระบบเกม"],["database","ฐานข้อมูล"]].map(([id,label])=>'<button type="button" data-search-scope="'+id+'" class="'+(searchScope===id?"is-active":"")+'" aria-pressed="'+(searchScope===id)+'">'+label+' <small>'+counts[id]+'</small></button>').join("")+'</div><section class="search-results">'+
      (visible.length?visible.map(item=>'<a class="search-result" href="#'+item.type+'/'+esc(encodeURIComponent(item.id))+'"><div class="search-copy"><small class="result-path">'+(item.workspace==="design"?"ระบบเกม":item.workspace==="database"?"ฐานข้อมูล":"โลกและเนื้อเรื่อง")+' · '+esc(item.label)+'</small><h3>'+esc(item.title)+'</h3><p>'+esc(item.text||"")+'</p></div><span class="search-type" aria-hidden="true">→</span></a>').join(""):'<div class="empty-state">ยังไม่พบข้อมูลที่ตรงกับคำค้นนี้</div>')+'</section>'+(Object.values(records.sources).some(st=>st.status==="error"||(st.status==="loading"&&!st.updatedAt))?'<p class="wiki-muted">ฐานข้อมูลบางส่วนกำลังโหลดหรือเชื่อมต่อไม่สำเร็จ ผลค้นหาอาจยังไม่ครบถ้วน</p>':"");
    content.querySelectorAll("[data-search-scope]").forEach(b=>b.addEventListener("click",()=>{searchScope=b.dataset.searchScope;renderSearch(query);}));
    content.querySelectorAll(".search-result[href]").forEach(row=>row.addEventListener("click",e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();const [type,...parts]=row.getAttribute("href").slice(1).split("/");navigate(type,safeDecode(parts.join("/")));}));
    updateTopbar("ค้นหา");
  }

  function archiveRoute(){
    const r=route();
    return {key:r.type==="spell"||(r.type==="database"&&r.id==="spells")?"spells":"monsters",id:r.type==="database"?null:r.id};
  }
  function renderDatabase(){
    const {key,id}=archiveRoute(),cfg=window.CaeLumArchive.configs[key];
    window.CaeLumArchive.makeArchive(content,key,id,{copy:copyLink,error:m=>toast(m,"error")});
    if(key==="monsters"&&id!==null) renderMonsterLore(id);
    updateTopbar(id?cfg.label+" · "+id:cfg.title);
  }
  function updateDatabase(){
    const {key,id}=archiveRoute();
    window.CaeLumArchive.update(content,key,id);
    if(key==="monsters"&&id!==null) renderMonsterLore(id);
  }
  const monsterLoreFields=[
    ["Lore","ประวัติและภูมิหลัง"],["HumanOrigin","ตัวตนก่อนกลายพันธุ์"],["HumanTraits","บุคลิก จุดแข็ง และจุดด้อยเดิม"],
    ["Mutation","การกลายพันธุ์"],["Behavior","พฤติกรรม"],["Habitat","ถิ่นอาศัย"],
    ["Inspiration","แรงบันดาลใจและแนวคิดการออกแบบ"],["Intelligence","เบาะแสจาก NPC / การสำรวจ"],["Notes","ข้อมูลเพิ่มเติม"],
    ["ImageURL","URL ภาพโปรไฟล์"],["ConceptArtURL","URL ภาพ Concept Art"]
  ];
  function monsterLore(id,source=db){
    return Object.prototype.hasOwnProperty.call(source.monsterProfiles||{},id)?source.monsterProfiles[id]||{}:{};
  }
  function monsterImageURL(value){
    try{const url=new URL(value,location.href);return value&&url.protocol==="https:"?url.href:"";}catch{return "";}
  }
  function renderMonsterLore(id){
    const panel=content.querySelector(".archive-profile-body");
    if(!panel||records.state.source!==records.state.schema.defaultSource)return;
    const row=records.state.rows.find(r=>r.MonsterID===id);
    if(!row)return;
    const lore=monsterLore(id);
    const section=document.createElement("section");
    section.className="archive-profile-section";
    section.innerHTML='<h2>เรื่องราวและการออกแบบ</h2><p class="wiki-muted">ข้อมูลจาก CaeLum World Bible · เชื่อมด้วย MonsterID</p>';
    let count=0;
    for(const [key,label] of monsterLoreFields){
      const value=lore[key];
      if(typeof value!=="string"||!value.trim())continue;
      if(key.endsWith("URL")){
        const url=monsterImageURL(value);if(!url)continue;
        if(key==="ImageURL"){
          const art=content.querySelector(".archive-profile-header .archive-art");
          if(art){const img=document.createElement("img");img.src=url;img.alt=row.MonsterName;img.addEventListener("error",()=>img.remove(),{once:true});art.querySelectorAll("img").forEach(x=>x.remove());art.append(img);}
        }else{
          const heading=document.createElement("h3");heading.textContent=label;section.append(heading);
          const img=document.createElement("img");img.src=url;img.alt="Concept Art: "+row.MonsterName;img.loading="lazy";img.style.maxWidth="100%";img.style.height="auto";img.addEventListener("error",()=>img.remove(),{once:true});section.append(img);
        }
      }else{
        const heading=document.createElement("h3");heading.textContent=label;section.append(heading);
        const p=document.createElement("p");p.className="wiki-record-description";p.style.whiteSpace="pre-wrap";p.textContent=value;section.append(p);
      }
      count++;
    }
    if(!count){const p=document.createElement("p");p.className="wiki-muted";p.textContent="ยังไม่มีข้อมูลเรื่องราวและการออกแบบ";section.append(p);}
    if(authorMode){
      const button=document.createElement("button");button.className="button primary";button.type="button";button.textContent="แก้ไขโปรไฟล์มอนสเตอร์";button.onclick=()=>openMonsterLoreEditor(id,row.MonsterName);section.append(button);
    }
    panel.append(section);
  }
  function openMonsterLoreEditor(id,name){
    if(!authorMode||!adminToken)return;
    if(document.getElementById("monsterLoreEditor"))return;
    const original=JSON.stringify(monsterLore(id));
    const dialog=document.createElement("dialog");dialog.id="monsterLoreEditor";
    dialog.className=editorModal.className;
    dialog.innerHTML='<form class="modal-card" method="dialog"><header class="modal-header"><div><span class="modal-kicker">MONSTER PROFILE</span><h2>แก้ไข '+esc(name)+' · '+esc(id)+'</h2></div><button class="icon-button" type="button" data-cancel>×</button></header><div class="modal-body form-grid"><p class="wiki-muted span-2">ค่าสถานะ จุดอ่อน และความต้านทานแก้ไขใน Google Sheets เท่านั้น ข้อมูลที่บันทึกที่นี่จะอยู่ใน GitHub สาธารณะ ห้ามใส่ข้อมูลลับหรือสปอยล์ที่ยังไม่พร้อมเผยแพร่</p>'+monsterLoreFields.map(([key,label])=>'<label class="field span-2"><span>'+esc(label)+'</span>'+(key.endsWith("URL")?'<input type="url" name="'+key+'" placeholder="https://…">':'<textarea name="'+key+'" rows="4"></textarea>')+'</label>').join("")+'</div><footer class="modal-footer"><p role="status" class="wiki-muted" data-status></p><div class="button-row"><button class="button secondary" type="button" data-cancel>ยกเลิก</button><button class="button primary" type="submit">บันทึกลง GitHub</button></div></footer></form>';
    const form=dialog.querySelector("form"),status=dialog.querySelector("[data-status]"),save=form.querySelector('[type="submit"]');
    for(const [key] of monsterLoreFields)form.elements.namedItem(key).value=monsterLore(id)[key]||"";
    let busy=false;
    dialog.querySelectorAll("[data-cancel]").forEach(b=>b.onclick=()=>{if(!busy)dialog.close();});
    dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    dialog.addEventListener("close",()=>dialog.remove(),{once:true});
    form.onsubmit=async e=>{
      e.preventDefault();if(busy)return;
      const next={...monsterLore(id)};
      for(const [key] of monsterLoreFields){const value=form.elements.namedItem(key).value.trim();if(key.endsWith("URL")&&value&&!/^https:\/\//i.test(value)){status.textContent="URL รูปภาพต้องขึ้นต้นด้วย https://";return;}next[key]=value;}
      busy=true;save.disabled=true;status.textContent="กำลังบันทึกและตรวจสอบ GitHub…";
      try{await saveMonsterLore(id,next,original);dialog.close();renderAll();toast("บันทึกโปรไฟล์ลง GitHub แล้ว","success");}
      catch(error){status.textContent=error.message;}
      finally{busy=false;save.disabled=false;}
    };
    document.body.append(dialog);dialog.showModal();
  }
  async function saveMonsterLore(id,next,original){
    if(!authorMode||!adminToken)throw new Error("ต้องเข้า Author Mode ก่อน");
    if(!/^M[0-9]+$/.test(id))throw new Error("MonsterID ไม่ถูกต้อง");
    const remote=await githubFile();
    const remoteDb=normalizeDb(JSON.parse(base64ToUtf8(remote.content.replace(/\n/g,""))));
    if(JSON.stringify(monsterLore(id,remoteDb))!==original)throw new Error("โปรไฟล์นี้ถูกแก้ไขจากที่อื่น กรุณาคัดลอกข้อความและโหลดข้อมูลล่าสุดก่อนบันทึก");
    next.updatedAt=new Date().toISOString();
    remoteDb.monsterProfiles[id]=next;
    remoteDb.version=(Number(remoteDb.version)||1)+1;
    remoteDb.project.updatedAt=next.updatedAt;
    const response=await fetch("https://api.github.com/repos/"+CONFIG.owner+"/"+CONFIG.repo+"/contents/"+CONFIG.dataPath,{
      method:"PUT",headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+adminToken,"X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},
      body:JSON.stringify({message:"Update monster profile "+id,content:utf8ToBase64(JSON.stringify(remoteDb,null,2)),sha:remote.sha,branch:CONFIG.branch})
    });
    if(!response.ok)throw new Error("GitHub บันทึกไม่สำเร็จ (HTTP "+response.status+") กรุณาตรวจสิทธิ์หรือโหลดข้อมูลล่าสุด");
    const verified=await githubFile(),verifiedDb=normalizeDb(JSON.parse(base64ToUtf8(verified.content.replace(/\n/g,""))));
    if(JSON.stringify(monsterLore(id,verifiedDb))!==JSON.stringify(next))throw new Error("ตรวจสอบข้อมูลหลังบันทึกไม่ตรง กรุณาโหลดล่าสุด");
    db=verifiedDb;remoteSha=verified.sha;updateVersion();
  }
  function renderSources(){
    const links=Object.values(records.sources).map(st=>'<li><a class="wiki-inline-link" href="'+esc(st.source)+'" target="_blank" rel="noopener noreferrer">'+esc(st.schema.label)+' · CSV ↗</a></li>').join("");
    content.innerHTML='<header class="wiki-page-head"><h1>แหล่งข้อมูลและการอ้างอิง</h1><p>CaeLum Wiki รวบรวมข้อมูลโลกและระบบเกม โดยเชื่อมโยงกับแหล่งต้นฉบับที่ทีมใช้ร่วมกัน</p></header><section class="wiki-record-panel"><h2>World Bible และ Game Design</h2><p>เวอร์ชันข้อมูล '+esc(db.version)+' · JSON ต้นฉบับสำหรับงานพัฒนาและการวิเคราะห์ด้วย AI</p><a class="wiki-inline-link" href="data/world.json" target="_blank" rel="noopener">เปิด world.json ↗</a><p class="wiki-muted">ไฟล์ต้นฉบับอยู่ใน repository สาธารณะ จึงอาจมีข้อมูลผู้แต่งและสปอยล์ การซ่อนในหน้า Wiki ไม่ใช่การควบคุมสิทธิ์เข้าถึงไฟล์</p></section><section class="wiki-record-panel"><h2>ฐานข้อมูลเกม</h2><p>ข้อมูลจาก Google Sheets ที่ทีมเผยแพร่แบบ CSV โดยเชื่อม Spell Database กับ Spell Progression ด้วย SpellID ข้อมูลทั้งหมดแสดงตามต้นฉบับโดยไม่เขียนทับชีต</p><ul>'+links+'</ul><a class="wiki-inline-link" href="#database/monsters">Monster Archive</a> · <a class="wiki-inline-link" href="#database/spells">Spell Archive</a></section><section class="wiki-record-panel"><h2>สำหรับทีมพัฒนาและ AI</h2><p>ใช้ลิงก์บทความเพื่ออ้างอิงหัวข้อเฉพาะ หรือใช้ลิงก์ต้นฉบับเมื่อต้องการวิเคราะห์ข้อมูลร่วมกัน ตรวจสอบสถานะ Canon / Draft ก่อนนำข้อมูลไปใช้</p><button class="button secondary" id="copyDataLinks" type="button">คัดลอกลิงก์ต้นฉบับทั้งหมด</button></section>';
    $("copyDataLinks").onclick=()=>copyLink(["CaeLum Wiki: "+new URL("#home",location.href).href,"World Bible / Game Design JSON: "+new URL("data/world.json",location.href).href,...Object.values(records.sources).map(st=>st.schema.label+" CSV: "+st.source),"ตรวจสถานะ Canon/Draft และอย่าตีความข้อมูลที่ยังไม่กำหนดเป็นข้อยืนยัน"].join("\n"));
    updateTopbar("แหล่งข้อมูลและการอ้างอิง");
  }
  function renderPage() {
    if(searchQuery.trim()) return renderSearch(searchQuery.trim());
    const r=route();
    if(r.type==="search"){syncSearchInputs(r.id);return renderSearch(r.id);}
    if(["database","monster","spell"].includes(r.type))return renderDatabase();
    if(r.type==="sources")return renderSources();
    if(r.type==="home") return renderHome();
    if(r.type==="novel") return renderNovelHome();
    if(r.type==="chapter") return renderChapter(r.id);
    if(r.type==="all") return renderAllTopics();
    if(r.type==="design") return renderDesign();
    if(r.type==="section") return renderSection(r.id);
    if(r.type==="entry") return renderEntry(r.id);
    renderHome();
  }

  function renderAll() {
    renderNav();
    renderPage();
    setModeUi();
    document.title=($("topbarContext").textContent||"หน้าหลัก")+" · CaeLum Wiki";
  }

  async function loadPublicData() {
    const response=await fetch(CONFIG.rawDataUrl+"?v="+Date.now(),{cache:"no-store"});
    if(!response.ok) throw new Error("โหลดข้อมูล CaeLum ไม่สำเร็จ");
    db=normalizeDb(await response.json());
    updateVersion();
  }

  async function verifyToken(token) {
    const response=await fetch("https://api.github.com/user",{headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28"}});
    if(!response.ok) throw new Error("Token ใช้งานไม่ได้หรือหมดอายุ");
    const user=await response.json();
    if(user.login!==CONFIG.owner) throw new Error("Author Mode อนุญาตเฉพาะเจ้าของ CaeLum");
    return user;
  }

  function utf8ToBase64(text) {
    const bytes=new TextEncoder().encode(text);
    let binary="";
    for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
    return btoa(binary);
  }

  function base64ToUtf8(value) {
    const binary=atob(value);
    return new TextDecoder().decode(Uint8Array.from(binary,ch=>ch.charCodeAt(0)));
  }

  async function githubFile() {
    const response=await fetch("https://api.github.com/repos/"+CONFIG.owner+"/"+CONFIG.repo+"/contents/"+CONFIG.dataPath+"?ref="+encodeURIComponent(CONFIG.branch)+"&t="+Date.now(),{cache:"no-store",headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+adminToken,"X-GitHub-Api-Version":"2022-11-28"}});
    if(!response.ok) throw new Error("อ่านข้อมูลล่าสุดจาก GitHub ไม่สำเร็จ");
    return response.json();
  }

  async function loadLatestFromGitHub() {
    const file=await githubFile();
    remoteSha=file.sha;
    db=normalizeDb(JSON.parse(base64ToUtf8(file.content.replace(/\n/g,""))));
    updateVersion();
  }

  async function saveDatabase(message) {
    if(!authorMode || !adminToken) throw new Error("ต้องเข้า Author Mode ก่อน");
    const remote=await githubFile();
    const remoteDb=normalizeDb(JSON.parse(base64ToUtf8(remote.content.replace(/\n/g,""))));
    if(Number(remoteDb.version||0)>Number(db.version||0)) throw new Error("ข้อมูลบน GitHub ใหม่กว่า กรุณารีเฟรชก่อนบันทึก");
    remoteSha=remote.sha;
    db.version=(Number(db.version)||1)+1;
    db.project.updatedAt=new Date().toISOString();
    if(db.novel) db.novel.updatedAt=new Date().toISOString();
    const response=await fetch("https://api.github.com/repos/"+CONFIG.owner+"/"+CONFIG.repo+"/contents/"+CONFIG.dataPath,{method:"PUT",headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+adminToken,"X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},body:JSON.stringify({message:message||"Update CaeLum",content:utf8ToBase64(JSON.stringify(db,null,2)),sha:remoteSha,branch:CONFIG.branch})});
    if(!response.ok) {
      let detail="";
      try{detail=(await response.json()).message||"";}catch{}
      throw new Error("GitHub บันทึกไม่สำเร็จ"+(detail?": "+detail:""));
    }
    const result=await response.json();
    remoteSha=result.content && result.content.sha ? result.content.sha : "";
    updateVersion();
  }

  async function saveEntryMerged(next,message) {
    let lastError=null;
    for(let attempt=0;attempt<2;attempt++) {
      const remote=await githubFile();
      const remoteDb=normalizeDb(JSON.parse(base64ToUtf8(remote.content.replace(/\n/g,""))));
      if(next.featured) remoteDb.entries.forEach(e=>{if(e.sectionId===next.sectionId&&e.id!==next.id)e.featured=false;});
      const index=remoteDb.entries.findIndex(e=>e.id===next.id);
      if(index>=0) remoteDb.entries[index]=next; else remoteDb.entries.push(next);
      remoteDb.version=(Number(remoteDb.version)||1)+1;
      remoteDb.project.updatedAt=new Date().toISOString();
      if(remoteDb.novel) remoteDb.novel.updatedAt=new Date().toISOString();

      const response=await fetch("https://api.github.com/repos/"+CONFIG.owner+"/"+CONFIG.repo+"/contents/"+CONFIG.dataPath,{
        method:"PUT",
        headers:{"Accept":"application/vnd.github+json","Authorization":"Bearer "+adminToken,"X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},
        body:JSON.stringify({message:message||"Update CaeLum entry",content:utf8ToBase64(JSON.stringify(remoteDb,null,2)),sha:remote.sha,branch:CONFIG.branch})
      });

      if(response.status===409 && attempt===0) {
        lastError=new Error("ข้อมูลเปลี่ยนพร้อมกัน กำลังลองบันทึกกับไฟล์ล่าสุดอีกครั้ง");
        continue;
      }
      if(!response.ok) {
        let detail="";
        try{detail=(await response.json()).message||"";}catch{}
        throw new Error("GitHub บันทึกไม่สำเร็จ"+(detail?": "+detail:""));
      }

      const result=await response.json();
      remoteSha=result.content && result.content.sha ? result.content.sha : "";

      const verified=await githubFile();
      const verifiedDb=normalizeDb(JSON.parse(base64ToUtf8(verified.content.replace(/\n/g,""))));
      const saved=verifiedDb.entries.find(e=>e.id===next.id);
      if(!saved || saved.updatedAt!==next.updatedAt) throw new Error("GitHub รับไฟล์แล้วแต่ตรวจสอบข้อมูลที่บันทึกกลับมาไม่ตรง กรุณาลองอีกครั้ง");

      db=verifiedDb;
      remoteSha=verified.sha;
      updateVersion();
      return saved;
    }
    throw lastError||new Error("บันทึกไม่สำเร็จ");
  }

  async function enterAuthorMode() {
    const token=$("tokenInput").value.trim();
    if(!token) return toast("ใส่ GitHub Token ก่อน","error");
    const btn=$("loginButton");
    setBusy(btn,true,"กำลังตรวจสอบ…");
    try{
      await verifyToken(token);
      adminToken=token;
      sessionStorage.setItem("caelum_admin_token",token);
      authorMode=true;
      await loadLatestFromGitHub();
      adminModal.close();
      $("tokenInput").value="";
      renderAll();
      toast("Author Mode พร้อมใช้งาน","success");
    }catch(error){toast(error.message||"เข้าสู่ระบบไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  async function restoreSession() {
    if(!adminToken) return;
    try{
      await verifyToken(adminToken);
      authorMode=true;
      await loadLatestFromGitHub();
      renderAll();
    }catch{
      authorMode=false; adminToken=""; sessionStorage.removeItem("caelum_admin_token"); setModeUi();
    }
  }

  function logoutAuthor() {
    authorMode=false; adminToken=""; remoteSha="";
    sessionStorage.removeItem("caelum_admin_token");
    loadPublicData().then(renderAll);
    toast("กลับสู่ Reader Mode");
  }

  function setModeUi() {
    $("modeBadge").textContent=authorMode?"Author":"Reader";
    $("modeBadge").classList.toggle("author",authorMode);
    $("modeBadge").hidden=!authorMode;
    document.body.classList.toggle("author-mode",authorMode);
    $("adminButton").classList.toggle("active",authorMode);
    $("adminButton").querySelector("strong").textContent=authorMode?"Author Mode ✓":"สำหรับผู้ดูแล";
    const helper=$("adminButton").querySelector("small");
    if(helper) helper.textContent=authorMode?"กำลังแก้ไขข้อมูลหลังบ้าน":"เข้าสู่โหมดแก้ไข";
  }

  function sectionOptions(selectedId,excludeId,includeRoot) {
    let html=includeRoot?'<option value="">— หมวดหลัก —</option>':"";
    function walk(parent,depth){
      db.sections.filter(s=>(s.parentId||null)===(parent||null)).sort((a,b)=>(a.sort||0)-(b.sort||0)).forEach(s=>{
        if(s.id===excludeId) return;
        html+='<option value="'+esc(s.id)+'"'+(s.id===selectedId?' selected':'')+'>'+("— ".repeat(depth))+esc(s.name)+'</option>';
        walk(s.id,depth+1);
      });
    }
    walk(null,0);
    return html;
  }

  function hiddenSectionInPath(sectionId) {
    let current=sectionById(sectionId);
    const seen=new Set();
    while(current && !seen.has(current.id)) {
      if(current.visibility==="author-only") return current;
      seen.add(current.id);
      current=current.parentId ? sectionById(current.parentId) : null;
    }
    return null;
  }

  function updateEntryVisibilityHint() {
    const hint=$("entryVisibilityHint");
    if(!hint) return;
    const sectionId=$("entrySection").value;
    const hidden=hiddenSectionInPath(sectionId);
    const publicSelected=$("entryVisibility").value==="public";
    hint.classList.toggle("warning",Boolean(publicSelected && hidden));
    hint.textContent=publicSelected && hidden
      ? 'หมวด “' + (hidden.readerLabel || hidden.name) + '” เป็น Author Only — รายการนี้จะไม่แสดงในหน้า Public'
      : 'Public จะแสดงได้เมื่อหมวดที่เลือกและหมวดแม่เป็น Public ด้วย';
  }

  function isCharacterSection(sectionId) {
    let current=sectionById(sectionId);
    const seen=new Set();
    while(current && !seen.has(current.id)) {
      if(current.id==="characters") return true;
      seen.add(current.id);
      current=current.parentId ? sectionById(current.parentId) : null;
    }
    return false;
  }

  function setEntryEditorTab(tab) {
    const isCharacter=isCharacterSection($("entrySection").value);
    if(tab==="character" && !isCharacter) tab="basic";
    currentEntryTab=tab;
    document.querySelectorAll("[data-entry-tab]").forEach(btn=>{
      const active=btn.dataset.entryTab===tab;
      btn.classList.toggle("active",active);
      btn.setAttribute("aria-selected",active?"true":"false");
    });
    document.querySelectorAll("[data-entry-pane]").forEach(pane=>{
      const active=pane.dataset.entryPane===tab;
      pane.classList.toggle("active",active);
      pane.hidden=!active;
    });
  }

  function setCharacterEditorVisibility(sectionId) {
    const isCharacter=isCharacterSection(sectionId);
    const tab=$("characterTabButton");
    if(tab) tab.hidden=!isCharacter;
    if(!isCharacter && currentEntryTab==="character") setEntryEditorTab("basic");
  }

  function setEntrySaveFeedback(kind,text) {
    const state=$("entryEditorSaveState");
    if(!state) return;
    state.dataset.state=kind||"neutral";
    state.textContent=text||"";
  }

  function updateEntrySaveState() {
    const section=sectionById($("entrySection").value);
    const visibility=$("entryVisibility").value==="public" ? "Public" : "Author Only";
    const type=isCharacterSection($("entrySection").value) ? "ตัวละคร" : "ข้อมูลโลก";
    setEntrySaveFeedback("neutral",(section ? (section.readerLabel || section.name) : "ยังไม่เลือกหมวด") + " · " + type + " · " + visibility);
  }

  function markEntryDirty() {
    if(!editorModal.open) return;
    setEntrySaveFeedback("dirty","มีการแก้ไขที่ยังไม่ได้บันทึก");
  }

  function fillCharacterFields(entry) {
    const c=(entry && entry.character) || {};
    $("characterThaiName").value=c.thaiName||"";
    $("characterGender").value=c.gender||"";
    $("characterAge").value=c.age||"";
    $("characterOrigin").value=c.origin||"";
    $("characterAffiliation").value=c.affiliation||"";
    $("characterHandedness").value=c.handedness||"";
    $("characterRole").value=c.role||"";
    $("characterPortrait").value=c.portrait||"";
    $("characterAppearance").value=c.appearance||"";
    $("characterPersonality").value=c.personality||"";
    $("characterHobbies").value=c.hobbies||"";
    $("characterHabits").value=c.habits||"";
    $("characterFavoriteMusic").value=c.favoriteMusic||"";
    $("characterFavoriteFood").value=c.favoriteFood||"";
    $("characterLikes").value=c.likes||"";
    $("characterDislikes").value=c.dislikes||"";
    $("characterBackground").value=c.background||"";
    $("characterAbilities").value=c.abilities||"";
    $("characterRelationships").value=c.relationships||"";
    $("characterFirstAppearance").value=c.firstAppearance||"";
  }

  function readCharacterFields() {
    return {
      thaiName:$("characterThaiName").value.trim(),
      gender:$("characterGender").value.trim(),
      age:$("characterAge").value.trim(),
      origin:$("characterOrigin").value.trim(),
      affiliation:$("characterAffiliation").value.trim(),
      handedness:$("characterHandedness").value.trim(),
      role:$("characterRole").value.trim(),
      portrait:$("characterPortrait").value.trim(),
      appearance:$("characterAppearance").value.trim(),
      personality:$("characterPersonality").value.trim(),
      hobbies:$("characterHobbies").value.trim(),
      habits:$("characterHabits").value.trim(),
      favoriteMusic:$("characterFavoriteMusic").value.trim(),
      favoriteFood:$("characterFavoriteFood").value.trim(),
      likes:$("characterLikes").value.trim(),
      dislikes:$("characterDislikes").value.trim(),
      background:$("characterBackground").value.trim(),
      abilities:$("characterAbilities").value.trim(),
      relationships:$("characterRelationships").value.trim(),
      firstAppearance:$("characterFirstAppearance").value.trim()
    };
  }

  function openEntryEditor(id,defaultSectionId) {
    if(!authorMode) return;
    editingEntryId=id||null;
    const entry=id?entryById(id):null;
    $("editorHeading").textContent=entry?"แก้ไขข้อมูล":"เพิ่มข้อมูล";
    $("entryTitle").value=entry?entry.title:"";
    $("entrySection").innerHTML=sectionOptions(entry?entry.sectionId:(defaultSectionId||((db.sections[0]||{}).id||"")),null,false);
    $("entryStatus").value=entry?entry.status:"draft";
    $("entryVisibility").value=entry?entry.visibility:"public";
    $("entryTags").value=entry?(entry.tags||[]).join(", "):"";
    $("entryFeatured").checked=Boolean(entry&&entry.featured);
    $("entryKicker").value=entry?entry.kicker||"":"";
    $("entrySummary").value=entry?entry.summary||"":"";
    $("entryDetails").value=entry?entry.details||"":"";
    $("entryPublicKnowledge").value=entry?entry.publicKnowledge||"":"";
    $("entryStoryUse").value=entry?entry.storyUse||"":"";
    $("entryContinuity").value=entry?entry.continuityNotes||"":"";
    $("entryLinks").value=entry?(entry.links||[]).join(", "):"";
    $("entryQuestions").value=entry?entry.openQuestions||"":"";
    fillCharacterFields(entry);
    setCharacterEditorVisibility($("entrySection").value);
    updateEntryVisibilityHint();
    updateEntrySaveState();
    setEntryEditorTab("basic");
    $("deleteEntryButton").style.visibility=entry?"visible":"hidden";
    editorModal.showModal();
  }

  async function saveEntry() {
    const title=$("entryTitle").value.trim(), sectionId=$("entrySection").value;
    if(!title) return toast("ใส่ชื่อหัวข้อก่อน","error");
    if(!sectionId) return toast("เลือกหมวดก่อน","error");
    const existing=editingEntryId?entryById(editingEntryId):null;
    const hiddenParent=$("entryVisibility").value==="public" ? hiddenSectionInPath(sectionId) : null;
    if(hiddenParent) return toast('รายการตั้งเป็น Public แต่หมวด “' + (hiddenParent.readerLabel || hiddenParent.name) + '” ยังเป็น Author Only กรุณาย้ายรายการหรือเปิดหมวดก่อน',"error");

    const next=Object.assign({},existing||{},{
      id:editingEntryId||uid("entry"),sectionId:sectionId,title:title,visibility:$("entryVisibility").value,status:$("entryStatus").value,
      tags:$("entryTags").value.split(",").map(x=>x.trim()).filter(Boolean),featured:$("entryFeatured").checked,kicker:$("entryKicker").value.trim(),
      summary:$("entrySummary").value.trim(),details:$("entryDetails").value.trim(),publicKnowledge:$("entryPublicKnowledge").value.trim(),
      storyUse:$("entryStoryUse").value.trim(),continuityNotes:$("entryContinuity").value.trim(),links:$("entryLinks").value.split(",").map(x=>x.trim()).filter(Boolean),
      openQuestions:$("entryQuestions").value.trim(),updatedAt:new Date().toISOString()
    });
    if(isCharacterSection(sectionId)) next.character=readCharacterFields();
    else if(next.character) delete next.character;

    const btn=$("saveEntryButton");
    setBusy(btn,true,"กำลังบันทึก…");
    setEntrySaveFeedback("saving","กำลังบันทึกและตรวจสอบกับ GitHub…");
    try{
      const saved=await saveEntryMerged(next,(existing?"Update entry: ":"Add entry: ")+title);
      setEntrySaveFeedback("saved","บันทึกขึ้น GitHub แล้ว · World v"+db.version);
      editorModal.close();
      editingEntryId=null;
      navigate("entry",saved.id);
      renderAll();
      toast("บันทึกขึ้น GitHub แล้ว · World v"+db.version,"success");
    }catch(error){
      setEntrySaveFeedback("error","บันทึกไม่สำเร็จ — "+(error.message||"เกิดข้อผิดพลาด"));
      toast(error.message||"บันทึกไม่สำเร็จ","error");
    }finally{
      setBusy(btn,false);
    }
  }

  async function deleteEntry() {
    const entry=entryById(editingEntryId);
    if(!entry||!confirm('ลบ "'+entry.title+'" ?')) return;
    const backup=JSON.parse(JSON.stringify(db));
    db.entries=db.entries.filter(e=>e.id!==entry.id);
    const btn=$("deleteEntryButton");setBusy(btn,true,"กำลังลบ…");
    try{await saveDatabase("Delete entry: "+entry.title);editorModal.close();editingEntryId=null;navigate("section",entry.sectionId);toast("ลบข้อมูลแล้ว","success");}
    catch(error){db=backup;toast(error.message||"ลบไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  function openSectionEditor(id,parentId) {
    if(!authorMode) return;
    editingSectionId=id||null;
    const s=id?sectionById(id):null;
    $("sectionHeading").textContent=s?"แก้ไขหมวด":"เพิ่มหมวด";
    $("sectionName").value=s?s.name:"";
    $("sectionParent").innerHTML=sectionOptions(s?s.parentId:(parentId||""),id||null,true);
    $("sectionGroup").value=s?s.group||"other":"other";
    $("sectionIcon").value=s?s.icon||"":"";
    $("sectionVisibility").value=s?s.visibility||"public":"public";
    $("sectionSort").value=s?Number(s.sort||100):100;
    $("sectionImageKey").value=s?s.imageKey||"bangkokNight":"bangkokNight";
    $("sectionDescription").value=s?s.description||"":"";
    $("sectionImportance").value=s?s.importance||"":"";
    $("deleteSectionButton").style.visibility=s?"visible":"hidden";
    sectionModal.showModal();
  }

  async function saveSection() {
    const name=$("sectionName").value.trim();
    if(!name) return toast("ใส่ชื่อหมวดก่อน","error");
    const existing=editingSectionId?sectionById(editingSectionId):null;
    const next=Object.assign({},existing||{},{
      id:editingSectionId||uid("section"),name:name,parentId:$("sectionParent").value||null,group:$("sectionGroup").value,icon:$("sectionIcon").value.trim()||"·",
      visibility:$("sectionVisibility").value,sort:Number($("sectionSort").value)||100,imageKey:$("sectionImageKey").value,description:$("sectionDescription").value.trim(),
      importance:$("sectionImportance").value.trim(),updatedAt:new Date().toISOString()
    });
    const backup=JSON.parse(JSON.stringify(db));
    const i=db.sections.findIndex(s=>s.id===next.id);
    if(i>=0) db.sections[i]=next; else db.sections.push(next);
    const btn=$("saveSectionButton");setBusy(btn,true,"กำลังบันทึก…");
    try{await saveDatabase((existing?"Update section: ":"Add section: ")+name);sectionModal.close();editingSectionId=null;navigate("section",next.id);renderAll();toast("บันทึกหมวดแล้ว","success");}
    catch(error){db=backup;toast(error.message||"บันทึกหมวดไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  async function deleteSection() {
    const s=sectionById(editingSectionId);
    if(!s) return;
    if(db.sections.some(x=>x.parentId===s.id)||db.entries.some(e=>e.sectionId===s.id)) return toast("ย้ายหรือลบข้อมูลภายในหมวดก่อน","error");
    if(!confirm('ลบหมวด "'+s.name+'" ?')) return;
    const backup=JSON.parse(JSON.stringify(db));
    db.sections=db.sections.filter(x=>x.id!==s.id);
    const btn=$("deleteSectionButton");setBusy(btn,true,"กำลังลบ…");
    try{await saveDatabase("Delete section: "+s.name);sectionModal.close();editingSectionId=null;navigate("all");toast("ลบหมวดแล้ว","success");}
    catch(error){db=backup;toast(error.message||"ลบหมวดไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  function ensureChapterEditor() {
    let dialog=$("chapterEditorModal");
    if(dialog) return dialog;
    dialog=document.createElement("dialog");
    dialog.id="chapterEditorModal";
    dialog.className="modal wide chapter-editor-modal";
    dialog.innerHTML='<form method="dialog" class="modal-card" onsubmit="return false;"><header class="modal-header"><div><span class="modal-kicker">NOVEL CHAPTER</span><h2 id="chapterEditorHeading">แก้ไขตอน</h2></div><button class="icon-button" data-chapter-close type="button">×</button></header><div class="modal-body form-grid"><label class="field"><span>ตอนที่</span><input id="chapterNumber" type="number" min="1"></label><label class="field"><span>สถานะ</span><select id="chapterStatus"><option value="published">Published — เปิดอ่าน</option><option value="draft">Draft — หลังบ้าน</option></select></label><label class="field span-2"><span>ชื่อตอน</span><input id="chapterTitle"></label><label class="field span-2"><span>คำโปรยใต้ชื่อตอน</span><input id="chapterSubtitle"></label><label class="field span-2"><span>สรุปตอน</span><textarea id="chapterSummary" rows="3"></textarea></label><label class="field span-2"><span>เนื้อหานิยาย</span><textarea id="chapterBody" rows="24" class="chapter-body-editor"></textarea><small>เว้นบรรทัดเพื่อขึ้นย่อหน้าใหม่ และใช้ --- เป็นจุดแบ่งฉาก</small></label></div><footer class="modal-footer split"><button class="button danger" id="deleteChapterButton" type="button">ลบตอน</button><div class="button-row"><button class="button secondary" data-chapter-close type="button">ยกเลิก</button><button class="button primary" id="saveChapterButton" type="button">บันทึกลง GitHub</button></div></footer></form>';
    document.body.appendChild(dialog);
    dialog.querySelectorAll("[data-chapter-close]").forEach(btn=>btn.addEventListener("click",()=>dialog.close()));
    $("saveChapterButton").addEventListener("click",saveChapter);
    $("deleteChapterButton").addEventListener("click",deleteChapter);
    return dialog;
  }

  function openChapterEditor(id) {
    if(!authorMode) return;
    editingChapterId=id||null;
    const ch=id?chapterById(id):null;
    const dialog=ensureChapterEditor();
    $("chapterEditorHeading").textContent=ch?"แก้ไขตอนนิยาย":"เพิ่มตอนนิยาย";
    $("chapterNumber").value=ch?ch.number:(db.novel.chapters.length+1);
    $("chapterStatus").value=ch?ch.status:"draft";
    $("chapterTitle").value=ch?ch.title:"";
    $("chapterSubtitle").value=ch?ch.subtitle||"":"";
    $("chapterSummary").value=ch?ch.summary||"":"";
    $("chapterBody").value=ch?ch.body||"":"";
    $("deleteChapterButton").style.visibility=ch?"visible":"hidden";
    dialog.showModal();
  }

  async function saveChapter() {
    const title=$("chapterTitle").value.trim(), body=$("chapterBody").value.trim();
    if(!title) return toast("ใส่ชื่อตอนก่อน","error");
    if(!body) return toast("ใส่เนื้อหาตอนก่อน","error");
    const existing=editingChapterId?chapterById(editingChapterId):null;
    const number=Math.max(1,Number($("chapterNumber").value)||1);
    const status=$("chapterStatus").value;
    const next=Object.assign({},existing||{},{
      id:editingChapterId||("chapter-"+number+"-"+Date.now()),number:number,title:title,subtitle:$("chapterSubtitle").value.trim(),status:status,
      visibility:status==="published"?"public":"author-only",summary:$("chapterSummary").value.trim(),body:body,
      publishedAt:(existing&&existing.publishedAt)||(status==="published"?new Date().toISOString():""),updatedAt:new Date().toISOString()
    });
    const backup=JSON.parse(JSON.stringify(db));
    const i=db.novel.chapters.findIndex(ch=>ch.id===next.id);
    if(i>=0) db.novel.chapters[i]=next; else db.novel.chapters.push(next);
    const btn=$("saveChapterButton");setBusy(btn,true,"กำลังบันทึก…");
    try{await saveDatabase((existing?"Update novel chapter: ":"Add novel chapter: ")+title);$("chapterEditorModal").close();editingChapterId=null;navigate("chapter",next.id);renderAll();toast("บันทึกตอนนิยายแล้ว","success");}
    catch(error){db=backup;toast(error.message||"บันทึกตอนนิยายไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  async function deleteChapter() {
    const ch=chapterById(editingChapterId);
    if(!ch||!confirm('ลบตอน "'+ch.title+'" ?')) return;
    const backup=JSON.parse(JSON.stringify(db));
    db.novel.chapters=db.novel.chapters.filter(x=>x.id!==ch.id);
    const btn=$("deleteChapterButton");setBusy(btn,true,"กำลังลบ…");
    try{await saveDatabase("Delete novel chapter: "+ch.title);$("chapterEditorModal").close();editingChapterId=null;navigate("novel");toast("ลบตอนแล้ว","success");}
    catch(error){db=backup;toast(error.message||"ลบตอนไม่สำเร็จ","error");}
    finally{setBusy(btn,false);}
  }

  function exportBackup() {
    const blob=new Blob([JSON.stringify(db,null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;a.download="caelum-world-v"+db.version+".json";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  function syncSearchInputs(value) {
    searchInput.value=value;
    sidebarSearch.value=value;
  }

  function onSearch(value) {
    if(!value.trim()&&route().type==="search"){navigate("all");return;}
    searchQuery=value;
    searchScope="all";
    syncSearchInputs(value);
    renderPage();
  }

  function themeUi(){const dark=document.documentElement.dataset.theme==="dark";$("themeButton").textContent=dark?"☀":"☾";$("themeButton").setAttribute("aria-label",dark?"เปลี่ยนเป็นธีมสว่าง":"เปลี่ยนเป็นธีมมืด");}
  themeUi();
  $("themeButton").onclick=()=>{const next=document.documentElement.dataset.theme==="dark"?"light":"dark";document.documentElement.dataset.theme=next;try{localStorage.setItem("caelum_theme",next)}catch{}themeUi();};
  async function copyLink(value){try{await navigator.clipboard.writeText(value);toast("คัดลอกลิงก์แล้ว","success");}catch{window.prompt("คัดลอกลิงก์",value);}}
  $("sharePageButton").onclick=()=>{const url=new URL(location.href);if(searchQuery.trim())url.hash="search/"+encodeURIComponent(searchQuery.trim());else if(!url.hash)url.hash="home";if(route().type==="monster"||(route().type==="database"&&route().id==="monsters"))url.searchParams.set("source",records.state.source);copyLink(url.href);};
  records.subscribe(()=>{const r=route();if(searchQuery||r.type==="search"){renderPage();return;}if(["database","monster","spell"].includes(r.type))updateDatabase();});
  setInterval(()=>{if(!document.hidden)records.refresh()},60000);
  const collapseNavButton = $("collapseNavButton");
  if (collapseNavButton) collapseNavButton.addEventListener("click",() => {
    expandedNav.clear();
    openRootGroups.clear();
    closedRootGroups.clear();
    groupedRootSections().forEach(g=>closedRootGroups.add(g.id));
    designGroups().forEach((g,i)=>closedRootGroups.add("design-"+i));
    closedRootGroups.add("combat");
    localStorage.setItem("caelum_wiki_nav_open_v2","[]");
    renderNav();
  });

  const sidebarResizer = $("sidebarResizer");
  if (sidebarResizer) {
    let resizing = false;
    const move = event => {
      if (!resizing || window.innerWidth <= 1040) return;
      applySidebarWidth(event.clientX,true);
    };
    const stop = () => {
      if (!resizing) return;
      resizing = false;
      document.body.classList.remove("resizing-sidebar");
    };
    sidebarResizer.addEventListener("pointerdown",event => {
      if (window.innerWidth <= 1040) return;
      resizing = true;
      document.body.classList.add("resizing-sidebar");
      sidebarResizer.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    sidebarResizer.addEventListener("pointermove",move);
    sidebarResizer.addEventListener("pointerup",stop);
    sidebarResizer.addEventListener("pointercancel",stop);
    sidebarResizer.addEventListener("dblclick",() => applySidebarWidth(SIDEBAR_DEFAULT,true));
    sidebarResizer.addEventListener("keydown",event => {
      if (event.key === "ArrowLeft") { event.preventDefault(); applySidebarWidth(sidebarWidth-20,true); }
      if (event.key === "ArrowRight") { event.preventDefault(); applySidebarWidth(sidebarWidth+20,true); }
      if (event.key === "Home") { event.preventDefault(); applySidebarWidth(SIDEBAR_DEFAULT,true); }
    });
  }

  document.querySelectorAll("[data-entry-tab]").forEach(btn=>btn.addEventListener("click",()=>setEntryEditorTab(btn.dataset.entryTab)));
  editorModal.addEventListener("input",markEntryDirty);
  editorModal.addEventListener("change",markEntryDirty);
  $("entrySection").addEventListener("change",e=>{
    setCharacterEditorVisibility(e.target.value);
    updateEntryVisibilityHint();
    updateEntrySaveState();
  });
  $("entryVisibility").addEventListener("change",()=>{
    updateEntryVisibilityHint();
    updateEntrySaveState();
  });
  document.querySelectorAll("[data-close]").forEach(btn=>btn.addEventListener("click",()=>$(btn.dataset.close).close()));
  document.querySelector(".skip-link").onclick=e=>{e.preventDefault();content.focus();};
  $("menuButton").addEventListener("click",()=>document.body.classList.add("nav-open"));
  $("sidebarCloseButton").addEventListener("click",()=>document.body.classList.remove("nav-open"));
  $("mobileBackdrop").addEventListener("click",()=>document.body.classList.remove("nav-open"));
  searchInput.addEventListener("input",e=>onSearch(e.target.value));
  sidebarSearch.addEventListener("input",e=>onSearch(e.target.value));
  for(const input of [searchInput,sidebarSearch])input.addEventListener("keydown",e=>{if(e.key==="Enter"&&input.value.trim()){e.preventDefault();navigate("search",input.value.trim());}if(e.key==="Escape"){input.blur();document.body.classList.remove("nav-open");}});
  document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();searchInput.focus();}if(e.key==="Escape")document.body.classList.remove("nav-open");});
  $("refreshButton").addEventListener("click",async()=>{try{if(authorMode)await loadLatestFromGitHub();else await loadPublicData();records.refresh();renderAll();toast("โหลดข้อมูลล่าสุดแล้ว","success");}catch(error){toast(error.message,"error");}});
  $("adminButton").addEventListener("click",()=>{if(authorMode)return toast("Author Mode เปิดอยู่แล้ว");adminModal.showModal();setTimeout(()=>$("tokenInput").focus(),30);});
  $("loginButton").addEventListener("click",enterAuthorMode);
  $("tokenInput").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();enterAuthorMode();}});
  $("saveEntryButton").addEventListener("click",saveEntry);
  $("deleteEntryButton").addEventListener("click",deleteEntry);
  $("saveSectionButton").addEventListener("click",saveSection);
  $("deleteSectionButton").addEventListener("click",deleteSection);

  document.addEventListener("click",e=>{
    if(glossaryPopover && !glossaryPopover.contains(e.target) && !(e.target.closest && e.target.closest("[data-novel-glossary]"))) closeGlossaryPopover();
  });

  let lastRoute=location.hash||"#home";const scrollPositions=new Map();
  window.addEventListener("scroll",()=>{scrollPositions.set(lastRoute,window.scrollY)},{passive:true});
  window.addEventListener("hashchange",()=>{
    closeGlossaryPopover();
    if(readingScrollHandler){window.removeEventListener("scroll",readingScrollHandler);readingScrollHandler=null;}
    searchQuery="";syncSearchInputs("");lastRoute=location.hash||"#home";renderAll();document.body.classList.remove("nav-open");requestAnimationFrame(()=>window.scrollTo({top:scrollPositions.get(lastRoute)||0,behavior:"instant"}));
  });

  (async()=>{
    try{
      await loadPublicData();
      renderAll();
      records.refresh();
      await restoreSession();
    }catch(error){
      content.innerHTML='<div class="empty-state">ไม่สามารถโหลด CaeLum ได้</div>';
      toast(error.message||"เริ่มต้นเว็บไม่สำเร็จ","error");
    }
  })();
})();