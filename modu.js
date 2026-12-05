(() => {
  const config = window.MODU_CONFIG || {};
  const supabaseLib = window.supabase;
  const supabase = supabaseLib && config.supabaseUrl && config.supabaseKey
    ? supabaseLib.createClient(config.supabaseUrl, config.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      })
    : null;

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const page = document.body.dataset.page;
  let currentUser = null;
  let resources = [];
  let favorites = new Set();
  let downloads = [];
  let selectedCategory = "all";
  let selectedView = "overview";
  const toast = $("#toast");

  function setText(selector, value) {
    const element = $(selector);
    if (element) element.textContent = value;
  }

  function setValue(selector, value) {
    const element = $(selector);
    if (element) element.value = value;
  }

  function notify(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  function basePath() {
    return location.pathname.replace(/[^/]*$/, "");
  }

  function redirectToLogin() {
    location.replace(basePath() + "login.html");
  }

  function displayName(user) {
    const metadata = user?.user_metadata || {};
    const identity = (user?.identities || []).find(item => item.provider === "discord")?.identity_data || {};
    return [
      metadata.global_name, metadata.user_name, metadata.preferred_username,
      metadata.username, metadata.full_name, metadata.name,
      identity.global_name, identity.user_name, identity.username, identity.name
    ].filter(value => typeof value === "string" && value.trim())[0]?.trim() || "MODU 사용자";
  }

  function discordId(user) {
    const metadata = user?.user_metadata || {};
    const identity = (user?.identities || []).find(item => item.provider === "discord");
    const data = identity?.identity_data || {};
    const candidates = [metadata.provider_id, metadata.user_id, metadata.sub, data.id, data.user_id, data.provider_id, identity?.id];
    return candidates.map(String).find(value => /^\d{17,20}$/.test(value)) || null;
  }

  function avatarUrl(user) {
    const metadata = user?.user_metadata || {};
    const identity = (user?.identities || []).find(item => item.provider === "discord")?.identity_data || {};
    const direct = [metadata.avatar_url, metadata.picture, identity.avatar_url, identity.picture]
      .find(value => typeof value === "string" && /^https:\/\//i.test(value));
    if (direct) return direct;
    const id = discordId(user);
    const hash = metadata.avatar || identity.avatar;
    return id && hash ? "https://cdn.discordapp.com/avatars/" + id + "/" + hash + ".png?size=128" : "";
  }

  function setImage(img, fallback, url, name) {
    if (!img || !fallback) return;
    fallback.textContent = (name || "M").slice(0, 1).toUpperCase();
    if (!url) {
      img.hidden = true;
      fallback.hidden = false;
      return;
    }
    img.src = url;
    img.alt = name || "Discord 프로필";
    img.referrerPolicy = "no-referrer";
    img.hidden = false;
    fallback.hidden = true;
    img.onerror = () => { img.hidden = true; fallback.hidden = false; };
  }

  async function signIn() {
    if (!supabase) {
      setText("#login-error", "로그인 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
      return;
    }
    const button = $("#discord-login");
    button.disabled = true;
    button.innerHTML = "Discord 연결 중…";
    try {
      const callback = new URL(config.redirectPath || "dashboard.html", location.href);
      if (callback.origin !== location.origin) {
        throw new Error("MODU OAuth callback must stay on the current MODU domain.");
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "discord",
        options: {
          redirectTo: callback.href,
          scopes: "identify email guilds",
          skipBrowserRedirect: false
        }
      });
      if (error) throw error;
    } catch (error) {
      console.error("MODU Discord login failed:", error);
      setText("#login-error", "로그인을 시작하지 못했어요. Supabase의 Discord 설정과 Redirect URL을 확인해 주세요.");
      if (button) {
        button.disabled = false;
        button.innerHTML = "Discord로 로그인 <span>↗</span>";
      }
    }
  }

  function switchView(view) {
    selectedView = view;
    $$(".view").forEach(section => section.classList.toggle("active", section.id === "view-" + view));
    $$(".side-link[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    const labels = {overview:"홈",resources:"전체 자료",favorites:"즐겨찾기",downloads:"다운로드 기록",account:"내 계정"};
    setText("#breadcrumb-current", labels[view] || "개요");
    $("#sidebar")?.classList.remove("open");
    window.scrollTo({top:0,behavior:"smooth"});
    if (view === "resources") renderResources();
    if (view === "favorites") renderFavorites();
    if (view === "downloads") renderDownloads();
  }

  function categoryName(category) {
    return ({system:"시스템",model:"모델",script:"스크립트",other:"기타"})[category] || "자료";
  }

  function resourceCard(resource, popular = false, index = 0) {
    const saved = favorites.has(resource.id);
    const card = document.createElement("article");
    card.className = "resource-card";
    const thumb = document.createElement("div");
    thumb.className = "resource-thumb";
    thumb.textContent = resource.category === "model" ? "◇" : resource.category === "script" ? "</>" : resource.category === "system" ? "⌘" : "▤";
    if (resource.thumbnail_path && supabase) {
      supabase.storage.from("modu-resources").createSignedUrl(resource.thumbnail_path, 300)
        .then(({data,error}) => {
          if (!error && data?.signedUrl) {
            const image = document.createElement("img");
            image.src = data.signedUrl;
            image.alt = resource.title + " 미리보기";
            image.onerror = () => image.remove();
            thumb.replaceChildren(image);\n            thumb.append(badge);
          }
        });
    }
    const body = document.createElement("div");
    body.className = "resource-body";
    const meta = document.createElement("div");
    meta.className = "resource-meta";
    const category = document.createElement("span");
    category.className = "resource-category";
    category.textContent = categoryName(resource.category);
    const version = document.createElement("span");
    version.className = "resource-free-label";
    version.textContent = "무료 배포";
    meta.append(category);
    const brand = document.createElement("div");
    brand.className = "resource-brand";
    brand.textContent = "MODU";
    const title = document.createElement("h3");
    const resourceCode = String(resource.slug || resource.id || "").replace(/[^a-z0-9]/gi,"").slice(0,6).toUpperCase();
    title.textContent = (resourceCode ? "[" + resourceCode + "] " : "") + resource.title;
    const price = document.createElement("div");\n    price.className = "resource-price";\n    price.textContent = "무료 배포";\n    const summary = document.createElement("p");
    summary.textContent = resource.summary || resource.description || "MODU에서 제공하는 무료 Roblox 개발 자료입니다.";
    const actions = document.createElement("div");
    actions.className = "resource-actions";
    const favorite = document.createElement("button");
    favorite.className = "small-btn favorite" + (saved ? " active" : "");
    favorite.type = "button";
    favorite.textContent = saved ? "★ 저장됨" : "☆ 저장";
    favorite.addEventListener("click", () => toggleFavorite(resource, favorite));
    const download = document.createElement("button");
    download.className = "small-btn primary";
    download.type = "button";
    download.textContent = "다운로드 ↓";
    download.addEventListener("click", () => downloadResource(resource, download));
    actions.append(favorite, download);
    const badge = document.createElement("span");
    badge.className = "product-status-badge" + (popular ? " hot" : " new");
    badge.textContent = popular ? (index === 0 ? "HOT" : index < 3 ? "BEST" : "POPULAR") : "NEW";
    thumb.append(badge);
    body.append(brand,meta,title,price,summary,actions);
    card.append(thumb,body);
    return card;
  }

  function renderResourceList(target, items, emptyTitle, emptyText, popular = false) {
    if (!target) return;
    target.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const strong = document.createElement("strong");
      strong.textContent = emptyTitle;
      const span = document.createElement("span");
      span.textContent = emptyText;
      empty.append(strong,span);
      target.append(empty);
      return;
    }
    items.forEach((resource,index) => target.append(resourceCard(resource, popular, index)));
  }

  function filteredResources() {
    const query = ($("#resource-search")?.value || "").trim().toLowerCase();
    return resources.filter(resource => {
      const categoryMatch = selectedCategory === "all" || resource.category === selectedCategory;
      const text = [resource.title,resource.summary,resource.description].join(" ").toLowerCase();
      return categoryMatch && (!query || text.includes(query));
    });
  }

  function renderResources() {
    renderResourceList($("#all-resources"), filteredResources(), "아직 등록된 자료가 없어요.", "MODU에서 새 자료를 준비하고 있어요.");
  }

  function renderFavorites() {
    renderResourceList($("#favorite-resources"), resources.filter(resource => favorites.has(resource.id)), "저장한 자료가 없어요.", "마음에 드는 자료에서 ☆ 저장을 눌러보세요.");
  }

  function renderRecent() {
    renderResourceList($("#recent-resources"), resources.slice(0,6), "아직 등록된 자료가 없어요.", "자료가 등록되면 이곳에 표시됩니다.");
    const popular = [...resources].filter(item => Number(item.downloads_count) > 0).sort((a,b)=>(Number(b.downloads_count)||0)-(Number(a.downloads_count)||0)).slice(0,6);
    renderResourceList($("#popular-resources"), popular, "아직 인기 자료가 없어요.", "다운로드가 쌓이면 인기 자료를 이곳에서 확인할 수 있어요.", true);
  }

  async function toggleFavorite(resource, button) {
    if (!currentUser) return redirectToLogin();
    button.disabled = true;
    if (favorites.has(resource.id)) {
      const {error} = await supabase.from("modu_favorites").delete()
        .eq("user_id",currentUser.id).eq("resource_id",resource.id);
      if (error) { console.error(error); notify("즐겨찾기를 변경하지 못했어요."); button.disabled=false; return; }
      favorites.delete(resource.id);
      notify("즐겨찾기에서 삭제했어요.");
    } else {
      const {error} = await supabase.from("modu_favorites").insert({user_id:currentUser.id,resource_id:resource.id});
      if (error) { console.error(error); notify("즐겨찾기에 추가하지 못했어요."); button.disabled=false; return; }
      favorites.add(resource.id);
      notify("즐겨찾기에 저장했어요.");
    }
    updateStats();
    renderResources();
    renderFavorites();
    renderRecent();
  }

  async function downloadResource(resource, button) {
    if (!currentUser) return redirectToLogin();
    button.disabled = true;
    button.textContent = "준비 중…";
    try {
      const {data,error} = await supabase.storage.from("modu-resources").createSignedUrl(resource.file_path,60);
      if (error || !data?.signedUrl) throw error || new Error("다운로드 주소를 만들 수 없습니다.");
      const log = await supabase.from("modu_downloads").insert({user_id:currentUser.id,resource_id:resource.id});
      if (log.error) throw log.error;
      downloads.unshift({resource_id:resource.id,created_at:new Date().toISOString(),resource});
      window.location.assign(data.signedUrl);
      updateStats();
      notify("MODU 자료 다운로드를 시작합니다.");
    } catch (error) {
      console.error("MODU download failed:",error);
      notify("다운로드를 시작하지 못했어요. 자료 파일을 확인해 주세요.");
      button.disabled = false;
      button.textContent = "다운로드 ↓";
    }
  }

  function updateStats() {
    if ($("#stat-resources")) $("#stat-resources").textContent = resources.length.toLocaleString("ko-KR");
    if ($("#stat-favorites")) $("#stat-favorites").textContent = favorites.size.toLocaleString("ko-KR");
    if ($("#stat-downloads")) $("#stat-downloads").textContent = downloads.length.toLocaleString("ko-KR");
  }

  function renderDownloads() {
    const target = $("#download-history");
    if (!target) return;
    target.replaceChildren();
    if (!downloads.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = "<strong>다운로드 기록이 없어요.</strong><span>자료를 다운로드하면 이곳에 기록됩니다.</span>";
      target.append(empty);
      return;
    }
    downloads.forEach(item => {
      const row = document.createElement("div");
      row.className = "history-item";
      const left = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = item.resource?.title || "자료";
      const date = document.createElement("small");
      date.textContent = new Date(item.created_at).toLocaleString("ko-KR");
      left.append(name,date);
      const category = document.createElement("span");
      category.textContent = categoryName(item.resource?.category);
      row.append(left,category);
      target.append(row);
    });
  }

  async function loadDashboard() {
    const {data:{session},error:sessionError} = await supabase.auth.getSession();
    if (sessionError || !session?.user) return redirectToLogin();
    currentUser = session.user;
    const {data: savedProfile} = await supabase.from("modu_profiles")
      .select("display_name").eq("user_id",currentUser.id).maybeSingle();
    const name = savedProfile?.display_name || displayName(currentUser);
    const avatar = avatarUrl(currentUser);
    setText("#welcome-name", name);
    setText("#side-name", name);
    setText("#account-name", name);
    setText("#account-id", "Discord ID · " + (discordId(currentUser) || "확인할 수 없음"));
    setValue("#display-name", name);
    setImage($("#side-avatar"),$("#side-avatar-fallback"),avatar,name);
    setImage($("#top-avatar"),$("#top-avatar-fallback"),avatar,name);
    setImage($("#account-avatar"),$("#account-avatar-fallback"),avatar,name);

    const profile = {
      user_id: currentUser.id,
      discord_user_id: discordId(currentUser),
      display_name: name,
      avatar_url: avatar || null,
      updated_at: new Date().toISOString()
    };
    const {error:profileError} = await supabase.from("modu_profiles").upsert(profile,{onConflict:"user_id"});
    if (profileError) console.warn("MODU profile sync:",profileError);

    const [resourceResult,favoriteResult,downloadResult] = await Promise.all([
      supabase.from("modu_resources").select("id,slug,title,summary,description,category,version,file_path,thumbnail_path,file_size,downloads_count,created_at").eq("is_published",true).order("created_at",{ascending:false}),
      supabase.from("modu_favorites").select("resource_id").eq("user_id",currentUser.id),
      supabase.from("modu_downloads").select("id,resource_id,created_at").eq("user_id",currentUser.id).order("created_at",{ascending:false}).limit(100)
    ]);
    if (resourceResult.error) throw resourceResult.error;
    resources = resourceResult.data || [];
    favorites = new Set((favoriteResult.data || []).map(item=>item.resource_id));
    downloads = (downloadResult.data || []).map(item=>({...item,resource:resources.find(resource=>resource.id===item.resource_id)}));
    updateStats();
    renderRecent();
    renderResources();
    renderFavorites();
    renderDownloads();
  }

  async function saveProfile(event) {
    event.preventDefault();
    const value = $("#display-name").value.trim();
    if (value.length < 2) return notify("표시 이름은 2자 이상 입력해 주세요.");
    const {error} = await supabase.from("modu_profiles").upsert({
      user_id:currentUser.id,
      discord_user_id:discordId(currentUser),
      display_name:value,
      avatar_url:avatarUrl(currentUser)||null,
      updated_at:new Date().toISOString()
    },{onConflict:"user_id"});
    if (error) { console.error(error); return notify("프로필을 저장하지 못했어요."); }
    setText("#side-name", value);
    setText("#welcome-name", value);
    setText("#account-name", value);
    notify("표시 이름을 저장했어요.");
  }

  async function performSignOut() {
    if (!supabase) return;
    const confirmButton = $("#logout-confirm");
    if (confirmButton) { confirmButton.disabled = true; confirmButton.textContent = "로그아웃 중…"; }
    const {error} = await supabase.auth.signOut();
    if (error) {
      console.error(error);
      if (confirmButton) { confirmButton.disabled = false; confirmButton.textContent = "로그아웃"; }
      return notify("로그아웃하지 못했어요.");
    }
    location.replace(basePath()+"login.html");
  }

  function openLogoutConfirm() {
    const modal = $("#logout-modal");
    if (!modal) return performSignOut();
    modal.hidden = false;
    document.body.classList.add("modal-open");
    $("#logout-cancel")?.focus();
  }

  function closeLogoutConfirm() {
    const modal = $("#logout-modal");
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    const confirmButton = $("#logout-confirm");
    if (confirmButton) { confirmButton.disabled = false; confirmButton.textContent = "로그아웃"; }
  }

  function showAccountConfirmation(user) {
    const name = displayName(user);
    const avatar = avatarUrl(user);
    $("#discord-login")?.setAttribute("hidden", "");
    $("#login-note")?.setAttribute("hidden", "");
    $("#login-divider")?.setAttribute("hidden", "");
    $("#account-confirm")?.removeAttribute("hidden");
    setText("#confirm-name", name);
    setText("#confirm-id", discordId(user) ? "Discord ID · " + discordId(user) : "Discord 계정이 연결되었습니다.");
    setImage($("#confirm-avatar"), $("#confirm-avatar-fallback"), avatar, name);
    $("#confirm-account-yes")?.addEventListener("click", () => {
      location.replace(basePath()+"dashboard.html");
    }, {once:true});
    $("#confirm-account-no")?.addEventListener("click", async () => {
      const button = $("#confirm-account-no");
      if (button) { button.disabled = true; button.textContent = "계정 연결 해제 중…"; }
      const {error} = await supabase.auth.signOut();
      if (error) {
        console.error(error);
        if (button) { button.disabled = false; button.textContent = "다른 계정으로 로그인"; }
        setText("#login-error", "계정을 변경하지 못했어요. 다시 시도해 주세요.");
        return;
      }
      $("#account-confirm")?.setAttribute("hidden", "");
      $("#discord-login")?.removeAttribute("hidden");
      $("#login-note")?.removeAttribute("hidden");
      $("#login-divider")?.removeAttribute("hidden");
      if (button) { button.disabled = false; button.textContent = "다른 계정으로 로그인"; }
      setText("#login-error", "");
    }, {once:true});
  }

  async function init() {
    if (!supabase) {
      if (page === "login") setText("#login-error", "Supabase 설정이 없습니다.");
      else redirectToLogin();
      return;
    }
    if (page === "login") {
      const {data:{session}} = await supabase.auth.getSession();
      if (session?.user) showAccountConfirmation(session.user);
      $("#discord-login")?.addEventListener("click",signIn);
      return;
    }
    if (page === "dashboard") {
      try { await loadDashboard(); }
      catch(error) {
        console.error("MODU dashboard load failed:",error);
        const detail = error?.stack || error?.message || error?.details || error?.hint || "알 수 없는 오류";
        notify("대시보드 오류: " + String(detail).slice(0,180));
        const target = $("#recent-resources");
        if (target) {
          const box = document.createElement("div");
          box.className = "empty-state";
          const strong = document.createElement("strong");
          strong.textContent = "자료를 불러오지 못했어요.";
          const span = document.createElement("span");
          span.textContent = String(detail).slice(0,240);
          box.append(strong,span);
          target.replaceChildren(box);
        }
      }
      supabase.auth.onAuthStateChange((event,session)=>{
        if (event==="SIGNED_OUT" || !session?.user) redirectToLogin();
      });
      $$("[data-view]").forEach(button=>button.addEventListener("click",()=>switchView(button.dataset.view)));
      $$("[data-go]").forEach(button=>button.addEventListener("click",()=>{ if(button.dataset.pickCategory){selectedCategory=button.dataset.pickCategory; $("#category-filters .filter-chip").forEach(item=>item.classList.toggle("active",item.dataset.category===selectedCategory)); } switchView(button.dataset.go); }));
      $("#resource-search")?.addEventListener("focus",()=>{ if(selectedView!=="resources") switchView("resources"); });\n      $("#resource-search")?.addEventListener("input",renderResources);
      $("#category-filters")?.addEventListener("click",event=>{
        const button=event.target.closest("[data-category]");
        if (!button) return;
        selectedCategory=button.dataset.category;
        $$("#category-filters .filter-chip").forEach(item=>item.classList.toggle("active",item===button));
        renderResources();
      });
      $("#profile-form")?.addEventListener("submit",saveProfile);
      $("#logout-button")?.addEventListener("click",openLogoutConfirm);
      $("#logout-cancel")?.addEventListener("click",closeLogoutConfirm);
      $("#logout-confirm")?.addEventListener("click",performSignOut);
      $("#logout-modal")?.addEventListener("click",event=>{ if(event.target.id==="logout-modal") closeLogoutConfirm(); });
      document.addEventListener("keydown",event=>{ if(event.key==="Escape" && !$("#logout-modal")?.hidden) closeLogoutConfirm(); });
      $("#top-profile-button")?.addEventListener("click",()=>switchView("account"));
      $("#mobile-menu")?.addEventListener("click",()=>{ const nav=$("#sidebar"); const opened=nav.classList.toggle("open"); $("#mobile-menu")?.setAttribute("aria-expanded",String(opened)); });
    }
  }

  init();
})();