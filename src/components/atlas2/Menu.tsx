"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

export type MenuEntry =
  | {
    label: string;
    onSelect: () => void;
    danger?: boolean;
    disabled?: boolean;
    hint?: string;
    icon?: IconName;
    testId?: string;
  }
  | { separator: true }
  | { heading: string };

function isAction(entry: MenuEntry): entry is Extract<MenuEntry, { label: string }> {
  return "label" in entry;
}

function focusMenuItem(popover: HTMLElement | null, index: number) {
  const nodes = Array.from(popover?.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)") || []);
  if (nodes.length === 0) return;
  const next = ((index % nodes.length) + nodes.length) % nodes.length;
  nodes[next]?.focus();
}

/**
 * Fixed-position placement next to a trigger, so popovers are never clipped by
 * scrolling toolbars or panels. Closes on outer scroll/resize via `onDismiss`.
 */
const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;

/**
 * Prefer the requested side, but flip when the popover does not fit there and
 * the other side has more room; cap the height to the room that is left so
 * every item stays reachable (scrolls inside the popover).
 */
export function choosePopoverPlacement(input: {
  preferred: "bottom" | "top";
  triggerTop: number;
  triggerBottom: number;
  viewportHeight: number;
  popoverHeight: number;
}): { placement: "bottom" | "top"; maxHeight: number } {
  const below = input.viewportHeight - input.triggerBottom - POPOVER_GAP - VIEWPORT_MARGIN;
  const above = input.triggerTop - POPOVER_GAP - VIEWPORT_MARGIN;
  const preferredRoom = input.preferred === "bottom" ? below : above;
  const otherRoom = input.preferred === "bottom" ? above : below;
  const placement = input.popoverHeight > preferredRoom && otherRoom > preferredRoom
    ? (input.preferred === "bottom" ? "top" : "bottom")
    : input.preferred;
  const room = placement === "bottom" ? below : above;
  return { placement, maxHeight: Math.max(120, Math.floor(room)) };
}

export function useAnchoredPopover(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  { align = "end", placement = "bottom", onDismiss, popoverRef }: {
    align?: "start" | "end";
    placement?: "bottom" | "top";
    onDismiss?: () => void;
    /** When given, the popover flips above/below to stay inside the viewport. */
    popoverRef?: RefObject<HTMLElement | null>;
  } = {},
): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useLayoutEffect(() => {
    if (!open) {
      setStyle(undefined);
      return;
    }
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next: CSSProperties = { position: "fixed" };
      if (align === "start") next.left = Math.max(VIEWPORT_MARGIN, rect.left);
      else next.right = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.right);
      const popover = popoverRef?.current;
      const chosen = popover
        ? choosePopoverPlacement({
          preferred: placement,
          triggerTop: rect.top,
          triggerBottom: rect.bottom,
          viewportHeight: window.innerHeight,
          popoverHeight: popover.scrollHeight,
        })
        : { placement, maxHeight: undefined };
      if (chosen.placement === "top") next.bottom = window.innerHeight - rect.top + POPOVER_GAP;
      else next.top = rect.bottom + POPOVER_GAP;
      if (chosen.maxHeight) next.maxHeight = chosen.maxHeight;
      setStyle(next);
    };
    place();
    const onScroll = (event: Event) => {
      const target = event.target;
      const trigger = triggerRef.current;
      // Only a scroll that moves the trigger itself should close the popover.
      if (target instanceof Node && target !== document && !(trigger && target.contains(trigger))) return;
      dismissRef.current?.();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [align, open, placement, popoverRef, triggerRef]);
  return style;
}

/**
 * Button + popover menu. Items are real `role="menuitem"` buttons with arrow-key
 * navigation; Escape closes and returns focus to the trigger.
 */
export function Menu({
  items,
  children,
  ariaLabel,
  triggerClassName = "btn btn-sm",
  align = "end",
  placement = "bottom",
  testId,
  disabled = false,
  title,
}: {
  items: MenuEntry[];
  children: ReactNode;
  ariaLabel?: string;
  triggerClassName?: string;
  align?: "start" | "end";
  placement?: "bottom" | "top";
  testId?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const focusItem = (index: number) => focusMenuItem(popoverRef.current, index);

  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => focusMenuItem(popoverRef.current, 0));
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && (rootRef.current?.contains(event.target) || popoverRef.current?.contains(event.target))) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [close, open]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const nodes = Array.from(popoverRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)") || []);
    const index = nodes.findIndex((node) => node === document.activeElement);
    if (event.key === "ArrowDown") { event.preventDefault(); focusItem(index + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); focusItem(index - 1); }
    else if (event.key === "Home") { event.preventDefault(); focusItem(0); }
    else if (event.key === "End") { event.preventDefault(); focusItem(nodes.length - 1); }
    else if (event.key === "Tab") setOpen(false);
  };

  const withIcons = items.some((entry) => isAction(entry) && entry.icon);
  const popoverStyle = useAnchoredPopover(open, triggerRef, { align, placement, popoverRef, onDismiss: () => setOpen(false) });

  return (
    <div className="menu-anchor" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        title={title}
        data-testid={testId}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children}
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={popoverRef}
          id={menuId}
          className="menu-popover"
          role="menu"
          aria-label={ariaLabel}
          data-align={align}
          data-placement={placement}
          style={popoverStyle}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((entry, index) => {
            if ("separator" in entry) return <div key={`sep-${index}`} className="menu-sep" role="separator" />;
            if ("heading" in entry) return <div key={`h-${index}`} className="menu-label" role="presentation">{entry.heading}</div>;
            if (!isAction(entry)) return null;
            return (
              <button
                key={`${entry.label}-${index}`}
                type="button"
                role="menuitem"
                className={`menu-item${entry.danger ? " danger" : ""}`}
                disabled={entry.disabled}
                data-testid={entry.testId}
                onClick={() => {
                  close(false);
                  entry.onSelect();
                }}
              >
                {entry.icon ? <Icon name={entry.icon} /> : withIcons ? <span className="menu-icon-spacer" aria-hidden="true" /> : null}
                <span>{entry.label}</span>
                {entry.hint && <span className="menu-hint">{entry.hint}</span>}
              </button>
            );
          })}
        </div>,
        // Portaled: a transformed ancestor (virtualized lists) would otherwise
        // become the containing block of this position:fixed popover.
        document.body,
      )}
    </div>
  );
}
