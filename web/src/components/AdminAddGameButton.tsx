"use client";

import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";

export function AdminAddGameButton({
  href,
  label = "+ Add New Game",
}: {
  href: string;
  label?: string;
}) {
  const { isAdmin, loading } = useAuth();
  if (loading || !isAdmin) return null;

  return (
    <Link
      href={href}
      prefetch={false}
      className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-zinc-950 shadow-xs transition-colors hover:bg-amber-400"
    >
      <span>{label}</span>
    </Link>
  );
}
