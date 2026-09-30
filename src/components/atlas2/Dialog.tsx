"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

/** Open dialogs, innermost last; only the top one reacts to Escape and Tab. */
const dialogStack: symbol[] = [];

const FOCUSABLE = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/**
 * Modal dialog: scrim, labelled card, Escape/backdrop to close, focus kept
 * inside while open and returned to the opener on close.
 */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  size = "md",
  testId,
  role = "dialog",
  className = "",
  dismissible = true,
  hideClose = false,
  initialFocus = "first",
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  testId?: string;
  role?: "dialog" | "alertdialog";
  className?: string;
  dismissible?: boolean;
  hideClose?: boolean;
  /** "first": first control in the body (or [data-autofocus]); "card": the dialog itself. */
  initialFocus?: "first" | "card";
}) {
  const titleId = useId();
  const descId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const token = Symbol("dialog");
    dialogStack.push(token);
    const previous = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    const preferred = card?.querySelector<HTMLElement>("[data-autofocus]");
    const first = preferred
      || (initialFocus === "card" ? card : null)
      || card?.querySelector<HTMLElement>(`.dialog-body ${FOCUSABLE}`)
      || card?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== token) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (dismissible) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !cardRef.current) return;
      const nodes = Array.from(cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((node) => node.offsetParent !== null);
      if (nodes.length === 0) return;
      const firstNode = nodes[0];
      const lastNode = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === firstNode) {
        event.preventDefault();
        lastNode.focus();
      } else if (!event.shiftKey && document.activeElement === lastNode) {
        event.preventDefault();
        firstNode.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const index = dialogStack.indexOf(token);
      if (index >= 0) dialogStack.splice(index, 1);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [dismissible, initialFocus]);

  return (
    <div
      className={`studio-dialog ${className}`.trim()}
      data-testid={testId}
      onPointerDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={cardRef}
        className="studio-dialog-card"
        data-size={size}
        tabIndex={-1}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <header className="dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p id={descId}>{description}</p>}
          </div>
          {!hideClose && dismissible && (
            <button type="button" className="icon-command" aria-label="닫기" onClick={() => onCloseRef.current()}>
              <Icon name="close" />
            </button>
          )}
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}
