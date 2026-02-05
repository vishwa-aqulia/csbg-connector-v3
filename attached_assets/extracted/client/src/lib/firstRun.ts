const FIRST_RUN_KEY = "keystone_commusoft_connector_first_run_complete_v1";

export function isFirstRunComplete(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(FIRST_RUN_KEY) === "true";
  } catch {
    return true;
  }
}

export function markFirstRunComplete(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FIRST_RUN_KEY, "true");
  } catch {
    // ignore
  }
}

export function resetFirstRun(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(FIRST_RUN_KEY);
  } catch {
    // ignore
  }
}

