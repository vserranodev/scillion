import { client } from "./api/client.gen";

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
  const response = await fetch(`${getApiBaseUrl()}/api/v1/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    throw new Error("Invalid credentials");
  }

  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) {
    throw new Error("Missing access token in response");
  }
  setAccessToken(payload.access_token);
}

export async function registerWithPassword(
  email: string,
  password: string,
  name: string,
): Promise<void> {
  const response = await fetch(`${getApiBaseUrl()}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      name: name || null,
    }),
  });

  if (!response.ok) {
    throw new Error("Unable to register user");
  }
}

export async function logoutSession(): Promise<void> {
  const accessToken = getAccessToken();
  if (!accessToken) {
    clearAccessToken();
    return;
  }

  await fetch(`${getApiBaseUrl()}/api/v1/auth/logout`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  clearAccessToken();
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
    ...stocks.map(s => ({ name: s.name, color: "rgba(251,191,36,0.95)" })),
    ...auxVars.map(v => ({ name: v.name, color: "rgba(96,165,250,0.95)" })),
  ].sort((a, b) => b.name.length - a.name.length);
  if (!tokens.length) return [{ text: formula }];
  const colorMap: Record<string, string> = Object.fromEntries(tokens.map(t => [t.name, t.color]));
  const esc = tokens.map(t => t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return formula.split(new RegExp(`(${esc.join("|")})`, "g")).map(part => ({
    text: part,
    color: colorMap[part],
  }));
}

client.setConfig({
  baseUrl: getApiBaseUrl(),
  auth: () => getAccessToken() ?? undefined,
});

export { client };