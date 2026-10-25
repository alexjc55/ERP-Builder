import { createContext, type ReactNode } from "react";
import type { DataDirection } from "@/lib/dataDirection";
import { cn } from "@/lib/utils";

export const DataDirectionContext = createContext<DataDirection | undefined>(undefined);
export function DataDirectionContent({ direction, children, className }: {
  direction: DataDirection; children: ReactNode; className?: string;
}) {
  return <DataDirectionContext.Provider value={direction}>
    <div dir={direction} style={{ textAlign: "start" }} className={cn("min-w-0", className)}>{children}</div>
  </DataDirectionContext.Provider>;
}
