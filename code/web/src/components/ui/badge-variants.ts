import { cva } from "class-variance-authority";

/** The shadcn badge recipe without a hydrated component; list rows are DOM-owned. */
export const badgeVariants = cva(
  "inline-flex h-5 w-fit shrink-0 items-center justify-center rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        outline: "border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
