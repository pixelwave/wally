import { useEffect, useRef } from "react";
import type { ImageStyle, Picture } from "./library";
import { imageLookOf, syncPortalSettings } from "./portal-settings";
import "./style-editor.css";

export default function StyleEditor({
  picture,
  onClose,
  onSave,
  onClear,
}: {
  picture: Picture;
  onClose: () => void;
  onSave: (style: ImageStyle | null) => void;
  onClear: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const saveRef = useRef(onSave);
  const clearRef = useRef(onClear);
  closeRef.current = onClose;
  saveRef.current = onSave;
  clearRef.current = onClear;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    let dead = false;
    let api: { destroy: () => void } | null = null;
    void Promise.all([import("./editor/mount.js"), syncPortalSettings()]).then(([mod, portal]) => {
      if (dead || !hostRef.current) return;
      api = mod.bindEditor(hostRef.current, {
        src: picture.src,
        name: picture.name,
        style: picture.style ?? null,
        defaultLook: imageLookOf(portal.defaultLook),
        onClose: () => closeRef.current(),
        onSave: (style) => saveRef.current(style),
        onClear: () => clearRef.current(),
      });
    });
    return () => {
      dead = true;
      api?.destroy();
      document.body.style.overflow = previous;
    };
  }, [picture.id, picture.name, picture.src]);

  return (
    <div className="style-back" onMouseDown={onClose}>
      <div
        className="style-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit style for ${picture.name}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div ref={hostRef} />
      </div>
    </div>
  );
}
