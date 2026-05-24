import { client } from "./api/client.gen";
import { login, logout, registerUser } from "./api";

const ACCESS_TOKEN_KEY = "scillion_access_token";

// Number formatting utilities
export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(value);
}

export function compactNumber(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000)     return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000)        return `${sign}${(abs / 1_000).toFixed(1)}K`;
  return formatNumber(value);
}

export function parseInputNumber(input: string): number | undefined {
  if (!input) return undefined;
  const parsed = parseFloat(input.replace(/,/g, ""));
  return isNaN(parsed) ? undefined : parsed;
}

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}


export function setAccessToken(token: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ACCESS_TOKEN_KEY, token);
  document.cookie = `${ACCESS_TOKEN_KEY}=${token}; path=/; SameSite=None; Secure`;
}
  
export function clearAccessToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  document.cookie = `${ACCESS_TOKEN_KEY}=; path=/; max-age=0; SameSite=None; Secure`;
}

export async function loginWithPassword(email: string, password: string): Promise<void> {
  const res = await login({ body: { email, password } });
  if (res.error) throw new Error("Invalid credentials");
  if (!res.data?.access_token) throw new Error("Missing access token in response");
  setAccessToken(res.data.access_token);
}

export async function registerWithPassword(
  email: string,
  password: string,
  name: string,
  accessCode?: string,
): Promise<void> {
  const res = await registerUser({ body: { email, password, name: name || null, registration_password: accessCode || null } });
  if (res.error) {
    if ((res.response as Response)?.status === 403) throw new Error("ACCESS_CODE_INVALID");
    throw new Error("Unable to register user");
  }
}

export async function logoutSession(): Promise<void> {
  if (!getAccessToken()) { clearAccessToken(); return; }
  await logout();
  clearAccessToken();
}

/**
 * Flatten a simulation history dict so every variable is a plain number[].
 * Vector variables (number[][]) are averaged across components at each step.
 */
export function flattenHistory(
  raw: Record<string, number[] | number[][]>
): Record<string, number[]> {
  const finite = (x: number) => isFinite(x) && !isNaN(x);
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v.length === 0) continue;
    if (typeof v[0] === "number") {
      out[k] = (v as number[]).map((x) => (finite(x) ? x : 0));
    } else {
      const mat = v as number[][];
      out[k] = mat.map((step) => {
        const vals = step.filter(finite);
        return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
      });
    }
  }
  return out;
}

/** Collapse a possibly-vector stock value to a scalar by averaging components. */
export function scalarStockValue(v: number | number[]): number {
  if (!Array.isArray(v)) return v;
  const finite = v.filter((x) => isFinite(x) && !isNaN(x));
  return finite.length > 0 ? finite.reduce((a, b) => a + b, 0) / finite.length : 0;
}

/** Tokenizes a formula string for syntax highlighting.
 *  Returns an array of {text, color?} — render each as a <span> inside a <code> element.
 *  Stocks → amber · aux-vars / parameters → blue · operators/numbers → no color (inherit). */
export function tokenizeFormula(
  formula: string,
  stocks: Array<{ name: string }>,
  auxVars: Array<{ name: string }>
): Array<{ text: string; color?: string }> {
  const tokens = [
    ...stocks.map(s => ({ name: s.name, color: "rgba(var(--c-amber-rgb),0.95)" })),
    ...auxVars.map(v => ({ name: v.name, color: "rgba(var(--c-blue-rgb),0.95)" })),
  ].sort((a, b) => b.name.length - a.name.length);
  if (!tokens.length) return [{ text: formula }];
  const colorMap: Record<string, string> = Object.fromEntries(tokens.map(t => [t.name, t.color]));
  const esc = tokens.map(t => t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return formula.split(new RegExp(`(${esc.join("|")})`, "g")).map(part => ({
    text: part,
    color: colorMap[part],
  }));
}

client.setConfig({ baseUrl: getApiBaseUrl() });

client.interceptors.request.use((request) => {
  const token = getAccessToken();
  if (token) {
    request.headers.set("Authorization", `Bearer ${token}`);
  }
  return request;
});

export { client };