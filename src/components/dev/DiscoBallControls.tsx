"use client";

import { DISCO_BALL_PRESETS } from "@/lib/discoBall";

interface DiscoBallControlsProps {
  selectedId: string;
  onSelect: (id: string) => void;
}

/**
 * Dev-only switcher for comparing the disco ball presets side by side.
 *
 * The `NODE_ENV` check is compiled to a constant in production, so bundlers
 * drop this component's body entirely — visitors never see or download it.
 */
export function DiscoBallControls({ selectedId, onSelect }: DiscoBallControlsProps) {
  if (process.env.NODE_ENV !== "development") return null;

  return (
    <div className="absolute bottom-2 right-2 z-10 space-y-2 rounded-lg border border-foreground/10 bg-background/90 p-3 backdrop-blur">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Disco ball (dev)</p>
      <div className="flex gap-2">
        {DISCO_BALL_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => onSelect(preset.id)}
            className={`rounded border px-2 py-1 font-mono text-xs ${
              preset.id === selectedId
                ? "border-accent text-accent"
                : "border-foreground/15 text-foreground/70 hover:border-foreground/30"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}
