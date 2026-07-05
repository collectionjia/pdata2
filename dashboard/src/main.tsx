import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import NegRiskPage from "./NegRiskPage";
import "./index.css";

function Root() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/negrisk") {
    return <NegRiskPage />;
  }
  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
