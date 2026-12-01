import { useEffect, useState } from "react";
import { StagePage } from "./pages/StagePage";
import { StudioPage } from "./pages/StudioPage";

export function App() {
  const [locationState, setLocationState] = useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }));

  useEffect(() => {
    const onPopState = () => {
      setLocationState({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = (to: string) => {
    window.history.pushState({}, "", to);
    const parsed = new URL(to, window.location.origin);
    setLocationState({
      pathname: parsed.pathname,
      search: parsed.search,
    });
    window.scrollTo(0, 0);
  };

  const isStage = locationState.pathname === "/stage";

  return (
    <>
      <div className={isStage ? "hidden" : ""}>
        <StudioPage onNavigateStage={(url) => navigate(url)} />
      </div>
      {isStage && (
        <StagePage
          key={locationState.search}
          onBackStudio={() => navigate("/")}
        />
      )}
    </>
  );
}

export default App;
