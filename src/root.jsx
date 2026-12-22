import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { actions, mount } from "./main.js";
import { App } from "./view.jsx";

const root = createRoot(document.getElementById("app"));
mount((model) =>
  root.render(
    <MotionConfig reducedMotion="user">
      <App model={model} actions={actions} />
    </MotionConfig>,
  ),
);
