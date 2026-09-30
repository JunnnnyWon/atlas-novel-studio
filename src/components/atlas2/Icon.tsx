import type { SVGProps } from "react";

export type IconName =
  | "close"
  | "more"
  | "sidebar"
  | "panel-right"
  | "plus"
  | "search"
  | "history"
  | "chevron-down"
  | "chevron-left"
  | "check"
  | "sparkle"
  | "undo"
  | "redo"
  | "upload"
  | "file"
  | "inbox"
  | "focus"
  | "sun"
  | "moon"
  | "archive";

const PATHS: Record<IconName, React.ReactNode> = {
  close: <path d="M4.5 4.5l7 7m0-7l-7 7" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
      <path d="M6 2.75v10.5" />
    </>
  ),
  "panel-right": (
    <>
      <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
      <path d="M10 2.75v10.5" />
    </>
  ),
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="M10 10l3 3" />
    </>
  ),
  history: (
    <>
      <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.77" />
      <path d="M2.5 2.75v2.5H5" />
      <path d="M8 5.25V8l1.9 1.2" />
    </>
  ),
  "chevron-down": <path d="M4 6l4 4 4-4" />,
  "chevron-left": <path d="M10 4L6 8l4 4" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  sparkle: <path d="M8 2.5l1.3 3.2 3.2 1.3-3.2 1.3L8 11.5 6.7 8.3 3.5 7l3.2-1.3zM12.5 11l.5 1.3 1.3.5-1.3.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5z" />,
  undo: (
    <>
      <path d="M4 6.5h6a3 3 0 0 1 0 6H7.5" />
      <path d="M6.5 4L4 6.5 6.5 9" />
    </>
  ),
  redo: (
    <>
      <path d="M12 6.5H6a3 3 0 0 0 0 6h2.5" />
      <path d="M9.5 4L12 6.5 9.5 9" />
    </>
  ),
  upload: (
    <>
      <path d="M8 10.5V3M5 5.75L8 2.75l3 3" />
      <path d="M3 10.5v1.75c0 .55.45 1 1 1h8c.55 0 1-.45 1-1V10.5" />
    </>
  ),
  file: (
    <>
      <path d="M4.25 2.25h5l2.5 2.5v9h-7.5z" />
      <path d="M9 2.25v2.75h2.75" />
    </>
  ),
  inbox: (
    <>
      <path d="M2.5 9l1.5-5.75h8L13.5 9v3.75h-11z" />
      <path d="M2.5 9h3l.75 1.5h3.5L10.5 9h3" />
    </>
  ),
  focus: (
    <>
      <path d="M2.75 5.5V2.75H5.5M10.5 2.75h2.75V5.5M13.25 10.5v2.75H10.5M5.5 13.25H2.75V10.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05" />
    </>
  ),
  moon: <path d="M12.75 9.6A5 5 0 0 1 6.4 3.25a5 5 0 1 0 6.35 6.35z" />,
  archive: (
    <>
      <rect x="2.25" y="3" width="11.5" height="3" rx="1" />
      <path d="M3.25 6v6.25c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1V6M6.5 8.75h3" />
    </>
  ),
};

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
