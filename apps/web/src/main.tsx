import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { applyAppearance, readPortalSettings } from "./portal-settings";
import "./index.css";

applyAppearance(readPortalSettings().appearance);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
