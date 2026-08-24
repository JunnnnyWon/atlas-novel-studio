import { Suspense } from "react";
import { Studio } from "@/components/atlas2/Studio";

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<div className="studio-boot">작업실을 여는 중</div>}>
        <Studio />
      </Suspense>
      {children}
    </>
  );
}
