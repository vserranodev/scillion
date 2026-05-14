"use client";

import { useState } from "react";
import { updateStock, updateAuxiliaryVariable, loadExternalValues, type DataSourceConfig } from "@/lib/api";
import { InfoButton } from "@/lib/components";

interface ConnectSourceModalProps {
  kind: "stock" | "parameter";
  entityId: number;
  entityName: string;
  stateId: number;
  currentSource: DataSourceConfig | null;
  onSaved: (source: DataSourceConfig | null, fetchedValue?: number) => void;
  onClose: () => void;
}

export function ConnectSourceModal({ kind, entityId, entityName, stateId, currentSource, onSaved, onClose }: ConnectSourceModalProps) {
  const [url, setUrl] = useState(currentSource?.url ?? "");
  const [token, setToken] = useState(currentSource?.token ?? "");
  const [apiKey, setApiKey] = useState(currentSource?.api_key ?? "");
  const [apiKeyParam, setApiKeyParam] = useState(currentSource?.api_key_param ?? "");
  const [jsonPath, setJsonPath] = useState(currentSource?.json_path ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedValue, setFetchedValue] = useState<number | null>(null);

  async function save() {
    if (!url.trim()) { setError("URL is required"); return; }
    setBusy(true);
    setError(null);
    setFetchedValue(null);

    const source: DataSourceConfig = {
      url: url.trim(),
      ...(token.trim() ? { token: token.trim() } : {}),
      ...(apiKey.trim() ? { api_key: apiKey.trim(), api_key_param: apiKeyParam.trim() || "api_key" } : {}),
      ...(jsonPath.trim() ? { json_path: jsonPath.trim() } : {}),
    };
    const saveRes = kind === "stock"
      ? await updateStock({ path: { stock_id: entityId }, body: { data_source: source } })
      : await updateAuxiliaryVariable({ path: { variable_id: entityId }, body: { data_source: source } });

    if (saveRes.error) { setError("Failed to save"); setBusy(false); return; }

    const { data: results } = await loadExternalValues({ path: { state_id: stateId } });
    const hit = results?.find(r => r.kind === kind && r.name === entityName);

    if (hit?.status === "error") {
      setError(hit.error ?? "Fetch failed");
      setBusy(false);
      return;
    }

    const value = hit?.status === "ok" ? (hit.value ?? undefined) : undefined;
    if (value !== undefined) setFetchedValue(value);
    setBusy(false);
    onSaved(source, value);
  }

  async function disconnect() {
    setBusy(true);
    const res = kind === "stock"
      ? await updateStock({ path: { stock_id: entityId }, body: { data_source: null } })
      : await updateAuxiliaryVariable({ path: { variable_id: entityId }, body: { data_source: null } });
    if (res.error) { setError("Failed to disconnect"); setBusy(false); return; }
    onSaved(null);
  }

  const inputCls = "h-10 w-full rounded-lg px-3 text-[12px] font-mono outline-none transition-colors";
  const inputStyle = { background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "rgba(var(--fg-rgb),0.85)" };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pt-16 sm:pt-4" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }} />
      <div
        className="relative w-full max-w-md rounded-2xl p-6 space-y-5"
        style={{ background: "var(--bg-raised)", border: "1px solid var(--border-subtle)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[14px] font-semibold" style={{ color: "var(--fg)" }}>Connect data source</h3>
            <p className="text-[11px] mt-0.5" style={{ color: "rgba(var(--fg-rgb),0.45)" }}>
              Before each simulation the server makes a GET request to this URL and writes the returned float to{" "}
              {kind === "stock" ? "this stock's initial value" : "this parameter's value"}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[18px] leading-none ml-4 shrink-0"
            style={{ color: "var(--fg)", opacity: 0.4 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
          >
            ×
          </button>
        </div>

        {error && <p className="text-[12px]" style={{ color: "var(--error)" }}>{error}</p>}

        {fetchedValue !== null && (
          <div className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: "rgba(var(--c-pos-rgb),0.08)", border: "1px solid rgba(var(--c-pos-rgb),0.18)" }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: "rgba(var(--c-pos-rgb),0.8)", flexShrink: 0 }}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span className="text-[12px] font-mono" style={{ color: "rgba(var(--c-pos-rgb),0.9)" }}>
              Fetched: <strong>{fetchedValue}</strong>
            </span>
          </div>
        )}

        <div className="space-y-3">
          {/* URL */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <label className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Endpoint URL</label>
              <InfoButton text="The full URL the server will call via GET. Must return either a plain float (e.g. 3.14) or a JSON body — in which case set the JSON path below to extract the value." />
            </div>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://api.example.com/value"
              className={inputCls}
              style={inputStyle}
              onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.35)")}
              onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
            />
          </div>

          {/* JSON path */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <label className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>JSON path</label>
              <span className="text-[10px]" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>(if response is JSON)</span>
              <InfoButton text="JSONPath expression to extract the float from a JSON response. Example: $.data[0].value picks the value field of the first element in the data array. Leave empty if the endpoint returns a plain number as text." />
            </div>
            <input
              type="text"
              value={jsonPath}
              onChange={(e) => setJsonPath(e.target.value)}
              placeholder="$.data[0].value"
              className={inputCls}
              style={inputStyle}
              onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.35)")}
              onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
            />
          </div>

          {/* Auth divider */}
          <div className="pt-1" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.06)" }}>
            <p className="text-[9px] font-bold uppercase tracking-widest mb-3" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>
              Authentication — use one or neither
            </p>

            {/* API key in URL query param */}
            <div className="grid grid-cols-2 gap-2 mb-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <label className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>API key</label>
                  <InfoButton text="A secret key appended to the URL as a query parameter (e.g. ?apikey=…). Stored encrypted and never exposed in API responses." />
                </div>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="••••••••"
                  className={inputCls}
                  style={inputStyle}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.35)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
                />
              </div>
              <div className="flex flex-col gap-1.5" style={{ opacity: apiKey.trim() ? 1 : 0.35, pointerEvents: apiKey.trim() ? "auto" : "none" }}>
                <div className="flex items-center gap-1.5">
                  <label className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Param name</label>
                  <InfoButton text="The query parameter name the API expects for the key. Check the API docs — common values are apikey, api_key, or key." />
                </div>
                <input
                  type="text"
                  value={apiKeyParam}
                  onChange={(e) => setApiKeyParam(e.target.value)}
                  placeholder="apikey"
                  className={inputCls}
                  style={inputStyle}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.35)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
                />
              </div>
            </div>
            <p className="text-[10px] mb-3" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>
              Appended to the URL as <code style={{ color: "rgba(var(--fg-rgb),0.5)" }}>?{apiKeyParam || "apikey"}=…</code>
            </p>

            {/* Bearer token */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <label className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Bearer token</label>
                <InfoButton text="Sent as an Authorization: Bearer … HTTP header. Used by REST APIs that require OAuth 2.0 or token-based authentication. Stored encrypted — never exposed in API responses." />
              </div>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="••••••••"
                className={inputCls}
                style={inputStyle}
                onFocus={(e) => (e.currentTarget.style.borderColor = "rgba(var(--accent-rgb),0.35)")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
              />
            </div>
            <p className="text-[10px] mt-1.5" style={{ color: "rgba(var(--fg-rgb),0.3)" }}>
              Sent as <code style={{ color: "rgba(var(--fg-rgb),0.5)" }}>Authorization: Bearer …</code> header. Used by REST APIs that require OAuth or token-based auth.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1" style={{ borderTop: "1px solid rgba(var(--fg-rgb),0.06)" }}>
          {currentSource ? (
            <button
              type="button"
              onClick={disconnect}
              disabled={busy}
              className="text-[11px] transition-colors disabled:opacity-40"
              style={{ color: "rgba(var(--c-neg-rgb),0.7)" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "rgba(var(--c-neg-rgb),1)")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(var(--c-neg-rgb),0.7)")}
            >
              Disconnect
            </button>
          ) : <span />}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg px-4 text-[12px] font-medium transition-all"
              style={{ color: "var(--fg)", opacity: 0.6, border: "1px solid var(--border-subtle)" }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.6")}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="h-9 rounded-lg px-5 text-[12px] font-semibold transition-all disabled:opacity-40"
              style={{ background: "rgba(var(--accent-rgb),0.15)", border: "1px solid rgba(var(--accent-rgb),0.35)", color: "rgba(var(--accent-rgb),0.95)" }}
              onMouseEnter={(e) => { if (!busy) e.currentTarget.style.background = "rgba(var(--accent-rgb),0.25)"; }}
              onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(var(--accent-rgb),0.15)")}
            >
              {busy ? "Connecting…" : "Save & test"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
