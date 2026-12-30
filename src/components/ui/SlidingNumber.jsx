import { memo, useLayoutEffect, useRef, useState } from "react";
import { isStatic } from "./useStaticMotion.js";
import "./sliding-number.css";

const decimal = (text) => (text.includes(".") ? text.indexOf(".") : text.length);

function DigitRoll({ from, to }) {
  // Align formatted CNY and quantities by decimal place, even across grouping separators.
  const offset = decimal(from) - decimal(to);
  const negative = to.startsWith("-");
  const largerMagnitude = offset ? offset < 0 : to > from;
  const down = from.startsWith("-") !== negative ? negative : largerMagnitude === negative;
  return (
    <span className="digit-roll" aria-hidden="true" data-down={down}>
      {Array.from(to, (char, index) => {
        const previous = from[index + offset] ?? "";
        const changed = /\d/.test(char) && previous !== char;
        const delay = Math.min(4, to.length - index - 1) * 9;
        return (
          <span
            key={index}
            data-to={char}
            data-from={changed ? (/\d/.test(previous) ? previous : "") : undefined}
            style={changed ? { "--roll-delay": delay + "ms" } : undefined}
          />
        );
      })}
    </span>
  );
}

export const SlidingNumber = memo(function SlidingNumber({ children }) {
  const text = useRef(null);
  const previous = useRef(children);
  const [from, setFrom] = useState(null);
  useLayoutEffect(() => {
    const last = previous.current;
    if (last === children) return;
    previous.current = children;
    // A narrow screen can wrap a long amount. Never roll it across line breaks.
    if (isStatic() || text.current.getClientRects().length !== 1) {
      setFrom(null);
      return;
    }
    setFrom(last);
    const timer = setTimeout(() => setFrom(null), 300);
    return () => clearTimeout(timer);
  }, [children]);

  // The real text provides width, selection and speech. Only the temporary overlay rolls.
  return (
    <span className="sliding-number tabular-nums">
      {from !== null && <DigitRoll key={children} from={from} to={children} />}
      <span ref={text}>{children}</span>
    </span>
  );
});
