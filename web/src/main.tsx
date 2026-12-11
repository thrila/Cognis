import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { applyTheme, loadTheme } from "./platform/theme.js";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

applyTheme(loadTheme());

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
