export function maskEmail(email: string | null | undefined, reveal = false): string | null {
  if (!email) return null;
  if (reveal) return email;
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***@${email.slice(at + 1)}`;
}

export function redactSecretName(name: string): { env: string; configured: boolean } {
  return { env: name, configured: Boolean(process.env[name]?.trim()) };
}
