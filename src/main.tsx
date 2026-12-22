import * as React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./auth";
import { BrandProvider } from "./branding";
import { ToastProvider } from "./toast";
import "./styles.css";

// Apply the saved theme before first paint to avoid a flash.
document.documentElement.dataset.theme = localStorage.getItem("pageberth-theme") === "dark" ? "dark" : "light";

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <BrandProvider>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrandProvider>
  </BrowserRouter>,
);
