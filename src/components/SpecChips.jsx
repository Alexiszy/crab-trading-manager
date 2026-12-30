import { memo, useId, useRef, useState } from "react";
import { m as motion } from "motion/react";
import { GripVertical, X } from "lucide-react";
import { spring } from "./ui";
import { useStaticMotion } from "./ui/useStaticMotion.js";
import "./spec-chips.css";

const steps = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

export const SpecChips = memo(function SpecChips({ specs, actions }) {
  const hint = useId();
  const still = useStaticMotion();
  const pointer = useRef(null);
  const [selected, select] = useState(null);
  const [preview, setPreview] = useState(null);
  const drag = preview?.specs === specs ? preview : null;

  async function place(spec, target, button) {
    select(null);
    if (target && spec !== target) await actions.moveSpec(spec, target);
    setPreview(null);
    // A browser write lock briefly makes the page inert, including the focused handle.
    if (document.activeElement === document.body) button.focus({ preventScroll: true });
  }

  function start(e, from) {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const list = e.currentTarget.closest(".spec-chips");
    // Keep the original slots fixed for hit testing, including wrapped rows.
    const slots = Array.from(list.children, (chip) => chip.getBoundingClientRect());
    const bounds = list.getBoundingClientRect();
    pointer.current = { id: e.pointerId, x: e.pageX, y: e.pageY, from, specs, slots, bounds, scrollX, scrollY };
  }

  function move(e) {
    const p = pointer.current;
    if (p?.id !== e.pointerId || p.specs !== specs) return;
    const dx = e.pageX - p.x;
    const dy = e.pageY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 5) return;
    p.moved = true;
    const px = e.pageX - p.scrollX, py = e.pageY - p.scrollY;
    p.to = p.slots.findIndex((r) => px >= r.left - 4 && px <= r.right + 4 && py >= r.top - 4 && py <= r.bottom + 4);
    // Move a placeholder in flex order. The real handle keeps pointer capture until release.
    const { x, y, width, height } = p.slots[p.from];
    const to = p.to < 0 ? p.from : p.to;
    const slot = { width, height, order: to * 2 + Math.sign(to - p.from) };
    const style = { width, height, left: x - p.bounds.left + dx, top: y - p.bounds.top + dy };
    setPreview({ from: p.from, specs, to, slot, style });
  }

  function drop(e) {
    const p = pointer.current;
    if (p?.id !== e.pointerId) return;
    move(e);
    // The click synthesized after a drag must not start a tap-to-move selection.
    pointer.current = { moved: p.moved };
    if (p.moved) place(p.specs[p.from], p.specs === specs && specs[p.to], e.currentTarget);
  }

  function cancel() {
    pointer.current = { moved: true };
    select(null);
    setPreview(null);
  }

  function handleKey(e, i) {
    if (e.key === "Escape") cancel();
    if (steps[e.key] && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      place(specs[i], specs[i + steps[e.key]], e.currentTarget);
    }
  }

  return (
    <>
      {specs.length > 1 && (
        <p className="sr-only" id={hint}>
          按方向键移动规格，或依次点选要移动的手柄和目标手柄。按 Esc 取消。
        </p>
      )}
      <div
        className="chips spec-chips"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) select(null);
        }}
      >
        {specs.length ? specs.map((spec, i) => {
          const moving = drag?.from === i;
          return (
            <motion.span
              key={spec}
              layout={still ? false : "position"}
              layoutDependency={moving ? specs : drag?.to ?? specs}
              transition={spring}
              data-moving={moving || undefined}
              style={moving ? drag.style : drag ? { order: i * 2 } : undefined}
            >
              {specs.length > 1 && (
                <button
                  type="button"
                  className="spec-handle"
                  aria-label={`移动${spec}，第 ${i + 1} 位`}
                  aria-pressed={selected === spec}
                  aria-describedby={hint}
                  title="拖动排序，或依次点选两个手柄"
                  onPointerDown={(e) => start(e, i)}
                  onPointerMove={move}
                  onPointerUp={drop}
                  onLostPointerCapture={(e) => {
                    if (pointer.current?.id === e.pointerId) cancel();
                  }}
                  onClick={(e) => {
                    if (e.detail && pointer.current?.moved) return;
                    if (selected) place(selected, spec, e.currentTarget);
                    else select(spec);
                  }}
                  onKeyDown={(e) => handleKey(e, i)}
                >
                  <GripVertical />
                </button>
              )}
              {spec}
              <button
                type="button"
                data-remove-spec={spec}
                aria-label={"去掉规格" + spec}
                onClick={() => actions.removeSpec(spec)}
              >
                <X />
              </button>
            </motion.span>
          );
        }) : "还没有常用规格。"}
        {drag && <span className="spec-slot" aria-hidden="true" style={drag.slot} />}
      </div>
    </>
  );
});
