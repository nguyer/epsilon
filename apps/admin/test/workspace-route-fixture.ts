import { useEffect, useState } from "react";
import { appNavigationEvent } from "../src/routes";

export function useFixtureRoute(initialRoute: string) {
  const [route, setRoute] = useState(initialRoute);
  useEffect(() => {
    const sync = () => setRoute(location.pathname + location.search);
    window.addEventListener(appNavigationEvent, sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener(appNavigationEvent, sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  return route;
}
