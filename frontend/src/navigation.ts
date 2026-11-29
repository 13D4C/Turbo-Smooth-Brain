export type Page = "home" | "login" | "register" | "create" | "leaderboard";

export function currentPage(): Page {
  switch (location.pathname.replace(/\/$/, "")) {
    case "/login": return "login";
    case "/register": return "register";
    case "/rooms/new": return "create";
    case "/leaderboard": return "leaderboard";
    default: return "home";
  }
}

export function roomPath(code: string) {
  return `/?room=${encodeURIComponent(code)}`;
}

export function leaderboardPath(code = "") {
  return `/leaderboard${code ? `?${new URLSearchParams({ room: code })}` : ""}`;
}

export function roomCode(search = location.search) {
  const code = new URLSearchParams(search).get("room")?.toUpperCase();
  return code && /^[A-Z2-9]{6}$/.test(code) ? code : null;
}


export function returnPath() {
  const next = new URLSearchParams(location.search).get("next");
  if (next === "/rooms/new") return next;
  if (next === "/leaderboard") return next;
  if (next?.startsWith("/leaderboard?")) {
    const code = roomCode(next.slice(next.indexOf("?")));
    return leaderboardPath(code || "");
  }
  if (next?.startsWith("/?")) {
    const code = roomCode(next.slice(1));
    if (code) return roomPath(code);
  }
  return "/";
}

export function authPath(page: "login" | "register", next = "/") {
  return `/${page}${next === "/" ? "" : `?${new URLSearchParams({ next })}`}`;
}
