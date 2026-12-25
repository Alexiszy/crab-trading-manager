import { useEffect, useId, useRef, useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import clsx from "clsx";

export const spring = { type: "spring", stiffness: 410, damping: 33 };
export function AnimatedTabs({ items, value, onChange, accounts = false }) {
  const id = useId();
  const group = accounts ? "accounts" : "tab";
  return (
    <nav className={accounts ? "tabs subtabs" : "tabs"} aria-label={accounts ? "账目内容" : "账本分页"}>
      {items.map(([key, label, Icon]) => (
        <button
          type="button"
          key={key}
          {...{ ["data-" + group]: key }}
          data-testid={group + "-" + key}
          aria-pressed={key === value}
          onClick={() => key !== value && onChange(key)}
        >
          {key === value && (
            <motion.span
              className="absolute inset-0 indicator"
              layoutId={`background-${id}`}
              transition={spring}
            />
          )}
          <span className="relative flex items-center justify-center gap-2">
            {Icon && <Icon size={19} />}
            {label}
          </span>
        </button>
      ))}
    </nav>
  );
}

export function SlidingNumber({ children }) {
  const reduced = useReducedMotion();
  return (
    <span className="inline-block tabular-nums align-bottom overflow-hidden">
      <motion.span
        className="block"
        key={children}
        initial={reduced ? false : { y: "55%" }}
        animate={{ y: 0 }}
        transition={spring}
      >
        {children}
      </motion.span>
    </span>
  );
}

export function SpotlightCard({ className, children, ...props }) {
  const reduced = useReducedMotion();
  const frame = useRef(null);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function track({ clientX, clientY, currentTarget }) {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const rect = currentTarget.getBoundingClientRect();
      currentTarget.style.setProperty("--spot", `${clientX - rect.left}px ${clientY - rect.top}px`);
    });
  }
  return (
    <section
      {...props}
      className={clsx("card min-w-0", className)}
      onPointerMove={reduced ? undefined : track}
    >
      {children}
    </section>
  );
}

export function RippleButton({ children, className, type = "button", onClick, ...props }) {
  const [ripples, setRipples] = useState([]);
  const nextId = useRef(0);
  const reduce = useReducedMotion();
  function click(event) {
    if (!reduce && event.detail) {
      const button = event.currentTarget;
      const rect = button.getBoundingClientRect();
      const x = (event.clientX - rect.left) * (button.offsetWidth / rect.width);
      const y = (event.clientY - rect.top) * (button.offsetHeight / rect.height);
      const ripple = { id: nextId.current++, x, y };
      setRipples((prev) => [...prev, ripple]);
    }
    onClick?.(event);
  }
  return (
    <motion.button
      {...props}
      type={type}
      className={clsx("relative overflow-hidden", className)}
      onClick={click}
      whileTap={{ scale: 0.97 }}
      transition={spring}
    >
      {children}
      {ripples.map(({ id, x, y }) => (
        <motion.span
          aria-hidden="true"
          key={id}
          className="ripple"
          style={{ left: x, top: y }}
          initial={{ scale: 0, opacity: 0.23 }}
          animate={{ scale: 1, opacity: 0 }}
          transition={{ duration: 0.55, ease: "easeOut" }}
          onAnimationComplete={() => setRipples((prev) => prev.filter((r) => r.id !== id))}
        />
      ))}
    </motion.button>
  );
}
