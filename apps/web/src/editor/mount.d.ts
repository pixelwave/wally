import type { ImageStyle } from "../library";

export function bindEditor(
  root: HTMLElement,
  options: {
    src: string;
    name: string;
    style: ImageStyle | null;
    defaultLook?: string;
    onClose: () => void;
    onSave: (style: ImageStyle | null) => void;
    onClear: () => void;
  },
): { destroy: () => void };
