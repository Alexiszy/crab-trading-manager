import { useEffect, useId, useRef, useState } from "react";
import { m as motion } from "motion/react";
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import clsx from "clsx";
import { useStaticMotion } from "./useStaticMotion.js";
export { SlidingNumber } from "./SlidingNumber.jsx";

export const spring = { type: "spring", stiffness: 490, damping: 36, mass: 0.85 };
export const easeOut = [0.22, 1, 0.36, 1];

export function AnimatedTabs({ items, value, onChange, accounts = false }) {
  const id = useId();
  const reduce = useStaticMotion();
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
          onPointerMove={reduce ? undefined : (e) => {
            if (e.pointerType !== "mouse") return;
            const button = e.currentTarget;
            button.style.setProperty("--glint", (e.clientX - button.getBoundingClientRect().left) + "px");
          }}
          onClick={() => key !== value && onChange(key)}
        >
          {key === value && (
            <motion.span
              className="absolute inset-0 indicator"
              layoutId={reduce ? undefined : `background-${id}`}
              transition={spring}
            />
          )}
          <span className="relative flex items-center justify-center gap-2">
            {Icon && <Icon size={18} strokeWidth={1.9} />}
            {label}
          </span>
        </button>
      ))}
    </nav>
  );
}

export function ActionFeedback({ status, action, icon: Icon, children, pending, success, error }) {
  const [expired, setExpired] = useState(null);
  const phase = status?.action === action && status !== expired ? status.phase : null;
  useEffect(() => {
    if (phase !== "success" && phase !== "error") return;
    const timer = setTimeout(() => setExpired(status), 2000);
    return () => clearTimeout(timer);
  }, [status, phase]);

  const label = { pending, success, error }[phase];
  const Result = { pending: LoaderCircle, success: Check, error: CircleAlert }[phase];
  return (
    <span className="action-feedback" data-phase={label ? phase : undefined}>
      <span aria-hidden={label ? true : undefined}>
        <Icon aria-hidden="true" />
        {children}
      </span>
      {label && <span><Result aria-hidden="true" />{label}</span>}
    </span>
  );
}

export function SpotlightCard({ className, children, ...props }) {
  return (
    <section {...props} className={clsx("card min-w-0", className)}>
      {children}
    </section>
  );
}

export function RippleButton({ children, className, type = "button", onClick, ...props }) {
  const [ripples, setRipples] = useState([]);
  const nextId = useRef(0);
  const reduce = useStaticMotion();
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
      whileTap={reduce || props.disabled ? undefined : { scale: 0.973 }}
      transition={spring}
    >
      {children}
      {ripples.map(({ id, x, y }) => (
        <motion.span
          aria-hidden="true"
          key={id}
          className="ripple"
          style={{ left: x, top: y }}
          initial={{ scale: 0, opacity: 0.14 }}
          animate={{ scale: 1, opacity: 0 }}
          transition={{ duration: 0.38, ease: easeOut }}
          onAnimationComplete={() => setRipples((prev) => prev.filter((r) => r.id !== id))}
        />
      ))}
    </motion.button>
  );
}
