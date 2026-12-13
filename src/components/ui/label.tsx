import { cn } from "@/lib/utils";

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "font-display text-[13px] font-semibold tracking-[-0.01em] leading-none text-foreground",
        className
      )}
      {...props}
    />
  );
}
