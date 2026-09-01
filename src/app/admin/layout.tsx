import type { Metadata } from "next";
import "./admin.css";

export const metadata: Metadata = {
  title: "Atlas 운영 콘솔",
  description: "플랫폼 운영자 전용 관제탑",
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-shell">{children}</div>;
}
