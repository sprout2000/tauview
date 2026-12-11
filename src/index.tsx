import React from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { setLocales } from "./setLocales";
import { initTheme } from "./theme";

const locale = window.navigator.languages?.[0] || window.navigator.language;

setLocales(locale);

// テーマを反映してから描画し、ウィンドウを表示したときに色が切り替わって見えないようにする
initTheme().finally(() => {
  createRoot(document.getElementById("root") as Element).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
