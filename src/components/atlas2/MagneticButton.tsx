"use client";

import { useRef, type MouseEvent, type ReactNode } from "react";

export function MagneticButton({
  children,
  className = "",
  onClick,
  disabled = false,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  const handleMouseMove = (e: MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const button = buttonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;

    const strength = 0.3;
    button.style.setProperty("--mouse-x", `${x * strength}px`);
    button.style.setProperty("--mouse-y", `${y * strength}px`);
  };

  const handleMouseLeave = () => {
    const button = buttonRef.current;
    if (!button) return;

    button.style.setProperty("--mouse-x", "0px");
    button.style.setProperty("--mouse-y", "0px");
  };

  return (
    <button
      ref={buttonRef}
      className={`btn-magnetic ${className}`}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      disabled={disabled}
    >
      <span className="btn-magnetic-bg" />
      <span className="btn-magnetic-text">{children}</span>
    </button>
  );
}
