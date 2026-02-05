import { useCallback, useEffect, useState } from "react";

type NavigateOptions = { replace?: boolean };
type Navigate = (to: string, options?: NavigateOptions) => void;

/**
 * Replit preview URLs sometimes include query params.
 * Wouter's default browser location hook can include `search`, which can break exact route matching.
 * This hook provides a pathname-only location source for deterministic routing.
 */
export function usePathnameLocation(): [string, Navigate] {
  const [location, setLocation] = useState(() => {
    if (typeof window === "undefined") return "/";
    return window.location.pathname || "/";
  });

  useEffect(() => {
    const onPopState = () => setLocation(window.location.pathname || "/");
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback<Navigate>((to, options) => {
    if (typeof window === "undefined") return;
    const replace = Boolean(options?.replace);
    if (replace) {
      window.history.replaceState(null, "", to);
    } else {
      window.history.pushState(null, "", to);
    }
    setLocation(window.location.pathname || "/");
  }, []);

  return [location, navigate];
}

