import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import App from "./App";
import "./index.css";
import { usePathnameLocation } from "./lib/pathnameLocation";

createRoot(document.getElementById("root")!).render(
  <Router hook={usePathnameLocation}>
    <App />
  </Router>,
);
