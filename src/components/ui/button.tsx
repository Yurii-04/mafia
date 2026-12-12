import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "round";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-meet-accent text-meet-bg hover:brightness-110 rounded-full px-5 h-10 font-medium",
  secondary: "bg-meet-surface text-meet-text hover:bg-meet-surface-hover rounded-full px-5 h-10 font-medium",
  ghost: "text-meet-accent hover:bg-white/5 rounded-full px-4 h-10 font-medium",
  danger: "bg-meet-danger text-white hover:brightness-110 rounded-full px-5 h-10 font-medium",
  round:
    "bg-meet-surface text-meet-text hover:bg-meet-surface-hover rounded-full size-12 grid place-items-center",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 transition disabled:pointer-events-none disabled:opacity-40 ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}
