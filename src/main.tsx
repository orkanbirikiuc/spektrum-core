import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { reportFirstFrameAfterFocus } from "./core";
import "./styles/tokens.css";
import "./styles/app.css";

reportFirstFrameAfterFocus();

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
