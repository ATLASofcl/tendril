import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TENDRIL_APP_NAME } from "@tendril/shared";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <main>
        <h1>{TENDRIL_APP_NAME}</h1>
      </main>
    </StrictMode>,
  );
}
