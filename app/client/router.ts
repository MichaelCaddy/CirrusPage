import { useEffect, useState } from "react";

// Hash-based routes keep reloads working without any extra API Gateway routes.
const current = () => location.hash.replace(/^#\/?/, "");

let unsavedChanges = false;

/** While true, navigating away asks for confirmation first. */
export const setUnsavedChanges = (value: boolean) => {
  unsavedChanges = value;
};

export const navigate = (path: string) => {
  location.hash = `/${path}`;
};

export function useRoute(): string[] {
  const [route, setRoute] = useState(current);

  useEffect(() => {
    let accepted = location.hash;
    const onChange = () => {
      if (location.hash === accepted) return;
      if (unsavedChanges && !confirm("You have unsaved changes. Leave this page anyway?")) {
        location.hash = accepted; // undo the navigation
        return;
      }
      unsavedChanges = false;
      accepted = location.hash;
      setRoute(current());
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route.split("/").filter(Boolean);
}
