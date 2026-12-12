import { useEffect, useRef, useState, type ReactNode } from "react";
import { castShadow, factoryLook, loadLook, tone, type FrameLook } from "@wally/frame-look";
import grainH from "../public/frame/grain-blend-h.png";
import grainV from "../public/frame/grain-blend-v.png";

const OUTER_W = 328.5;
const OUTER_H = 429.5;
const MOULDING = 20;
const DIAGONAL = 13.3 * 25.4;
const PANEL_W = (DIAGONAL * 3) / 5;
const PANEL_H = (DIAGONAL * 4) / 5;
const RAILS = ["top", "right", "bottom", "left"] as const;

function mm(value: number) {
  return `calc(${value} * var(--mm))`;
}

function useFrameLook() {
  const [look, setLook] = useState<FrameLook>(factoryLook);
  useEffect(() => {
    let cancel = false;
    const refresh = () => {
      loadLook().then((next) => {
        if (!cancel) setLook(next);
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      cancel = true;
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return look;
}

export default function Frame({ src, fallback, alt, overlay }: { src: string; fallback?: string; alt: string; overlay?: ReactNode }) {
  const look = useFrameLook();
  const { frame, glass, segments, cast } = look;
  const [current, setCurrent] = useState(src);
  const [leaving, setLeaving] = useState<string | null>(null);
  const shown = useRef(src);

  useEffect(() => {
    if (shown.current === src) return;
    setLeaving(shown.current);
    shown.current = src;
    setCurrent(src);
  }, [src]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), 560);
    return () => window.clearTimeout(timer);
  }, [leaving, current]);

  return (
    <div
      className={`oak${frame.grain ? " has-grain" : ""}`}
      style={{
        width: mm(OUTER_W),
        height: mm(OUTER_H),
        ["--frame" as string]: frame.color,
        ["--tone-top" as string]: tone(segments.top),
        ["--tone-right" as string]: tone(segments.right),
        ["--tone-bottom" as string]: tone(segments.bottom),
        ["--tone-left" as string]: tone(segments.left),
        ["--cast" as string]: castShadow(cast),
      }}
    >
      {RAILS.map((side) => (
        <div
          key={side}
          className={`rail rail-${side}`}
          style={
            frame.grain
              ? {
                  backgroundImage: `url(${side === "top" || side === "bottom" ? grainH : grainV})`,
                  backgroundBlendMode: "overlay",
                }
              : undefined
          }
        />
      ))}
      <div className="mat" style={{ inset: mm(MOULDING) }}>
        <span className="plate" style={{ width: mm(PANEL_W), height: mm(PANEL_H) }}>
          <span className="plate-photo">
            {leaving ? <img src={leaving} alt="" /> : null}
            <img
              src={current}
              alt={alt}
              onError={() => {
                if (!fallback || shown.current === fallback) return;
                shown.current = fallback;
                setCurrent(fallback);
              }}
            />
          </span>
          {overlay}
        </span>
        {glass.enabled ? (
          <div
            className="glass"
            style={{
              ["--g-strength" as string]: glass.strength / 100,
              ["--g-angle" as string]: `${glass.angle}deg`,
              ["--g-shift" as string]: `${glass.shift}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
