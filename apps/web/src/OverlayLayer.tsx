import { useEffect, useRef } from "react";

export default function OverlayLayer({ markup }: { markup: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.innerHTML = markup;
  }, [markup]);
  return <div className="overlay-host" ref={ref} />;
}
