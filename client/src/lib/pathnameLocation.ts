import { useCallback, useEffect, useState } from "react";

type NavigateOptions = { replace?: boolean };
type Navigate = (to: string, options?: NavigateOptions) => void;

const NAVIGATE_EVENT = "wouter-navigate";

function currentPathname(): string {
  if (typeof window === "undefined") return "/";
  return window.location.pathname || "/";
}

export function usePathnameLocation(): [string, Navigate] {
  const [location, setLocation] = useState(currentPathname);

  useEffect(() => {
    const update = () => setLocation(currentPathname());
    window.addEventListener("popstate", update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);

  const navigate = useCallback<Navigate>((to, options) => {
    if (typeof window === "undefined") return;
    if (Boolean(options?.replace)) {
      window.history.replaceState(null, "", to);
    } else {
      window.history.pushState(null, "", to);
    }
    window.dispatchEvent(new Event(NAVIGATE_EVENT));
  }, []);

  return [location, navigate];
}
