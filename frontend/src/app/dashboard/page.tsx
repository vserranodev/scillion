"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getStates, type StateRead } from "@/lib/api";
import { getAccessToken, logoutSession } from "@/lib/utils";

export default function DashboardPage() {
  const router = useRouter();
  const [states, setStates] = useState<StateRead[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    async function loadStates() {
      const accessToken = getAccessToken();
      if (!accessToken) {
        router.replace("/auth");
        return;
      }

      const result = await getStates();
      if (result.error) {
        setError("Unable to load states. Please check your session.");
        setStates([]);
      } else {
        setStates(result.data ?? []);
      }
      setIsLoading(false);
    }

    void loadStates();
  }, [router]);

  async function handleLogout() {
    setIsLoggingOut(true);
    await logoutSession();
    router.push("/auth");
  }

  return (
    <main className="min-h-screen bg-zinc-50 p-8 text-zinc-900">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
            <p className="text-sm text-zinc-600">Authenticated states overview.</p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium"
            >
              Home
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {isLoggingOut ? "Logging out..." : "Logout"}
            </button>
          </div>
        </header>

        <section className="rounded-xl border border-zinc-200 bg-white">
          <div className="border-b border-zinc-200 px-4 py-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-700">states</h2>
          </div>

          {isLoading ? (
            <p className="p-4 text-sm text-zinc-600">Loading states...</p>
          ) : error ? (
            <p className="p-4 text-sm text-red-600">{error}</p>
          ) : states.length === 0 ? (
            <p className="p-4 text-sm text-zinc-600">No states found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-zinc-100 text-left text-zinc-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">id</th>
                    <th className="px-4 py-3 font-medium">name</th>
                    <th className="px-4 py-3 font-medium">description</th>
                    <th className="px-4 py-3 font-medium">created_at</th>
                  </tr>
                </thead>
                <tbody>
                  {states.map((state) => (
                    <tr key={state.id} className="border-t border-zinc-100">
                      <td className="px-4 py-3">{state.id}</td>
                      <td className="px-4 py-3 font-medium">{state.name}</td>
                      <td className="px-4 py-3 text-zinc-600">{state.description ?? "-"}</td>
                      <td className="px-4 py-3 text-zinc-600">{state.created_at ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
