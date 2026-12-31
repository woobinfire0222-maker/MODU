(() => {
  "use strict";
  const config = window.MODU_CONFIG || {};
  const supabaseLib = window.supabase;
  const supabase = supabaseLib && config.supabaseUrl && config.supabaseKey
    ? supabaseLib.createClient(config.supabaseUrl, config.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      })
    : null;
  const tendSupabase = supabaseLib && config.supabaseUrl && config.supabaseKey
    ? supabaseLib.createClient(config.supabaseUrl, config.supabaseKey, {
        auth: { storageKey: "tend-group-account-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
      })
    : null;
  let dataClient = supabase;
  let activeAuthType = "discord";
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const page = document.body.dataset.page;
  let currentUser = null;
  let supportTickets = [];
  let activeSupportTicket = null;
  let resources = [];
  let favorites = new Set();
  let downloads = [];
  let selectedCategory = "all";
  let selectedView = "overview";
  let detailResource = null;
  let detailImages = [];
  let detailImageIndex = 0;
  const toast = $("#toast");

  function setText(selector, value) {
    const node = $(selector);
    if (node) node.textContent = value == null ? "" : String(value);
  }
  function setValue(selector, value) {
    const node = $(selector);
    if (node) node.value = value == null ? "" : String(value);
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
    const values = [metadata.global_name,metadata.user_name,metadata.preferred_username,metadata.username,metadata.full_name,metadata.name,identity.global_name,identity.user_name,identity.username,identity.name];
    return values.find(value => typeof value === "string" && value.trim())?.trim() || "MODU 사용자";
  }
  function discordId(user) {
    const metadata = user?.user_metadata || {};
    const identity = (user?.identities || []).find(item => item.provider === "discord");
    const data = identity?.identity_data || {};
    return [metadata.provider_id,metadata.user_id,metadata.sub,data.id,data.user_id,data.provider_id,identity?.id]
      .filter(Boolean).map(String).find(value => /^\d{17,20}$/.test(value)) || null;
  }
  function avatarUrl(user) {
    const metadata = user?.user_metadata || {};
    const identity = (user?.identities || []).find(item => item.provider === "discord")?.identity_data || {};
    const direct = [metadata.avatar_url,metadata.picture,identity.avatar_url,identity.picture]
      .find(value => typeof value === "string" && /^https:\/\//i.test(value));
    if (direct) return direct;
    const id = discordId(user);
    const hash = metadata.avatar || identity.avatar;
    return id && hash ? "https://cdn.discordapp.com/avatars/" + id + "/" + hash + ".png?size=128" : "";
  }
  function setImage(img, fallback, url, name) {
    if (!img || !fallback) return;
    fallback.textContent = (name || "M").slice(0,1).toUpperCase();
    if (!url) {
      img.hidden = true;
      fallback.hidden = false;
      return;
    }
    img.onload = () => { img.hidden = false; fallback.hidden = true; };
    img.onerror = () => { img.hidden = true; fallback.hidden = false; };
    img.referrerPolicy = "no-referrer";
    img.src = url;
  }
  async function signIn() {
    if (!supabase) {
      setText("#login-error","로그인 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
      return;
    }
    const button = $("#discord-login");
    if (button) {
      button.disabled = true;
      button.textContent = "Discord 연결 중…";
    }
    try {
      const callback = new URL(config.redirectPath || "dashboard.html",location.href);
      if (callback.origin !== location.origin) throw new Error("OAuth callback must use the current domain.");
      const {error} = await supabase.auth.signInWithOAuth({
        provider:"discord",
        options:{redirectTo:callback.href,scopes:"identify email guilds",skipBrowserRedirect:false}
      });
      if (error) throw error;
    } catch (error) {
      console.error("MODU sign-in failed:",error);
      setText("#login-error","로그인을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.");
      if (button) {
        button.disabled = false;
        button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.7 5.3A18.4 18.4 0 0 0 15.2 4l-.6 1.2a16.8 16.8 0 0 0-5.2 0L8.8 4a18.4 18.4 0 0 0-4.5 1.3C1.5 9.5.7 13.6 1.1 17.7a18.5 18.5 0 0 0 5.5 2.8l1.2-1.9-1.9-.9.5-.4c3.7 1.7 7.7 1.7 11.3 0l.5.4-1.9.9 1.2 1.9a18.5 18.5 0 0 0 5.5-2.8c.5-4.8-.8-8.9-3.3-12.4Z"/></svg> Discord로 로그인 <span>↗</span>';
      }
    }
  }
  function switchView(view) {
    if (!["overview","resources","favorites","downloads","account","support"].includes(view)) return;
    selectedView = view;
    $$(".view").forEach(section => section.classList.toggle("active",section.id === "view-" + view));
    $$("[data-view]").forEach(button => button.classList.toggle("active",button.dataset.view === view));
    $("#sidebar")?.classList.remove("open");
    $("#mobile-menu")?.setAttribute("aria-expanded","false");
    window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
    if (view === "resources") renderResources();
    if (view === "favorites") renderFavorites();
    if (view === "downloads") renderDownloads();
    if (view === "support") loadSupportTickets();
  }
  function categoryName(category) {
    return ({system:"시스템",model:"모델",script:"스크립트",other:"기타"})[category] || "자료";
  }
  function makeEmpty(title,text) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const span = document.createElement("span");
    span.textContent = text;
    empty.append(strong,span);
    return empty;
  }
  function resourceImagePaths(resource) {
    const paths = Array.isArray(resource.image_paths) ? resource.image_paths.filter(Boolean) : [];
    if (!paths.length && resource.thumbnail_path) paths.push(resource.thumbnail_path);
    return [...new Set(paths)];
  }
  function publicImageUrl(path) {
    if (!path || !supabase) return "";
    return dataClient.storage.from("modu-resources").getPublicUrl(path).data?.publicUrl || "";
  }
  function verifiedPublisher(name="TEND", verified=true) {
    const row = document.createElement("div");
    row.className = "resource-uploader";
    const caption = document.createElement("span");
    caption.className = "resource-uploader-caption";
    caption.textContent = "올린 사람";
    const label = document.createElement("span");
    label.textContent = "TEND GROUP";
    row.append(caption,label);
    if (verified) {
      const mark = document.createElement("span");
      mark.className = "verified-mark";
      mark.setAttribute("aria-label","인증된 게시자");
      mark.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.2 6.5 11l6.3-6.1" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      row.append(mark);
    }
    return row;
  }
  function resourceCard(resource,popular=false,index=0) {
    const card=document.createElement("article");card.className="resource-card";
    const thumb=document.createElement("div");thumb.className="resource-thumb";
    thumb.textContent=resource.category==="model"?"◇":resource.category==="script"?"</>":resource.category==="system"?"⌘":"▤";
    const badge=document.createElement("span");badge.className="product-status-badge"+(popular?" hot":"");badge.textContent=popular?(index===0?"POPULAR":"PICK"):"NEW";
    thumb.append(badge);
    const coverUrl=publicImageUrl(resourceImagePaths(resource)[0]);
    if(coverUrl){const image=document.createElement("img");image.src=coverUrl;image.alt=(resource.title||"자료")+" 미리보기";image.loading="lazy";image.onerror=()=>image.remove();thumb.replaceChildren(image,badge)}
    thumb.dataset.action="details";thumb.dataset.resourceId=resource.id;thumb.tabIndex=0;thumb.setAttribute("role","button");thumb.setAttribute("aria-label",(resource.title||"자료")+" 상세 보기");
    const body=document.createElement("div");body.className="resource-body";
    const brand=document.createElement("div");brand.className="resource-brand";brand.textContent="MODU RESOURCE";
    const uploader=verifiedPublisher(resource.uploader_name||"TEND",resource.uploader_verified!==false);
    const meta=document.createElement("div");meta.className="resource-meta";
    const category=document.createElement("span");category.className="resource-category";category.textContent=categoryName(resource.category);
    const free=document.createElement("span");free.className="resource-free-label";free.textContent="무료 배포";meta.append(category,free);
    const title=document.createElement("h3");title.textContent=resource.title||"이름 없는 자료";
    const price=document.createElement("div");price.className="resource-price";price.textContent="FREE";
    const summary=document.createElement("p");summary.textContent=resource.summary||resource.description||"Roblox 제작에 활용할 수 있는 MODU 무료 자료입니다.";
    const actions=document.createElement("div");actions.className="resource-actions";
    const details=document.createElement("button");details.className="small-btn";details.type="button";details.dataset.action="details";details.dataset.resourceId=resource.id;details.textContent="상세 보기 ↗";
    const favorite=document.createElement("button");favorite.className="small-btn favorite"+(favorites.has(resource.id)?" active":"");favorite.type="button";favorite.dataset.action="favorite";favorite.dataset.resourceId=resource.id;favorite.textContent=favorites.has(resource.id)?"★ 저장됨":"☆ 저장";
    const download=document.createElement("button");download.className="small-btn primary";download.type="button";download.dataset.action="download";download.dataset.resourceId=resource.id;download.textContent="다운로드 ↓";
    actions.append(details,favorite,download);body.append(brand,uploader,meta,title,price,summary,actions);card.append(thumb,body);return card;
  }
function renderResourceList(target,items,title,text,popular=false) {
    if (!target) return;
    target.replaceChildren();
    if (!items.length) {
      target.append(makeEmpty(title,text));
      return;
    }
    const fragment = document.createDocumentFragment();
    items.forEach((resource,index) => fragment.append(resourceCard(resource,popular,index)));
    target.append(fragment);
  }
  function filteredResources() {
    const query = ($("#resource-search")?.value || "").trim().toLocaleLowerCase("ko-KR");
    return resources.filter(resource => {
      const categoryMatch = selectedCategory === "all" || resource.category === selectedCategory;
      const text = [resource.title,resource.summary,resource.description,resource.slug].filter(Boolean).join(" ").toLocaleLowerCase("ko-KR");
      return categoryMatch && (!query || text.includes(query));
    });
  }
  function renderResources() {
    renderResourceList($("#all-resources"),filteredResources(),"검색 결과가 없어요.","다른 검색어나 카테고리로 다시 찾아보세요.");
  }
  function renderFavorites() {
    renderResourceList($("#favorite-resources"),resources.filter(resource => favorites.has(resource.id)),"저장한 자료가 없어요.","자료 카드에서 ☆ 저장을 누르면 이곳에 모아둘 수 있어요.");
  }
  function renderRecent() {
    renderResourceList($("#recent-resources"),resources.slice(0,4),"아직 등록된 자료가 없어요.","새로운 자료가 등록되면 이곳에서 확인할 수 있어요.");
    const popular = [...resources].filter(item => Number(item.downloads_count) > 0)
      .sort((a,b) => Number(b.downloads_count || 0) - Number(a.downloads_count || 0)).slice(0,4);
    renderResourceList($("#popular-resources"),popular,"인기 자료를 모으는 중이에요.","다운로드가 쌓이면 이곳에 인기 자료가 표시됩니다.",true);
  }
  function renderDetailImage() {
    const image=$("#detail-image"),count=$("#detail-image-count");
    if (!image || !detailImages.length) { if(image) image.removeAttribute("src"); if(count) count.textContent="이미지 없음"; return; }
    const url=publicImageUrl(detailImages[detailImageIndex]);
    image.src=url; image.alt=(detailResource?.title||"자료")+" 이미지 "+(detailImageIndex+1);
    count.textContent=(detailImageIndex+1)+" / "+detailImages.length;
    $("#detail-prev").disabled=detailImages.length<2; $("#detail-next").disabled=detailImages.length<2;
  }
  function openResourceDetail(resourceId) {
    const resource=resources.find(item=>String(item.id)===String(resourceId));
    if(!resource)return; detailResource=resource; detailImages=resourceImagePaths(resource); detailImageIndex=0;
    setText("#detail-title",resource.title||"이름 없는 자료");
    setText("#detail-summary",resource.summary||"");
    setText("#detail-description",resource.description||"상세 설명이 등록되지 않았어요.");
    setText("#detail-version","버전 "+(resource.version||"1.0.0")+" · 다운로드 "+Number(resource.downloads_count||0).toLocaleString("ko-KR"));
    const meta=$("#detail-meta"); meta.replaceChildren(); const cat=document.createElement("span");cat.textContent=categoryName(resource.category);meta.append(cat);
    const publisher=$("#detail-publisher");publisher.replaceChildren(verifiedPublisher(resource.uploader_name||"TEND",resource.uploader_verified!==false));
    const modal=$("#resource-detail-modal");modal.hidden=false;document.body.classList.add("detail-open");renderDetailImage();$("#detail-download").onclick=()=>downloadResource(resource.id,$("#detail-download"));
    $("#detail-close")?.focus();
  }
  function closeResourceDetail() { const modal=$("#resource-detail-modal");if(!modal)return;modal.hidden=true;document.body.classList.remove("detail-open");detailResource=null; }
  function bindDetailEvents() {
    $$("[data-detail-close]").forEach(el=>el.addEventListener("click",closeResourceDetail));
    $("#detail-prev")?.addEventListener("click",()=>{if(!detailImages.length)return;detailImageIndex=(detailImageIndex-1+detailImages.length)%detailImages.length;renderDetailImage()});
    $("#detail-next")?.addEventListener("click",()=>{if(!detailImages.length)return;detailImageIndex=(detailImageIndex+1)%detailImages.length;renderDetailImage()});
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&$("#resource-detail-modal")&&!$("#resource-detail-modal").hidden)closeResourceDetail();
      if($("#resource-detail-modal")&&!$("#resource-detail-modal").hidden&&detailImages.length>1){if(event.key==="ArrowLeft")$("#detail-prev").click();if(event.key==="ArrowRight")$("#detail-next").click()}
    });
  }
  async function toggleFavorite(resourceId,button) {
    if (!currentUser) return redirectToLogin();
    const resource = resources.find(item => String(item.id) === String(resourceId));
    if (!resource || button.disabled) return;
    button.disabled = true;
    const wasSaved = favorites.has(resource.id);
    try {
      if (wasSaved) {
        const {error} = await dataClient.from("modu_favorites").delete().eq("user_id",currentUser.id).eq("resource_id",resource.id);
        if (error) throw error;
        favorites.delete(resource.id);
        notify("저장 목록에서 삭제했어요.");
      } else {
        const {error} = await dataClient.from("modu_favorites").insert({user_id:currentUser.id,resource_id:resource.id});
        if (error) throw error;
        favorites.add(resource.id);
        notify("자료를 저장했어요.");
      }
      renderResources();
      renderFavorites();
      renderRecent();
    } catch (error) {
      console.error("MODU favorite failed:",error);
      notify("저장 상태를 변경하지 못했어요. 다시 시도해 주세요.");
      button.disabled = false;
    }
  }
  async function downloadResource(resourceId,button) {
    if (!currentUser) return redirectToLogin();
    const resource = resources.find(item => String(item.id) === String(resourceId));
    if (!resource || button.disabled) return;
    if (!resource.file_path) {
      notify("아직 다운로드 파일이 등록되지 않은 자료예요.");
      return;
    }
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = "준비 중…";
    try {
      const {data,error} = await dataClient.storage.from("modu-resources").createSignedUrl(resource.file_path,90,{download:resource.original_file_name||true});
      if (error || !data?.signedUrl) throw error || new Error("Signed URL unavailable");
      const {error:logError} = await dataClient.from("modu_downloads").insert({user_id:currentUser.id,resource_id:resource.id});
      if (logError) throw logError;
      resource.downloads_count = Number(resource.downloads_count || 0) + 1;
      setText("#detail-version","버전 "+(resource.version||"1.0.0")+" · 다운로드 "+resource.downloads_count.toLocaleString("ko-KR"));
      downloads.unshift({resource_id:resource.id,created_at:new Date().toISOString(),resource});
      renderDownloads();
      renderRecent();
      window.location.assign(data.signedUrl);
    } catch (error) {
      console.error("MODU download failed:",error);
      notify("다운로드를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
  function renderDownloads() {
    const target = $("#download-history");
    if (!target) return;
    target.replaceChildren();
    if (!downloads.length) {
      target.append(makeEmpty("다운로드 기록이 없어요.","자료를 다운로드하면 이곳에서 다시 확인할 수 있어요."));
      return;
    }
    downloads.forEach(item => {
      const row = document.createElement("div");
      row.className = "history-item";
      const left = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = item.resource?.title || "자료";
      const date = document.createElement("small");
      date.textContent = item.created_at ? new Date(item.created_at).toLocaleString("ko-KR") : "";
      left.append(name,date);
      const category = document.createElement("span");
      category.textContent = categoryName(item.resource?.category);
      row.append(left,category);
      target.append(row);
    });
  }
  async function loadDashboard() {
    const {data:{session: tendSession},error:tendSessionError} = await tendSupabase.auth.getSession();
    if (tendSessionError) console.warn("MODU TEND session:",tendSessionError);
    const {data:{session: discordSession},error:discordSessionError} = await supabase.auth.getSession();
    if (discordSessionError) throw discordSessionError;
    const session = tendSession?.user ? tendSession : discordSession;
    activeAuthType = tendSession?.user ? "tend" : "discord";
    dataClient = activeAuthType === "tend" ? tendSupabase : supabase;
    if (!session?.user) {
      redirectToLogin();
      return false;
    }
    currentUser = session.user;
    if (discordId(currentUser) === "1318120987480424498") {
      const navLinks = $("#sidebar .nav-links");
      if (navLinks && !navLinks.querySelector('[data-owner-admin-link]')) {
        const adminLink = document.createElement("a");
        adminLink.className = "nav-link";
        adminLink.href = "https://tendsite.shop/admin.html#modu";
        adminLink.textContent = "관리자";
        adminLink.dataset.ownerAdminLink = "true";
        navLinks.append(adminLink);
      }
    }
    const {data:savedProfile,error:profileReadError} = await dataClient.from("modu_profiles")
      .select("display_name").eq("user_id",currentUser.id).maybeSingle();
    if (profileReadError) console.warn("MODU profile read:",profileReadError);
    const name = savedProfile?.display_name || displayName(currentUser);
    const avatar = avatarUrl(currentUser);
    setText("#side-name",name);
    setText("#account-name",name);
    setText("#account-id","Discord ID · " + (discordId(currentUser) || "확인할 수 없음"));
    setValue("#display-name",name);
    setImage($("#top-avatar"),$("#top-avatar-fallback"),avatar,name);
    setImage($("#account-avatar"),$("#account-avatar-fallback"),avatar,name);
    const profile = {user_id:currentUser.id,discord_user_id:discordId(currentUser),display_name:name,avatar_url:avatar || null,updated_at:new Date().toISOString()};
    const {error:profileSyncError} = await dataClient.from("modu_profiles").upsert(profile,{onConflict:"user_id"});
    if (profileSyncError) console.warn("MODU profile sync:",profileSyncError);
    const [resourceResult,favoriteResult,downloadResult] = await Promise.all([
      dataClient.from("modu_resources").select("id,slug,title,summary,description,category,version,file_path,original_file_name,thumbnail_path,image_paths,uploader_name,uploader_verified,file_size,downloads_count,created_at").eq("is_published",true).order("created_at",{ascending:false}),
      dataClient.from("modu_favorites").select("resource_id").eq("user_id",currentUser.id),
      dataClient.from("modu_downloads").select("id,resource_id,created_at").eq("user_id",currentUser.id).order("created_at",{ascending:false}).limit(100)
    ]);
    if (resourceResult.error) throw resourceResult.error;
    if (favoriteResult.error) console.warn("MODU favorites:",favoriteResult.error);
    if (downloadResult.error) console.warn("MODU downloads:",downloadResult.error);
    resources = resourceResult.data || [];
    favorites = new Set((favoriteResult.data || []).map(item => item.resource_id));
    downloads = (downloadResult.data || []).map(item => ({...item,resource:resources.find(resource => String(resource.id) === String(item.resource_id))}));
    renderRecent();
    renderResources();
    renderFavorites();
    renderDownloads();
    return true;
  }
  async function saveProfile(event) {
    event.preventDefault();
    if (!currentUser) return redirectToLogin();
    const input = $("#display-name");
    const value = (input?.value || "").trim();
    if (value.length < 2) {
      notify("표시 이름은 2자 이상 입력해 주세요.");
      input?.focus();
      return;
    }
    const button = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      const {error} = await dataClient.from("modu_profiles").upsert({
        user_id:currentUser.id,discord_user_id:discordId(currentUser),display_name:value,
        avatar_url:avatarUrl(currentUser) || null,updated_at:new Date().toISOString()
      },{onConflict:"user_id"});
      if (error) throw error;
      setText("#side-name",value);
      setText("#account-name",value);
      notify("표시 이름을 저장했어요.");
    } catch (error) {
      console.error("MODU profile save failed:",error);
      notify("표시 이름을 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (button) button.disabled = false;
    }
  }
  async function performSignOut() {
    if (!supabase) return;
    const button = $("#logout-confirm");
    if (button) {
      button.disabled = true;
      button.textContent = "로그아웃 중…";
    }
    const {error} = await dataClient.auth.signOut({scope:"local"});
    if (error) {
      console.error("MODU sign-out failed:",error);
      if (button) {
        button.disabled = false;
        button.textContent = "로그아웃";
      }
      notify("로그아웃하지 못했어요. 다시 시도해 주세요.");
      return;
    }
    location.replace(basePath() + "login.html");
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
    const button = $("#logout-confirm");
    if (button) {
      button.disabled = false;
      button.textContent = "로그아웃";
    }
    $("#logout-button")?.focus();
  }
  function showAccountConfirmation(user) {
    const name = displayName(user);
    $("#discord-login")?.setAttribute("hidden","");
    $("#login-note")?.setAttribute("hidden","");
    $("#login-divider")?.setAttribute("hidden","");
    $("#account-confirm")?.removeAttribute("hidden");
    setText("#confirm-name",name);
    setText("#confirm-id",discordId(user) ? "Discord ID · " + discordId(user) : "Discord 계정이 연결되었습니다.");
    setImage($("#confirm-avatar"),$("#confirm-avatar-fallback"),avatarUrl(user),name);
    $("#confirm-account-yes")?.addEventListener("click",() => location.replace(basePath() + "dashboard.html"),{once:true});
    $("#confirm-account-no")?.addEventListener("click",async () => {
      const button = $("#confirm-account-no");
      if (button) {
        button.disabled = true;
        button.textContent = "계정 변경 중…";
      }
      const {error} = await supabase.auth.signOut({scope:"local"});
      if (error) {
        console.error(error);
        if (button) {
          button.disabled = false;
          button.textContent = "다른 계정으로 로그인";
        }
        setText("#login-error","계정을 변경하지 못했어요. 다시 시도해 주세요.");
        return;
      }
      $("#account-confirm")?.setAttribute("hidden","");
      $("#discord-login")?.removeAttribute("hidden");
      $("#login-note")?.removeAttribute("hidden");
      $("#login-divider")?.removeAttribute("hidden");
      if (button) {
        button.disabled = false;
        button.textContent = "다른 계정으로 로그인";
      }
      setText("#login-error","");
    },{once:true});
  }

  function supportStatus(status) {
    return ({open:"접수",waiting:"답변 대기",answered:"답변 완료",closed:"종료"})[status] || status;
  }
  async function loadSupportTickets() {
    const host=$("#support-ticket-list");if(!host||!currentUser)return;
    host.replaceChildren(makeEmpty("문의 내역을 불러오는 중…","잠시만 기다려 주세요."));
    const {data,error}=await dataClient.from("modu_support_tickets").select("id,subject,category,status,created_at,last_message_at").eq("user_id",currentUser.id).order("last_message_at",{ascending:false}).limit(100);
    if(error){console.error("MODU support list:",error);host.replaceChildren(makeEmpty("문의 내역을 불러오지 못했어요.","잠시 후 다시 시도해 주세요."));return}
    supportTickets=data||[];
    if(!supportTickets.length){host.replaceChildren(makeEmpty("아직 문의 내역이 없어요.","궁금한 점이나 문제가 있다면 새 문의를 남겨 주세요."));return}
    host.replaceChildren();
    supportTickets.forEach(ticket=>{
      const button=document.createElement("button");button.type="button";button.className="support-ticket-item"+(activeSupportTicket?.id===ticket.id?" active":"");
      const copy=document.createElement("span");copy.className="support-ticket-copy";
      const title=document.createElement("b");title.textContent=ticket.subject;
      const meta=document.createElement("small");meta.textContent=({general:"일반",resource:"자료",download:"다운로드",account:"계정",report:"신고",other:"기타"}[ticket.category]||"기타")+" · "+new Date(ticket.last_message_at||ticket.created_at).toLocaleString("ko-KR");
      copy.append(title,meta);
      const status=document.createElement("span");status.className="support-status "+ticket.status;status.textContent=supportStatus(ticket.status);
      button.append(copy,status);button.addEventListener("click",()=>openSupportTicket(ticket.id));host.append(button);
    });
  }
  async function openSupportTicket(id) {
    const ticket=supportTickets.find(item=>item.id===id);if(!ticket)return;activeSupportTicket=ticket;
    $("#support-ticket-list .support-ticket-item").forEach(button=>button.classList.toggle("active",button.querySelector("b")?.textContent===ticket.subject));
    $("#support-conversation").hidden=false;setText("#support-conversation-title",ticket.subject);setText("#support-conversation-status",supportStatus(ticket.status));
    const host=$("#support-messages");host.replaceChildren(makeEmpty("대화를 불러오는 중…",""));
    const {data,error}=await dataClient.from("modu_support_messages").select("id,sender_role,sender_name,content,created_at").eq("ticket_id",id).order("created_at",{ascending:true});
    if(error){host.replaceChildren(makeEmpty("대화를 불러오지 못했어요.","새로고침 후 다시 시도해 주세요."));return}
    host.replaceChildren();
    (data||[]).forEach(message=>{
      const article=document.createElement("article");article.className="support-message "+(message.sender_role==="admin"?"admin":"user");
      const author=document.createElement("b");author.textContent=message.sender_role==="admin"?"MODU 운영팀":message.sender_name;
      const body=document.createElement("p");body.textContent=message.content;
      const time=document.createElement("small");time.textContent=new Date(message.created_at).toLocaleString("ko-KR");
      article.append(author,body,time);host.append(article);
    });
    host.scrollTop=host.scrollHeight;
  }
  async function createSupportTicket(event) {
    event.preventDefault();const button=$("#support-create-button");button.disabled=true;button.textContent="접수 중…";
    try{
      const subject=$("#support-subject").value.trim(),content=$("#support-content").value.trim();
      if(subject.length<2||content.length<5)throw new Error("제목과 문의 내용을 확인해 주세요.");
      const {data:ticket,error}=await dataClient.from("modu_support_tickets").insert({user_id:currentUser.id,discord_user_id:discordId(currentUser),user_name:displayName(currentUser),subject,category:$("#support-category").value}).select("id").single();
      if(error)throw error;
      const {error:messageError}=await dataClient.from("modu_support_messages").insert({ticket_id:ticket.id,sender_id:currentUser.id,sender_role:"user",sender_name:displayName(currentUser),content});
      if(messageError)throw messageError;
      $("#support-create-form").reset();notify("문의가 접수됐어요.");await loadSupportTickets();await openSupportTicket(ticket.id);
    }catch(error){console.error("MODU support create:",error);notify(error.message||"문의를 접수하지 못했어요.");}
    finally{button.disabled=false;button.textContent="문의 접수";}
  }
  async function sendSupportReply(event) {
    event.preventDefault();if(!activeSupportTicket)return;const input=$("#support-reply-content"),button=$("#support-reply-button"),content=input.value.trim();if(!content)return;
    button.disabled=true;
    const {error}=await dataClient.from("modu_support_messages").insert({ticket_id:activeSupportTicket.id,sender_id:currentUser.id,sender_role:"user",sender_name:displayName(currentUser),content});
    button.disabled=false;
    if(error){console.error("MODU support reply:",error);notify("답변을 보내지 못했어요.");return}
    input.value="";notify("메시지를 보냈어요.");await loadSupportTickets();await openSupportTicket(activeSupportTicket.id);
  }

  function bindDashboardEvents() {
    bindDetailEvents();
    $("#support-create-form")?.addEventListener("submit",createSupportTicket);
    $("#support-reply-form")?.addEventListener("submit",sendSupportReply);
    $("#support-refresh")?.addEventListener("click",loadSupportTickets);
    $$("[data-view]").forEach(button => button.addEventListener("click",() => switchView(button.dataset.view)));
    $$("[data-go]").forEach(button => button.addEventListener("click",() => {
      if (button.dataset.pickCategory) {
        selectedCategory = button.dataset.pickCategory;
        $$("#category-filters .filter-chip").forEach(item => item.classList.toggle("active",item.dataset.category === selectedCategory));
      }
      switchView(button.dataset.go);
    }));
    $("#resource-search")?.addEventListener("focus",() => {
      if (selectedView !== "resources") switchView("resources");
    });
    $("#resource-search")?.addEventListener("input",() => {
      if (selectedView !== "resources") switchView("resources");
      renderResources();
    });
    $("#category-filters")?.addEventListener("click",event => {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      selectedCategory = button.dataset.category;
      $$("#category-filters .filter-chip").forEach(item => item.classList.toggle("active",item === button));
      renderResources();
    });
    $("#all-resources")?.addEventListener("click",event => handleResourceAction(event));
    $("#favorite-resources")?.addEventListener("click",event => handleResourceAction(event));
    $("#recent-resources")?.addEventListener("click",event => handleResourceAction(event));
    $("#popular-resources")?.addEventListener("click",event => handleResourceAction(event));
    $("#profile-form")?.addEventListener("submit",saveProfile);
    $("#logout-button")?.addEventListener("click",openLogoutConfirm);
    $("#logout-cancel")?.addEventListener("click",closeLogoutConfirm);
    $("#logout-confirm")?.addEventListener("click",performSignOut);
    $("#logout-modal")?.addEventListener("click",event => {
      if (event.target.id === "logout-modal") closeLogoutConfirm();
    });
    document.addEventListener("keydown",event => {
      if (event.key === "Escape" && $("#logout-modal") && !$("#logout-modal").hidden) closeLogoutConfirm();
    });
    $("#top-profile-button")?.addEventListener("click",() => switchView("account"));
    $("#mobile-menu")?.addEventListener("click",() => {
      const nav = $("#sidebar");
      if (!nav) return;
      const opened = nav.classList.toggle("open");
      $("#mobile-menu")?.setAttribute("aria-expanded",String(opened));
    });
  }
  function handleResourceAction(event) {
    const button = event.target.closest("[data-action][data-resource-id]");
    if (!button) return;
    const id = button.dataset.resourceId;
    if (button.dataset.action === "favorite") toggleFavorite(id,button);
    if (button.dataset.action === "download") downloadResource(id,button);
    if (button.dataset.action === "details") openResourceDetail(id);
  }
  async function syncTendAccount() {
    if (!tendSupabase) return;
    const {data:{session},error} = await tendSupabase.auth.getSession();
    if (error) console.warn("MODU TEND GROUP session:",error);
    const label = $("#tend-account-label");
    const button = $("#tend-account-logout");
    if (label) label.textContent = session?.user ? "TEND GROUP 계정 연결됨" : "TEND GROUP 계정 미연결";
    if (button) button.hidden = !session?.user;
  }
  async function init() {
    if (!supabase) {
      if (page === "login") setText("#login-error","Supabase 설정을 불러오지 못했어요.");
      else redirectToLogin();
      return;
    }
    const tendParams = new URLSearchParams(location.hash.slice(1));
    const tendAccess = tendParams.get("tend_access_token"), tendRefresh = tendParams.get("tend_refresh_token");
    if (tendAccess && tendRefresh) {
      try {
        const { error } = await tendSupabase.auth.setSession({ access_token:tendAccess, refresh_token:tendRefresh });
        if (error) throw error;
        const { data: verified, error: verifyError } = await tendSupabase.auth.getUser();
        if (verifyError || !verified?.user) throw verifyError || new Error("TEND GROUP 계정 세션을 확인하지 못했어요.");
        history.replaceState(null,"",location.pathname+location.search);
      } catch (error) {
        console.error("MODU TEND GROUP handoff failed:",error);
        setText("#login-error","TEND GROUP 계정 연결에 실패했어요. TEND GROUP 계정으로 다시 로그인해 주세요.");
      }
    }
    if (page === "login") {
      const {data:{session:tendLoginSession},error:tendLoginError} = await tendSupabase.auth.getSession();
      if (tendLoginError) console.warn("MODU TEND login session:",tendLoginError);
      if (tendLoginSession?.user) {
        location.replace(basePath() + "dashboard.html");
        return;
      }
      await syncTendAccount();
      $("#tend-account-logout")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        const {error} = await tendSupabase.auth.signOut({scope:"local"});
        button.disabled = false;
        if (error) setText("#login-error","TEND GROUP 계정 로그아웃에 실패했어요.");
        else await syncTendAccount();
      });
      const {data:{session},error} = await supabase.auth.getSession();
      if (error) console.warn("MODU Discord session:",error);
      if (session?.user) showAccountConfirmation(session.user);
      $("#discord-login")?.addEventListener("click",signIn);
      return;
    }
    if (page === "dashboard") {
      await syncTendAccount();
      $("#tend-account-logout")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        const {error} = await tendSupabase.auth.signOut({scope:"local"});
        button.disabled = false;
        if (error) notify("TEND GROUP 계정 로그아웃에 실패했어요.");
        else { await syncTendAccount(); notify("TEND GROUP 계정에서 로그아웃했어요."); }
      });
      bindDashboardEvents();
      try {
        await loadDashboard();
      } catch (error) {
        console.error("MODU dashboard load failed:",error);
        const target = $("#recent-resources");
        if (target) target.replaceChildren(makeEmpty("자료를 불러오지 못했어요.","페이지를 새로고침하거나 잠시 후 다시 시도해 주세요."));
        notify("대시보드를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
      supabase.auth.onAuthStateChange(() => {
        if (activeAuthType === "discord") loadDashboard().catch(error => console.error(error));
      });
      tendSupabase.auth.onAuthStateChange(() => {
        loadDashboard().catch(error => console.error("MODU TEND auth refresh:",error));
      });
    }
  }

  // Unified login method chooser: TEND GROUP account and Discord remain independent.
  (function installUnifiedLoginChooser(){
    let allowDiscordClick=false;
    const returnUrl="https://tendsite.shop/account/?return=modu";
    const modal=document.createElement("div");
    modal.id="unified-login-chooser";
    modal.hidden=true;
    modal.innerHTML='<div class="ulc-backdrop" data-ulc-close></div><section class="ulc-dialog" role="dialog" aria-modal="true" aria-labelledby="ulc-title"><button class="ulc-close" type="button" data-ulc-close aria-label="닫기">×</button><div class="ulc-brand">ACCOUNT</div><h2 id="ulc-title">로그인 방식 선택</h2><p>사용할 계정을 선택해 주세요.</p><button type="button" class="ulc-option" data-ulc-tend><span class="ulc-icon">T</span><span><b>TEND GROUP 계정</b><small>TEND GROUP 계정으로 로그인</small></span><span>→</span></button><button type="button" class="ulc-option" data-ulc-discord><span class="ulc-icon ulc-discord">◉</span><span><b>Discord 계정</b><small>Discord 계정으로 로그인</small></span><span>→</span></button></section>';
    const style=document.createElement("style");
    style.textContent='#unified-login-chooser[hidden]{display:none!important}#unified-login-chooser{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;font-family:inherit}.ulc-backdrop{position:absolute;inset:0;background:rgba(12,15,20,.62);backdrop-filter:blur(5px)}.ulc-dialog{position:relative;width:min(420px,calc(100% - 36px));padding:30px;border-radius:22px;background:#fff;color:#17191d;box-shadow:0 24px 80px #0003}.ulc-close{position:absolute;right:16px;top:12px;border:0;background:transparent;font-size:28px;color:#777;cursor:pointer}.ulc-brand{font-size:11px;font-weight:800;letter-spacing:1.5px;color:#777}.ulc-dialog h2{font-size:24px;margin:12px 0 6px}.ulc-dialog>p{color:#737780;font-size:14px;margin:0 0 22px}.ulc-option{display:flex;align-items:center;gap:13px;width:100%;padding:15px;border:1px solid #e7e8eb;border-radius:14px;background:#fff;color:#17191d;text-align:left;margin-top:10px;cursor:pointer}.ulc-option:hover{background:#f7f8fa;border-color:#c9cbd0}.ulc-option>span:nth-child(2){flex:1}.ulc-option b,.ulc-option small{display:block}.ulc-option small{font-size:12px;color:#777;margin-top:4px}.ulc-option>span:last-child{font-size:20px;color:#888}.ulc-icon{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#202124;color:#fff;font-weight:800}.ulc-discord{background:#5865f2}';
    document.head.append(style);document.body.append(modal);
    const open=()=>{modal.hidden=false;modal.querySelector("[data-ulc-tend]").focus()};
    const close=()=>{modal.hidden=true};
    document.addEventListener("click",e=>{
      const trigger=e.target.closest('#discord-login');
      if(trigger&&!allowDiscordClick){e.preventDefault();e.stopImmediatePropagation();open();return}
      if(e.target.closest("[data-ulc-close]")){close();return}
      if(e.target.closest("[data-ulc-tend]")){close();location.href=returnUrl;return}
      if(e.target.closest("[data-ulc-discord]")){close();const target=document.querySelector('#discord-login');if(target){allowDiscordClick=true;target.click();allowDiscordClick=false}}
    },true);
    document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!modal.hidden)close()});
  })();

  init();
})();