import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { ledgerStore } from "./main.js";
import { App } from "./view.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";

function Ledger() {
  const model = useSyncExternalStore(ledgerStore.subscribe, ledgerStore.getSnapshot);
  return <App model={model} actions={ledgerStore.actions} />;
}

createRoot(document.getElementById("app")).render(
  <ErrorBoundary>
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax} strict>
        <Ledger />
      </LazyMotion>
    </MotionConfig>
  </ErrorBoundary>,
);
