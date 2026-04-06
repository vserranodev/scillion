"use client";

import { useEffect, useState } from "react";
import { listBlueprints, applyBlueprint } from "@/lib/api";
import { GoldBtn } from "./ui";

type Blueprint = {
  id: string;
  name: string;
  description: string;
  category: string;
  stock_count: number;
  flow_count: number;
  aux_variable_count: number;
};

type Props = {
  onClose: () => void;
  onSuccess: (stateId: number, stateName: string) => void;
};

const CATEGORY_COLORS: Record<string, string> = {
  ecology: "rgba(74, 222, 128, 0.15)",
  epidemiology: "rgba(251, 146, 60, 0.15)",
  business: "rgba(96, 165, 250, 0.15)",
  general: "rgba(255, 255, 255, 0.08)",
};

const CATEGORY_TEXT: Record<string, string> = {
  ecology: "rgb(134, 239, 172)",
  epidemiology: "rgb(253, 186, 116)",
  business: "rgb(147, 197, 253)",
  general: "rgba(255,255,255,0.5)",
};

export function BlueprintPickerModal({ onClose, onSuccess }: Props) {
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listBlueprints()
      .then((res) => {
        console.log("[BLUEPRINTS] Response:", res);
        // Handle both direct array response and wrapped data property
        const data = (Array.isArray(res) ? res : res?.data) as Blueprint[];
        if (data && data.length > 0) {
          setBlueprints(data);
        } else {
          console.warn("[BLUEPRINTS] No blueprints found in response");
          setError("No blueprints available.");
        }
      })
      .catch((err) => {
        console.error("[BLUEPRINTS] Error loading:", err);
        setError("Failed to load blueprints.");
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleApply(blueprintId: string) {
    setApplying(blueprintId);
    setError(null);
    try {
      const res = await applyBlueprint({ path: { blueprint_id: blueprintId } });
      if (res.error) throw new Error("Failed to apply blueprint.");
      const data = res.data as any;
      onSuccess(data.state_id, data.state_name);
      onClose();
    } catch {
      setError("Failed to apply blueprint. Please try again.");
    } finally {
      setApplying(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[200] dv-overlay-in flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="absolute rounded-2xl p-4 dv-scale-in max-h-[80vh] flex flex-col overflow-hidden"
        style={{
          width: "min(calc(100vw - 3rem), 28rem)",
          top: "50%",
          left: "0",
          right: "0",
          transform: "translateY(-50%)",
          background: "var(--bg-raised)",
          border: "1px solid var(--border-default)",
          margin: "0 auto"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between flex-shrink-0">
          <div>
            <h3 className="text-[13px] font-semibold" style={{ color: "white" }}>Blueprints</h3>
            <p className="text-[10px] mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
              Start from a pre-built model template
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[18px] leading-none transition-opacity duration-150"
            style={{ color: "white", opacity: 0.4 }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = "1")}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = "0.4")}
          >
            ×
          </button>
        </div>

        {error && (
          <p className="mb-3 text-[12px]" style={{ color: "var(--error)" }}>{error}</p>
        )}

        <div className="overflow-y-auto flex-1 space-y-2 pr-2">
          {loading ? (
            <p className="text-[12px] py-6 text-center" style={{ color: "rgba(255,255,255,0.3)" }}>
              Loading blueprints…
            </p>
          ) : blueprints.length === 0 ? (
            <p className="text-[12px] py-6 text-center" style={{ color: "rgba(255,255,255,0.3)" }}>
              No blueprints available.
            </p>
          ) : (
            blueprints.map((bp) => {
              const catBg = CATEGORY_COLORS[bp.category] ?? CATEGORY_COLORS.general;
              const catText = CATEGORY_TEXT[bp.category] ?? CATEGORY_TEXT.general;
              const isBusy = applying === bp.id;
              return (
                <div
                  key={bp.id}
                  className="flex items-center justify-between gap-2 rounded-lg p-2.5"
                  style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[12px] font-medium" style={{ color: "white" }}>{bp.name}</span>
                      <span
                        className="text-[8px] font-medium px-1.5 py-0.5 rounded-full tracking-wide uppercase"
                        style={{ background: catBg, color: catText }}
                      >
                        {bp.category}
                      </span>
                    </div>
                    <p className="text-[10px] leading-snug mb-1.5" style={{ color: "rgba(255,255,255,0.4)" }}>
                      {bp.description}
                    </p>
                    <div className="flex items-center gap-3">
                      <Pill label={`${bp.stock_count} stock${bp.stock_count !== 1 ? "s" : ""}`} />
                      <Pill label={`${bp.flow_count} flow${bp.flow_count !== 1 ? "s" : ""}`} />
                      <Pill label={`${bp.aux_variable_count} var${bp.aux_variable_count !== 1 ? "s" : ""}`} />
                    </div>
                  </div>
                  <GoldBtn
                    type="button"
                    onClick={() => handleApply(bp.id)}
                    disabled={isBusy || applying !== null}
                  >
                    {isBusy ? "…" : "Use"}
                  </GoldBtn>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function Pill({ label }: { label: string }) {
  return (
    <span className="text-[10px]" style={{ color: "rgba(255,255,255,0.3)" }}>
      {label}
    </span>
  );
}
