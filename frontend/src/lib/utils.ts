import { client } from "./api/client.gen";

const ACCESS_TOKEN_KEY = "dotvector_access_token";

// Number formatting utilities
export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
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

client.setConfig({
  baseUrl: getApiBaseUrl(),
  auth: () => getAccessToken() ?? undefined,
});

export { client };