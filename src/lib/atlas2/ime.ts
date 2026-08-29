export function isImeComposing(event: {
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
  isComposing?: boolean;
  key?: string;
  keyCode?: number;
}): boolean {
  if (event.nativeEvent?.isComposing) return true;
  if (event.isComposing) return true;
  if (event.nativeEvent?.keyCode === 229 || event.keyCode === 229) return true;
  return false;
}

export function shouldSubmitOnEnter(event: {
  key: string;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
  isComposing?: boolean;
  keyCode?: number;
}): boolean {
  return event.key === "Enter" && !isImeComposing(event);
}
