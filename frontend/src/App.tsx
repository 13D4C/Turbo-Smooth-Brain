import { ErrorBoundary, For, Show, Suspense, createEffect, createMemo, createSignal, lazy, on, onCleanup, onMount } from "solid-js";
import { api, ApiError, time } from "./api";
import type { History, ImagePreview, Room, RoomSummary, User } from "./types";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Brain, Icon, type IconName } from "./components/Icons";
import { authPath, currentPage, leaderboardPath, returnPath, roomCode, roomPath } from "./navigation";
import type { Credentials } from "./pages/AuthPage";
import { ThemeToggle } from "./components/ThemeToggle";
import { AnimatedRegion } from "./components/AnimatedRegion";
import { RoundHistoryItem } from "./components/RoundHistoryItem";
import { startPolling } from "./polling";
import { historyVersion, mergeRoom } from "./room-state";

const AuthPage = lazy(() => import("./pages/AuthPage").then(module => ({ default: module.AuthPage })));
const CreateRoomPage = lazy(() => import("./pages/CreateRoomPage").then(module => ({ default: module.CreateRoomPage })));
const LeaderboardPage = lazy(() => import("./pages/LeaderboardPage").then(module => ({ default: module.LeaderboardPage })));
const RoundComments = lazy(() => import("./components/RoundComments").then(module => ({ default: module.RoundComments })));
const ImageViewer = lazy(() => import("./components/ImageViewer").then(module => ({ default: module.ImageViewer })));

type Modal = "rules" | "surrender" | "end" | "leave" | null;
const stages = { waiting: "รอเพื่อน", choosing: "รอตั้งหัวข้อ", guessing: "กำลังทาย", finished: "พักสมอง" };
const outcomes = { playing: "กำลังคิด…", solved: "ตอบถูกแล้ว", surrendered: "ยอมแพ้แล้ว", ended: "จบรอบโดยเจ้าของห้อง" };

function Wordmark(props: { small?: boolean }) {
  return <span class={`wordmark ${props.small ? "wordmark-small" : ""}`} aria-label="Turbo Smooth Brain"><span class="text-google-blue">T</span><span class="text-google-red">u</span><span class="text-google-yellow">r</span><span class="text-google-blue">b</span><span class="text-google-green">o</span><span class="wordmark-rest"> Smooth Brain</span><span class="wordmark-dot">.</span></span>;
}
function Avatar(props: { user: User; index?: number; large?: boolean }) {
  return <span class={`avatar avatar-${(props.index || 0) % 4} ${props.large ? "avatar-large" : ""}`} aria-hidden="true">{props.user.name.slice(0, 1).toLocaleUpperCase("th")}</span>;
}

