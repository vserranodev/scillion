"use client";

import { useState } from "react";
import { blueprintExplanations, blueprints, type BlueprintId } from "./blueprint-usage-data";

export function BlueprintSection({ blueprintId, handleLoadTemplate }: { blueprintId: BlueprintId; handleLoadTemplate?: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const blueprint = blueprints[blueprintId];
  const explanations = blueprintExplanations[blueprintId];

  if (!blueprint) {
    return null;
  }

  return (
    <div className="border rounded-lg" style={{ borderColor: "rgba(var(--fg-rgb),0.1)" }}>
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full px-6 py-4 flex items-center justify-between hover:bg-black/5 transition-colors"
      >
        <h3 className="text-lg font-semibold" style={{ color: "var(--accent)" }}>
          {blueprint?.name || "Loading..."}
        </h3>
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          style={{
            color: "rgba(var(--fg-rgb),0.5)",
            transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.3s ease"
          }}
        >
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>

      {expanded && blueprint && (
        <div className="px-6 pb-6 border-t" style={{ borderColor: "rgba(var(--fg-rgb),0.1)" }}>
          <div className="space-y-6 text-sm" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>{explanations.description}</p>

            {/* Stateful parameters */}
            <div className="p-4 rounded-lg" style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid var(--border-subtle)" }}>
              <h4 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Stateful parameters</h4>
              <div className="space-y-4 text-xs" style={{ background: "rgba(var(--fg-rgb),0.06)", padding: "12px", borderRadius: "6px" }}>
                {blueprint.stateful_parameters.map((stateful_parameter, idx) => (
                  <div key={stateful_parameter.key}>
                    {idx > 0 && <div className="border-t" style={{ borderColor: "rgba(var(--fg-rgb),0.1)", paddingTop: "12px", marginTop: "12px" }}></div>}
                    <div className="flex flex-col gap-2">
                      <div className="font-mono">
                        <span style={{ color: "rgba(var(--c-amber-rgb),0.8)" }}>{stateful_parameter.name}</span>
                        <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}> = </span>
                        <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}>{stateful_parameter.value}</span>
                      </div>
                      <p style={{ color: "rgba(var(--fg-rgb),0.5)", fontStyle: "italic" }}>
                        Why: {explanations.stateful_parameters[stateful_parameter.key as keyof typeof explanations.stateful_parameters] || stateful_parameter.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Stateless parameters — constants and functions */}
            <div className="p-4 rounded-lg" style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid var(--border-subtle)" }}>
              <h4 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Stateless parameters</h4>
              <div className="space-y-4 text-xs" style={{ background: "rgba(var(--fg-rgb),0.06)", padding: "12px", borderRadius: "6px" }}>
                {blueprint.stateless_parameters.map((stateless_parameter, idx) => (
                  <div key={stateless_parameter.key}>
                    {idx > 0 && <div className="border-t" style={{ borderColor: "rgba(var(--fg-rgb),0.1)", paddingTop: "12px", marginTop: "12px" }}></div>}
                    <div className="flex flex-col gap-2">
                      {stateless_parameter.operation ? (
                        <code style={{ backgroundColor: "rgba(var(--fg-rgb),0.07)", padding: "2px 4px", borderRadius: "3px" }}>
                          <span style={{ color: "rgba(96,165,250,0.8)" }}>{stateless_parameter.name}</span>
                          <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}> = </span>
                          <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}>{stateless_parameter.operation}</span>
                        </code>
                      ) : (
                        <div className="font-mono">
                          <span style={{ color: "rgba(96,165,250,0.8)" }}>{stateless_parameter.name}</span>
                          <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}> = </span>
                          <span style={{ color: "rgba(var(--fg-rgb),0.6)" }}>{stateless_parameter.value ?? ""}</span>
                        </div>
                      )}
                      <p style={{ color: "rgba(var(--fg-rgb),0.5)", fontStyle: "italic" }}>
                        Why: {
                          explanations.stateless_parameters[stateless_parameter.key as keyof typeof explanations.stateless_parameters] ||
                          stateless_parameter.description
                        }
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* What Happens */}
            <div className="p-4 rounded-lg" style={{ background: "rgba(var(--c-pos-rgb),0.08)", border: "1px solid rgba(var(--c-pos-rgb),0.2)" }}>
              <h4 className="font-semibold mb-4" style={{ color: "var(--success)" }}>About this blueprint model</h4>
              <ul className="space-y-2 mb-4 text-xs" style={{ color: "rgba(var(--fg-rgb),0.7)" }}>
                {explanations.whatHappens.split('. ').map((sentence, idx) => (
                  <li key={idx} className="leading-relaxed flex gap-2">
                    <span style={{ color: "rgba(var(--c-pos-rgb),0.6)", flexShrink: 0 }}>•</span>
                    <span>{sentence.trim()}{idx < explanations.whatHappens.split('. ').length - 1 ? '.' : ''}</span>
                  </li>
                ))}
              </ul>
              {handleLoadTemplate && (
                <button
                  onClick={() => handleLoadTemplate(blueprintId)}
                  className="text-xs font-medium px-4 py-2 rounded-lg transition-all hover:scale-105 active:scale-95"
                  style={{ background: "var(--accent)", color: "var(--bg-base)" }}
                >
                  Load template
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
