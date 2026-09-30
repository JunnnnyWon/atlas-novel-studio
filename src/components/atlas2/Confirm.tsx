"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Dialog } from "./Dialog";

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const nativeConfirm: ConfirmFn = async (options) => {
  if (typeof window === "undefined") return false;
  const body = typeof options.body === "string" ? `\n\n${options.body}` : "";
  return window.confirm(`${options.title}${body}`);
};

const ConfirmContext = createContext<ConfirmFn>(nativeConfirm);

/** `const confirm = useConfirm(); if (!(await confirm({ title }))) return;` */
export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    resolveRef.current?.(false);
    setRequest(options);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  const settle = (value: boolean) => {
    resolveRef.current?.(value);
    resolveRef.current = null;
    setRequest(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <Dialog
          role="alertdialog"
          size="sm"
          className="confirm-dialog"
          title={request.title}
          onClose={() => settle(false)}
          hideClose
          footer={(
            <>
              <button type="button" className="btn" onClick={() => settle(false)} data-autofocus={request.danger ? "" : undefined}>
                {request.cancelLabel || "취소"}
              </button>
              <button
                type="button"
                className={`btn ${request.danger ? "btn-danger-solid" : "btn-primary"}`}
                onClick={() => settle(true)}
                data-autofocus={request.danger ? undefined : ""}
              >
                {request.confirmLabel || "확인"}
              </button>
            </>
          )}
        >
          {request.body ? <div className="confirm-body">{request.body}</div> : null}
        </Dialog>
      )}
    </ConfirmContext.Provider>
  );
}