export default function App() {
  const [user, setUser] = createSignal<User | null>(null);
  const [initializing, setInitializing] = createSignal(true);
  const [room, setRoom] = createSignal<Room | null>(null);
  const [selectedCode, setSelectedCode] = createSignal("");
  const [rooms, setRooms] = createSignal<RoomSummary[]>([]);
  const [page, setPage] = createSignal(currentPage());
  const [authReturn, setAuthReturn] = createSignal(returnPath());
  const [leaderboardRoom, setLeaderboardRoom] = createSignal(roomCode() || "");
  const [tab, setTab] = createSignal<"game" | "history">("game");
  const [modal, setModal] = createSignal<Modal>(null);
  const [imagePreview, setImagePreview] = createSignal<ImagePreview | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [offline, setOffline] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [code, setCode] = createSignal("");
  const [topic, setTopic] = createSignal("");
  const [hint, setHint] = createSignal("");
  const [answer, setAnswer] = createSignal("");
  const [checkingAnswer, setCheckingAnswer] = createSignal(false);
  const [histories, setHistories] = createSignal<History[]>([]);
  const [panelLoading, setPanelLoading] = createSignal(false);
  const [tick, setTick] = createSignal(performance.now());
  const [visible, setVisible] = createSignal(document.visibilityState !== "hidden");
  const [clock, setClock] = createSignal({ server: Date.now(), monotonic: performance.now() });
  const serverNow = () => clock().server + tick() - clock().monotonic;
  const isHost = createMemo(() => !!room() && room()?.host_id === user()?.id);
  const isChooser = createMemo(() => !!room() && room()?.chooser_id === user()?.id);
  const resultsByUser = createMemo(() => new Map(room()?.results.map(result => [result.user_id, result])));
  const myResult = createMemo(() => resultsByUser().get(user()?.id || ""));
  const myElapsed = () => room()?.stage === "guessing" && myResult()?.outcome === "playing" ? Math.max(0, serverNow() - (room()?.started_at || serverNow())) : 0;
  const panelKey = createMemo(() => `${room()?.code || ""}:${historyVersion(room())}:${tab()}`);
  const pageMotionKey = createMemo(() => initializing() ? "loading" : page() === "leaderboard" ? `leaderboard:${leaderboardRoom()}` : `${page()}:${room()?.code || "home"}`);
  let dialog!: HTMLDialogElement;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let panelRequest = 0;

  function notify(text: string) {
    setMessage(text); clearTimeout(toastTimer); toastTimer = setTimeout(() => setMessage(""), 3500);
  }
  function openModal(value: Modal) { setError(""); setModal(value); }
  function navigate(path: string, replace = false) {
    if (`${location.pathname}${location.search}` !== path) window.history[replace ? "replaceState" : "pushState"]({}, "", path);
    setError(""); setModal(null); setImagePreview(null); setAuthReturn(returnPath()); setPage(currentPage());
    setLeaderboardRoom(page() === "leaderboard" ? roomCode() || "" : "");
    window.scrollTo(0, 0);
  }
  function requireLogin(next = selectedCode() ? roomPath(selectedCode()) : "/", replace = false) {
    navigate(authPath("login", next), replace);
  }
  function openLeaderboard(code = page() === "leaderboard" ? leaderboardRoom() : selectedCode(), replace = false) {
    if (!user()) requireLogin(leaderboardPath(code), replace);
    else navigate(leaderboardPath(code), replace);
  }
  function leaderboardLogin() {
    setUser(null); requireLogin(leaderboardPath(leaderboardRoom()), true);
  }
  async function resumeAfterAuth() {
    const next = authReturn();
    if (next === "/leaderboard" || next.startsWith("/leaderboard?")) { navigate(next, true); return; }
    const nextCode = next.startsWith("/?") ? roomCode(next.slice(1)) : null;
    if (nextCode) {
      try { await enterRoom(await api<Room>(`/rooms/${nextCode}/join`, {}), true); }
      catch (e) { setCode(nextCode); await home(true); throw e; }
    }
    else if (next === "/rooms/new") navigate(next, true);
    else await home(true);
  }
  async function authenticate(credentials: Credentials) {
    const nextUser = await api<User>(`/auth/${page() === "register" ? "register" : "login"}`, credentials);
    setUser(nextUser);
    await resumeAfterAuth();
  }
  function acceptRoom(next: Room) {
    if (next.code !== selectedCode()) return;
    const current = room();
    if (current?.code === next.code && next.revision < current.revision) return;
    if (current?.round !== next.round) { setTopic(""); setHint(""); setAnswer(""); }
    setClock({ server: next.server_now, monotonic: performance.now() }); setTick(performance.now());
    setRoom(mergeRoom(current, next)); setOffline(false);
  }
  async function loadRooms() {
    try { setRooms(await api<RoomSummary[]>("/rooms")); } catch (e) { setError(e instanceof Error ? e.message : "โหลดห้องไม่สำเร็จ"); }
  }
  async function run(action: () => Promise<void>) {
    if (busy()) return;
    setBusy(true); setError("");
    try { await action(); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        if (page() !== "login" && page() !== "register") requireLogin(page() === "leaderboard" ? leaderboardPath(leaderboardRoom()) : page() === "create" ? "/rooms/new" : undefined, true);
      }
      setError(e instanceof Error ? e.message : "เกิดข้อผิดพลาด ลองใหม่อีกครั้งนะ");
      if (e instanceof ApiError && e.status === 409 && selectedCode()) {
        try { acceptRoom(await api<Room>(`/rooms/${selectedCode()}`)); } catch {                                 }
      }
    } finally { setBusy(false); }
  }
  async function enterRoom(next: Room, replace = false) {
    setSelectedCode(next.code); setRoom(null); setTab("game"); setHistories([]);
    acceptRoom(next);
    navigate(roomPath(next.code), replace);
  }
  function join() {
    if (!/^[A-Z2-9]{6}$/.test(code())) { setError("กรอกรหัสห้อง 6 ตัวให้ครบก่อนนะ"); return; }
    if (!user()) { requireLogin(roomPath(code())); return; }
    void run(async () => enterRoom(await api<Room>(`/rooms/${code()}/join`, {})));
  }
  function create() {
    if (!user()) requireLogin("/rooms/new"); else navigate("/rooms/new");
  }
  async function action(path: string, data: object = {}) {
    const r = room(); if (!r) return;
    acceptRoom(await api<Room>(`/rooms/${r.code}/${path}`, { round: r.round, ...data }));
  }
  function submitAnswer() {
    void run(async () => {
      const submittedRoom = room();
      if (!submittedRoom) return;
      setCheckingAnswer(true);
      try {
        await action("guess", { answer: answer() });
        if (room()?.code === submittedRoom.code && room()?.round === submittedRoom.round) setAnswer("");
        notify("ถูกต้อง! บันทึกเวลารอบนี้แล้ว");
      } finally { setCheckingAnswer(false); }
    });
  }
  async function home(replace = false) {
    setSelectedCode(""); setRoom(null); navigate("/", replace);
    if (user()) await loadRooms();
  }
  async function syncRoute() {
    setError(""); setModal(null); setImagePreview(null); setAuthReturn(returnPath()); setPage(currentPage());
    setLeaderboardRoom(page() === "leaderboard" ? roomCode() || "" : "");
    if (page() === "login" || page() === "register") {
      if (user()) await resumeAfterAuth();
    } else if (page() === "create") {
      if (!user()) requireLogin("/rooms/new", true);
    } else if (page() === "leaderboard") {
      if (!user()) requireLogin(leaderboardPath(leaderboardRoom()), true);
    } else {
      const queryCode = roomCode();
      if (queryCode) {
        setCode(queryCode);
        if (!user()) requireLogin(roomPath(queryCode), true);
        else await enterRoom(await api<Room>(`/rooms/${queryCode}/join`, {}), true);
      } else await home(true);
    }
  }
  async function copyCode() {
    try { await navigator.clipboard.writeText(`${location.origin}/?room=${room()!.code}`); notify("คัดลอกลิงก์ชวนเพื่อนแล้ว"); }
    catch { notify(`รหัสห้อง: ${room()!.code}`); }
  }

  onMount(() => {
    let disposed = false;
    const visibilityChanged = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", visibilityChanged);
    void (async () => {
      try {
        try { const me = await api<User>("/auth/me"); if (disposed) return; setUser(me); }
        catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; }
        if (!disposed) await syncRoute();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          setUser(null);
          requireLogin(page() === "leaderboard" ? leaderboardPath(leaderboardRoom()) : page() === "create" ? "/rooms/new" : roomCode() ? roomPath(roomCode()!) : undefined, true);
        }
        setError(e instanceof Error ? e.message : "โหลดข้อมูลไม่สำเร็จ");
      } finally { if (!disposed) setInitializing(false); }
    })();
    const back = () => { void run(syncRoute); };
    window.addEventListener("popstate", back);
    onCleanup(() => { disposed = true; clearTimeout(toastTimer); window.removeEventListener("popstate", back); document.removeEventListener("visibilitychange", visibilityChanged); });
  });

  const clockActive = createMemo(() => visible() && page() === "home" && tab() === "game" && (room()?.stage === "guessing" || (room()?.stage === "finished" && !!room()?.next_round_at)));
  createEffect(() => {
    if (!clockActive()) return;
    setTick(performance.now());
    const timer = setInterval(() => setTick(performance.now()), 1000);
    onCleanup(() => clearInterval(timer));
  });
  createEffect(on(() => `${user()?.id || ""}:${selectedCode()}`, key => {
    const [id, activeCode] = key.split(":");
    if (!id || !activeCode) return;
    const poll = startPolling(async signal => {
      const next = await api<Room>(`/rooms/${activeCode}`, undefined, signal);
      if (!signal.aborted) acceptRoom(next);
    }, { interval: 1000, leading: false, onError: error => {
      if (activeCode !== selectedCode()) return;
      setOffline(true);
      if (error instanceof ApiError && error.status === 401) { setUser(null); requireLogin(page() === "leaderboard" ? leaderboardPath(leaderboardRoom()) : page() === "create" ? "/rooms/new" : roomPath(activeCode), true); setError(error.message); }
      if (error instanceof ApiError && error.status === 403) {
        if (page() === "leaderboard") { setSelectedCode(""); setRoom(null); }
        else void home();
        notify("คุณไม่ได้อยู่ในห้องนี้แล้ว");
      }
    } });
    onCleanup(poll.stop);
  }));

  createEffect(() => {
    const titles = { home: "", login: "เข้าสู่ระบบ", register: "สมัครสมาชิก", create: "สร้างห้องใหม่", leaderboard: "ลีดเดอร์บอร์ด" };
    document.title = `${titles[page()] ? `${titles[page()]} · ` : ""}Turbo Smooth Brain`;
  });

  createEffect(() => {
    if (!dialog) return;
    if (modal() && !dialog.open) dialog.showModal();
    if (!modal() && dialog.open) dialog.close();
  });
  createEffect(() => {
    const [activeCode, , activeTab] = panelKey().split(":");
    if (!activeCode || activeTab !== "history" || page() !== "home") return;
    const request = ++panelRequest; setPanelLoading(true);
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const promise = api<History[]>(`/rooms/${activeCode}/history`, undefined, controller.signal);
    promise.then(data => {
      if (controller.signal.aborted || request !== panelRequest || selectedCode() !== activeCode) return;
      setHistories(previous => data.map(history => previous.find(existing => existing.round === history.round) || history));
    }).catch(e => { if (!controller.signal.aborted && request === panelRequest) setError(e.message); }).finally(() => { if (!controller.signal.aborted && request === panelRequest) setPanelLoading(false); });
  });

  return <div class="app-shell">
    <header class="site-header">
      <button class="brand-button" onClick={() => void home()} aria-label="กลับหน้าหลัก"><Wordmark small /></button>
      <nav class="header-nav" aria-label="เมนูหลัก">
        <button class="nav-text" onClick={() => openModal("rules")}>วิธีเล่น</button>
        <a class="leaderboard-nav-link" href={leaderboardPath(page() === "leaderboard" ? leaderboardRoom() : selectedCode())} aria-current={page() === "leaderboard" ? "page" : undefined} aria-label="ลีดเดอร์บอร์ด" onClick={event => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); if (!busy()) openLeaderboard(); }}><Icon name="trophy" size={18} /><span>อันดับ</span></a>
        <ThemeToggle />
        <span class="nav-divider" />
        <Show when={user()} fallback={<Button size="sm" class="login-button" disabled={initializing() || busy()} onClick={() => { if (page() !== "login" && page() !== "register") requireLogin(page() === "create" ? "/rooms/new" : undefined); }}><Icon name="lock" size={16} />เข้าสู่ระบบ</Button>}>
          <div class="account"><Avatar user={user()!} /><span>{user()!.name}</span><Button variant="ghost" size="icon" aria-label="ออกจากระบบ" title="ออกจากระบบ" disabled={busy()} onClick={() => void run(async () => { await api("/auth/logout", {}); setUser(null); setRooms([]); await home(); })}><Icon name="logout" size={18} /></Button></div>
        </Show>
      </nav>
    </header>

    <Show when={error() && !modal() && (page() === "home" || page() === "leaderboard")}><div class="notice error-notice" role="alert"><Icon name="info" /><span>{error()}</span><button aria-label="ปิดข้อความ" onClick={() => setError("")}><Icon name="close" size={18} /></button></div></Show>
    <Show when={offline() && room() && page() === "home"}><div class="notice" role="status"><Icon name="info" />การเชื่อมต่อขาดหาย กำลังเชื่อมใหม่… เวลาจริงยังเดินบนเซิร์ฟเวอร์</div></Show>

    <AnimatedRegion animationKey={pageMotionKey()} class="route-content">
    <ErrorBoundary fallback={<main class="loading-page"><Icon name="info" /><p>โหลดหน้านี้ไม่สำเร็จ ลองรีเฟรชอีกครั้ง</p><Button onClick={() => window.location.reload()}>รีเฟรชหน้า</Button></main>}>
    <Suspense fallback={<main class="loading-page"><span class="loader" /><p>กำลังเปิดหน้า…</p></main>}>
    <Show when={!initializing()} fallback={<main class="loading-page"><span class="loader" /><p>กำลังเรียกเซลล์สมอง…</p></main>}>
      <Show when={page() === "leaderboard"} fallback={
      <Show when={page() === "home"} fallback={
        <Show when={page() === "create"} fallback={<AuthPage registering={page() === "register"} busy={busy()} error={error()} loginHref={authPath("login", authReturn())} registerHref={authPath("register", authReturn())} onNavigate={navigate} onBack={() => void home()} onSubmit={credentials => void run(() => authenticate(credentials))} />}>
          <CreateRoomPage busy={busy()} error={error()} onBack={() => void home()} onSubmit={name => void run(async () => enterRoom(await api<Room>("/rooms", { name })))} />
        </Show>
      }>
      <Show when={room()} fallback={<main class="home-page">
        <section class="hero">
          <div class="hero-label"><span class="four-colors"><i/><i/><i/><i/></span> MULTIPLAYER PARTY GAME</div>
          <Brain class="hero-brain" />
          <h1><Wordmark /></h1>
          <h2>สมองเรียบ<span class="text-google-blue">.</span> เกมไม่เรียบ<span class="text-google-red">.</span></h2>
          <p class="hero-description">เกมทายหัวข้อที่ความคิดถึงอาจไม่ช่วย<br class="mobile-break" /> แต่ความคิดช้า… มีบันทึกแน่นอน</p>
          <form class="join-search" onSubmit={e => { e.preventDefault(); join(); }}>
            <Icon name="search" size={23} />
            <input aria-label="รหัสห้อง" value={code()} onInput={e => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6))} placeholder="ใส่รหัสห้อง 6 ตัว แล้วไปป่วนเพื่อน" maxlength={6} autocomplete="off" spellcheck={false} />
            <Button type="submit" disabled={busy()}>เข้าร่วมห้อง</Button>
          </form>
          <div class="hero-actions"><Button variant="secondary" onClick={create} disabled={busy()}><Icon name="plus" size={18} />สร้างห้องใหม่</Button><Button variant="ghost" onClick={() => openModal("rules")}><Icon name="info" size={18} />เล่นยังไงนะ?</Button></div>
          <p class="hero-footnote"><Icon name="users" size={15} /> เล่นกับเพื่อน 2–12 คน <span>·</span> ไม่ต้องดาวน์โหลด <span>·</span> หัวข้อห้ามซ้ำ</p>
        </section>

        <Show when={user()}>
          <section class="my-rooms content-width"><div class="section-title"><h3>กลับไปป่วนห้องเดิม</h3><span>{rooms().length} ห้องของคุณ</span></div>
            <Show when={rooms().length} fallback={<div class="empty-room"><div class="icon-tile blue"><Icon name="users" size={23} /></div><div><strong>แก๊งพร้อมหรือยัง?</strong><p>สร้างห้องแรก แล้วส่งรหัสชวนเพื่อนมาเล่นกัน</p></div><Button variant="outline" onClick={create}>สร้างห้อง</Button></div>}>
              <div class="room-list"><For each={rooms()}>{(r, i) => <button class="room-card" disabled={busy()} onClick={() => void run(async () => enterRoom(await api<Room>(`/rooms/${r.code}/join`, {})))}><div class={`icon-tile ${["blue", "green", "yellow", "red"][i() % 4]}`}><Icon name="users" /></div><div class="room-card-body"><strong>{r.name}</strong><span>{r.code} <span class="mid-dot">·</span> {r.players}/12 คน</span></div><span class="status-pill">{stages[r.stage]}</span></button>}</For></div>
            </Show>
          </section>
        </Show>

        <section class="how-section content-width" id="how-to-play"><div class="section-title"><h3>กติกาง่าย ๆ ความอายล้วน ๆ</h3><span>HOW IT WORKS</span></div>
          <div class="how-grid"><For each={[
            { color: "blue", icon: "shuffle", title: "สุ่มหนึ่งคน ตั้งหนึ่งคำ", text: "คนที่ถูกสุ่มเลือกหัวข้อลับ จะให้คำใบ้หรือคุยใบ้กับเพื่อนก็ได้" },
            { color: "red", icon: "clock", title: "คิดไม่ออก เวลาก็เดิน", text: "เพื่อนทุกคนต้องทายให้ตรง ตอบถูกเวลาเป็นศูนย์ แต่สถิติยังอยู่" },
            { color: "yellow", icon: "trophy", title: "ยอมแพ้ได้ จำไว้ด้วย", text: "ยอมแพ้หนึ่งครั้ง สะสมหนึ่งแต้ม ชิงตำแหน่งตัวตึงประจำห้อง" },
          ]}>{item => <article class="how-card"><div class={`icon-tile ${item.color}`}><Icon name={item.icon as IconName} size={24} /></div><h4>{item.title}</h4><p>{item.text}</p></article>}</For></div>
        </section>
        <div class="home-tagline"><Icon name="sparkle" size={17} /><span>ไม่ต้องเก่งที่สุด แค่ช้ากว่าเพื่อน… ก็ขึ้นลีดเดอร์บอร์ดได้</span></div>
      </main>}>
        <main class="lobby-page content-width">
          <div class="lobby-heading"><div><button class="breadcrumb" onClick={() => void home()}>ห้องของคุณ</button><h1>{room()!.name}</h1><p><Icon name="users" size={16} /> {room()!.players.length}/12 ผู้เล่น <span>·</span> รอบที่ {room()!.round} <span>·</span> <span class="text-google-green">{stages[room()!.stage]}</span></p></div><button class="invite-code" onClick={() => void copyCode()} title="คัดลอกลิงก์ชวนเพื่อน"><span>รหัสชวนเพื่อน</span><strong>{room()!.code}</strong><Icon name="copy" size={18} /></button></div>
          <nav class="lobby-tabs" aria-label="ข้อมูลห้อง">
            <button aria-pressed={tab() === "game"} classList={{ active: tab() === "game" }} onClick={() => { setError(""); setTab("game"); }}><Icon name="sparkle" size={18} />ห้องเล่นเกม</button>
            <a href={leaderboardPath(room()!.code)} onClick={event => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); openLeaderboard(room()!.code); }}><Icon name="trophy" size={18} />ลีดเดอร์บอร์ด</a>
            <button aria-pressed={tab() === "history"} classList={{ active: tab() === "history" }} onClick={() => { setError(""); setTab("history"); }}><Icon name="history" size={18} />ประวัติหัวข้อ</button>
            <button class="leave-tab" onClick={() => openModal("leave")} title="ออกจากห้อง"><Icon name="logout" size={18} /><span>ออกจากห้อง</span></button>
          </nav>

          <AnimatedRegion animationKey={tab()} class="tab-content">
          <Show when={tab() === "game"}>
            <div class="game-layout"><section class="game-card">
              <div class="game-card-top"><span class="eyebrow">{room()!.stage === "waiting" ? "THE GANG'S ALL HERE?" : `ROUND ${String(room()!.round).padStart(2, "0")}`}</span><span class={`status-pill stage-${room()!.stage}`}>{stages[room()!.stage]}</span></div>
              <Show when={room()!.stage === "waiting"}><div class="game-center"><Brain /><h2>รวมพลคนสมองเรียบ</h2><p>ส่งรหัส <strong>{room()!.code}</strong> ให้เพื่อน<br/>มีอย่างน้อย 2 คนก็เริ่มป่วนกันได้เลย</p><Show when={isHost()} fallback={<div class="soft-note">รอเจ้าของห้องกดเริ่มเกม</div>}><Button disabled={busy() || room()!.players.length < 2} onClick={() => void run(() => action("next"))}><Icon name="shuffle" />สุ่มคนตั้งหัวข้อ</Button><Show when={room()!.players.length < 2}><span class="small-note">รอเพื่อนอีกอย่างน้อย 1 คน</span></Show></Show></div></Show>
              <Show when={room()!.stage === "choosing"}>
                <Show when={isChooser()} fallback={<div class="game-center"><div class="choosing-animation"><Icon name="shuffle" size={36}/></div><span class="eyebrow">ผู้โชคดีประจำรอบนี้</span><h2>{room()!.players.find(p => p.id === room()!.chooser_id)?.name}</h2><p>กำลังเลือกหัวข้อที่จะทำให้ทุกคนคิดหนัก<br/>ตอนนี้ยังไม่เริ่มจับเวลา</p><Show when={isHost()}><Button variant="outline" disabled={busy()} onClick={() => void run(() => action("skip"))}>สุ่มคนใหม่</Button></Show></div>}>
                  <form class="topic-form" onSubmit={e => { e.preventDefault(); void run(async () => { await action("topic", { topic: topic(), hint: hint() }); setTopic(""); }); }}><div class="icon-tile yellow"><Icon name="crown" size={26}/></div><h2>ตาคุณแล้ว คนตั้งหัวข้อ!</h2><p>เลือกคำที่เพื่อนต้องทาย ห้ามใช้หัวข้อที่เคยเล่นแล้ว</p><label for="topic">หัวข้อลับ <span>*</span></label><Input id="topic" value={topic()} onInput={e => setTopic(e.currentTarget.value)} required maxlength={100} placeholder="เช่น แมวส้มครองโลก" autocomplete="off" /><label for="hint">คำใบ้ <span class="optional">ไม่ใส่ก็ได้</span></label><Input id="hint" value={hint()} onInput={e => setHint(e.currentTarget.value)} maxlength={160} placeholder="ช่วยเพื่อนสักนิด เช่น สัตว์ที่คิดจะยึดโลก" /><div class="soft-note"><Icon name="lock" size={17}/>หัวข้อจะถูกซ่อนไว้จนกว่าจะจบรอบ</div><Button type="submit" disabled={busy() || !topic().trim()}><Icon name="clock" size={18} />เริ่มจับเวลาเพื่อน</Button></form>
                </Show>
              </Show>
              <Show when={room()!.stage === "guessing"}>
                <Show when={isChooser()} fallback={<div class="guess-area"><div class="hint-box"><span>คำใบ้จาก {room()!.players.find(p => p.id === room()!.chooser_id)?.name}</span><p>{room()!.hint || "ไม่มีคำใบ้… ลองถามเพื่อนที่ตั้งหัวข้อดูนะ"}</p></div><Show when={myResult()?.outcome === "playing"} fallback={<div class="resolved"><div class={`icon-tile ${myResult()?.outcome === "solved" ? "green" : "yellow"}`}><Icon name={myResult()?.outcome === "solved" ? "check" : "flag"} size={30}/></div><h2>{myResult()?.outcome === "solved" ? "สมองทำงานแล้ว!" : "พักสมองสักรอบ"}</h2><div class="reset-timer">00:00:00</div><p>บันทึกเวลารอบนี้ <strong>{time(myResult()?.elapsed_ms || 0)}</strong><br/>รอเพื่อนคนอื่นอีกนิดนะ</p></div>}><span class="eyebrow timer-label">เวลาที่คุณใช้คิด</span><div class="big-timer" role="timer" aria-label={`เวลาที่ใช้ ${time(myElapsed())}`}>{time(myElapsed())}</div><div class="timer-units"><span>ชั่วโมง</span><span>นาที</span><span>วินาที</span></div><form class="answer-form" aria-busy={checkingAnswer()} onSubmit={event => { event.preventDefault(); submitAnswer(); }}>
                    <Input aria-label="คำตอบของคุณ" value={answer()} onInput={event => setAnswer(event.currentTarget.value)} placeholder="พิมพ์หัวข้อที่คุณคิดว่าใช่…" maxlength={100} required autocomplete="off" disabled={checkingAnswer()} />
                    <Button type="submit" disabled={busy() || offline() || !answer().trim()}>
                      {checkingAnswer() ? "กำลังตรวจคำตอบ…" : "ส่งคำตอบ"}
                    </Button>
                  </form><Button variant="ghost" class="surrender-button" disabled={busy() || offline()} onClick={() => openModal("surrender")}><Icon name="flag" size={17}/> ยอมแพ้รอบนี้ (+1 แต้ม)</Button><p class="small-note">ตอบผิดไม่เป็นไร เวลายังเดินต่อจนกว่าจะถูกหรือยอมแพ้</p></Show></div>}>
                  <div class="game-center"><div class="icon-tile blue"><Icon name="crown" size={28}/></div><span class="eyebrow">คุณเป็นคนตั้งหัวข้อ</span><h2 class="secret-topic">{room()!.topic}</h2><p>รอดูความพยายามของเพื่อน ๆ<br/>รอบนี้คุณไม่ถูกจับเวลา</p><div class="progress-summary">{room()!.results.filter(r => r.outcome !== "playing").length} / {room()!.results.length} คน จบรอบแล้ว</div></div>
                </Show>
                <Show when={isHost()}><div class="host-controls"><span><Icon name="crown" size={15}/> เจ้าของห้อง</span><Button variant="ghost" size="sm" disabled={busy()} onClick={() => openModal("end")}>จบรอบนี้</Button></div></Show>
              </Show>
              <Show when={room()!.stage === "finished"}><div class="game-center round-finished"><div class="icon-tile green"><Icon name="check" size={30}/></div><span class="eyebrow">เฉลยหัวข้อรอบนี้</span><h2 class="secret-topic">{room()!.topic}</h2><p>บันทึกสถิติทุกคนแล้ว หัวข้อนี้ใช้ซ้ำไม่ได้อีก</p><div class="round-results"><For each={room()!.results}>{r => <div><span>{r.name}</span><span class={`result-text ${r.outcome}`}>{outcomes[r.outcome]}</span><strong>{time(r.elapsed_ms)}</strong></div>}</For></div><Show when={room()!.next_round_at}><div class="next-round-note"><Icon name="shuffle" size={18}/>สุ่มคนถัดไปใน {Math.max(0, Math.ceil((room()!.next_round_at! - serverNow()) / 1000))} วินาที</div><Show when={isHost()}><Button variant="outline" disabled={busy()} onClick={() => void run(() => action("next"))}>พร้อมแล้ว เริ่มรอบถัดไป</Button></Show></Show></div></Show>
            </section>
            <aside class="players-panel"><div class="panel-heading"><h3>แก๊งสมองเรียบ</h3><span>{room()!.players.length} คน</span></div><div class="players-list"><For each={room()!.players}>{(p, index) => {
              const result = () => resultsByUser().get(p.id);
              const running = () => room()!.stage === "guessing" && result()?.outcome === "playing";
              return <div class="player-row" classList={{ "is-me": p.id === user()?.id }}><Avatar user={p} index={index()}/><div class="player-name"><strong>{p.name}{p.id === user()?.id && <span class="you-label">คุณ</span>}</strong><span>{p.id === room()!.chooser_id ? "คนตั้งหัวข้อ" : result() ? outcomes[result()!.outcome] : "พร้อมป่วน"}</span></div><Show when={p.id === room()!.host_id}><Icon name="crown" size={15} class="host-crown"/></Show><Show when={running()}><span class="player-timer">{time(Math.max(0, serverNow() - (room()!.started_at || serverNow())))}</span></Show><Show when={result()?.outcome === "solved"}><Icon name="check" size={18} class="text-google-green"/></Show><Show when={result()?.outcome === "surrendered"}><Icon name="flag" size={17} class="text-google-red"/></Show></div>;
            }}</For></div><button class="invite-link" onClick={() => void copyCode()}><Icon name="plus" size={17}/>ชวนเพื่อนเข้าห้อง</button><div class="player-tip"><Icon name="info" size={18}/><p>ปิดหน้าหรือรีเฟรช เวลาไม่หยุด<br/>สมองพักได้ แต่สถิติไม่พักนะ</p></div></aside></div>
            <Show when={room()!.stage === "guessing" || room()!.stage === "finished"}><Show when={user()} keyed>{currentUser => <ErrorBoundary fallback={<div class="comments-empty" role="alert">โหลดคอมเมนต์ไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง</div>}><Suspense fallback={<div class="comments-empty" role="status">กำลังโหลดคอมเมนต์…</div>}><RoundComments code={room()!.code} round={room()!.round} user={currentUser} onViewImage={setImagePreview} /></Suspense></ErrorBoundary>}</Show></Show>
          </Show>

          <Show when={tab() === "history"}>
            <section class="data-panel">
              <div class="data-heading"><div><h2>เรื่องเก่า เล่าแล้วห้ามซ้ำ</h2><p>เปิดแต่ละโจทย์เพื่อดูสถิติ รูป และคอมเมนต์ย้อนหลัง หรือคอมเมนต์เพิ่มได้เลย</p></div><span class="status-pill">{histories().length} หัวข้อ</span></div>
              <Show when={!panelLoading() || histories().length > 0} fallback={<div class="empty-state"><span class="loader" />กำลังเปิดแฟ้มสมอง…</div>}>
                <div class="history-list"><Show when={user()} keyed>{currentUser => <For each={histories()} fallback={<div class="empty-state"><Icon name="history" size={40} /><h3>ยังไม่มีเรื่องเก่า</h3><p>จบรอบแรกแล้ว หัวข้อกับคอมเมนต์จะมาอยู่ตรงนี้</p></div>}>{history => <RoundHistoryItem history={history} code={room()!.code} user={currentUser} onViewImage={setImagePreview} />}</For>}</Show></div>
              </Show>
            </section>
          </Show>
          </AnimatedRegion>
        </main>
      </Show>
      </Show>
      }>
        <Show when={user()} keyed>{currentUser => <LeaderboardPage code={leaderboardRoom()} user={currentUser} busy={busy()} onSelectRoom={openLeaderboard} onHome={() => void home()} onCreate={create} onUnauthorized={leaderboardLogin} onPlay={code => void run(async () => enterRoom(await api<Room>(`/rooms/${code}/join`, {})))} />}</Show>
      </Show>
    </Show>

    </Suspense>
    </ErrorBoundary>
    </AnimatedRegion>

    <footer class="site-footer"><div><span class="four-colors"><i/><i/><i/><i/></span><span>Turbo Smooth Brain</span><span class="footer-separator">·</span><span>สร้างมาเพื่อใช้เวลากับเพื่อน</span></div><button onClick={() => openModal("rules")}>กติกาการเล่น</button></footer>
    <Show when={message()}><div class="toast" role="status"><Icon name="check" size={18}/>{message()}</div></Show>

    <Show when={imagePreview()} keyed>{image => <ErrorBoundary fallback={<div class="toast" role="alert"><span>เปิดรูปไม่ได้</span><a class="underline" href={image.url} target="_blank" rel="noopener noreferrer">เปิดรูปต้นฉบับ</a><Button variant="ghost" size="icon" aria-label="ปิดข้อความ" onClick={() => setImagePreview(null)}><Icon name="close" /></Button></div>}><Suspense fallback={<div class="toast" role="status">กำลังเปิดรูป…</div>}><ImageViewer image={image} onClose={() => setImagePreview(null)} /></Suspense></ErrorBoundary>}</Show>

    <dialog ref={dialog} class="app-dialog" onClose={() => setModal(null)} onCancel={() => setModal(null)} onClick={e => { if (e.target === dialog) { const b = dialog.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) setModal(null); } }} aria-labelledby="dialog-title">
      <button class="dialog-close" aria-label="ปิด" onClick={() => setModal(null)}><Icon name="close"/></button>
      <Show when={modal() === "rules"}><div class="icon-tile yellow"><Icon name="sparkle" size={25}/></div><h2 id="dialog-title">วิธีทำให้สมองไม่เรียบ</h2><ol class="rules-list"><li><strong>รวมแก๊ง</strong> สมัครสมาชิก สร้างห้อง แล้วส่งรหัส 6 ตัวให้เพื่อน</li><li><strong>สุ่มคนตั้งหัวข้อ</strong> คนที่ถูกสุ่มเลือกคำลับ จะใส่คำใบ้หรือคุยใบ้กับเพื่อนก็ได้</li><li><strong>ทายให้ตรง</strong> เมื่อหัวข้อถูกส่ง เวลาของคนอื่นเริ่มเดินพร้อมกันจากเซิร์ฟเวอร์</li><li><strong>ตอบถูกหรือยอมแพ้</strong> ตอบถูกเวลาบนหน้าจอกลับเป็นศูนย์ เวลาที่ใช้ถูกเก็บสะสม ยอมแพ้เพิ่มอีก 1 แต้ม</li><li><strong>วนรอบใหม่</strong> ทุกคนจบแล้วเฉลยหัวข้อ พัก 8 วินาที และสุ่มคนใหม่ที่ไม่ใช่คนก่อน</li><li><strong>ขึ้นหอเกียรติยศ</strong> ดูว่าใครใช้เวลามากที่สุด หรือใครยอมแพ้บ่อยที่สุดได้ในห้อง</li></ol><p class="soft-note">หัวข้อเดิมใช้ซ้ำไม่ได้ในห้องเดียวกัน · รีเฟรชหรือปิดหน้า เวลาก็ยังเดิน</p><Button class="w-full" onClick={() => setModal(null)}>เข้าใจแล้ว สมองพร้อม!</Button></Show>
      <Show when={modal() === "surrender" || modal() === "end" || modal() === "leave"}><div class={`icon-tile ${modal() === "surrender" ? "yellow" : "red"}`}><Icon name={modal() === "surrender" ? "flag" : "logout"} size={26}/></div><h2 id="dialog-title">{modal() === "surrender" ? "พักสมองรอบนี้?" : modal() === "end" ? "จบรอบให้ทุกคน?" : "ออกจากแก๊งนี้?"}</h2><p class="modal-description">{modal() === "surrender" ? "บันทึกเวลาที่คุณใช้ และเพิ่มแต้มยอมแพ้ 1 แต้ม กดซ้ำในรอบเดียวกันไม่ได้" : modal() === "end" ? "บันทึกเวลาคนที่ยังทายอยู่แล้วเฉลยหัวข้อ การจบรอบโดยเจ้าของห้องไม่เพิ่มแต้มยอมแพ้ให้ใคร" : "สถิติเดิมยังอยู่ คุณกลับเข้ามาใหม่ด้วยรหัสห้องได้ ออกจากห้องได้เมื่อไม่ได้กำลังทาย"}</p><Show when={error()}><p class="form-error" role="alert">{error()}</p></Show><div class="dialog-actions"><Button variant="outline" onClick={() => setModal(null)} disabled={busy()}>เล่นต่อก่อน</Button><Button variant={modal() === "surrender" ? "default" : "destructive"} disabled={busy()} onClick={() => void run(async () => { if (modal() === "leave") { await api(`/rooms/${room()!.code}/leave`, {}); await home(); } else { await action(modal() === "surrender" ? "surrender" : "end"); setModal(null); } })}>{busy() ? "กำลังบันทึก…" : modal() === "surrender" ? "ยอมแพ้ (+1 แต้ม)" : modal() === "end" ? "จบรอบ" : "ออกจากห้อง"}</Button></div></Show>
    </dialog>
  </div>;
}
