export function resolveApiBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== "undefined") {
    if (window.location.port === "3010") {
      return `${window.location.protocol}//${window.location.hostname}:8010`;
    }
    return "";
  }
  return "http://localhost:8000";
}

export function resolveWsBase(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL;
  if (typeof window !== "undefined") {
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    if (window.location.port === "3010") {
      return `${wsProto}//${window.location.hostname}:8010/ws/command`;
    }
    return `${wsProto}//${window.location.host}/ws/command`;
  }
  return "ws://localhost:8000/ws/command";
}

export const API_BASE = resolveApiBase();

export const WS_BASE = resolveWsBase();

export const TOKEN_KEY = "solu_operator_token";
export const USER_KEY = "solu_operator_user";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthSession(token: string, user: { callsign: string; role: string }) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${resolveApiBase()}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    if (
      typeof window !== "undefined" &&
      !window.location.pathname.startsWith("/login") &&
      !window.location.pathname.startsWith("/phone-cam")
    ) {
      clearAuthSession();
      window.location.href = "/login";
    }
    throw new Error("Sesi operator tidak valid atau berakhir.");
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err.detail || msg;
    } catch {
      // ignore json parse error
    }
    throw new Error(msg);
  }

  return res.json() as Promise<T>;
}

export function mediaUrl(path: string): string {
  const base = resolveApiBase();
  const token = getStoredToken();
  const sep = path.includes("?") ? "&" : "?";
  return `${base}${path}${token ? `${sep}token=${encodeURIComponent(token)}` : ""}`;
}
