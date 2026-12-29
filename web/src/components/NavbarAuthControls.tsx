"use client";

import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";

export function NavbarAuthControls() {
  const { user, profile, isAdmin, loading, signOut } = useAuth();

  if (loading) {
    return (
      <span
        className="h-6 w-20 animate-pulse rounded-full bg-zinc-100 dark:bg-zinc-800"
        aria-hidden="true"
      />
    );
  }

  if (user) {
    const name = profile?.display_name || user.displayName;
    return (
      <div className="flex items-center gap-2 border-l border-zinc-200 pl-2.5 sm:pl-3.5 dark:border-zinc-800">
        <span className="max-w-[110px] truncate text-xs font-semibold text-zinc-800 sm:max-w-[150px] dark:text-zinc-200">
          {name}
        </span>
        {isAdmin && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold tracking-wider text-amber-900 uppercase dark:bg-amber-950 dark:text-amber-300">
            Admin
          </span>
        )}
        <button
          type="button"
          onClick={() => void signOut()}
          className="rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          Log out
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 border-l border-zinc-200 pl-2.5 sm:pl-3.5 dark:border-zinc-800">
      <Link
        href="/login"
        prefetch={false}
        className="text-xs font-semibold text-zinc-600 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        Log in
      </Link>
      <Link
        href="/signup"
        prefetch={false}
        className="rounded-full border border-zinc-900 bg-zinc-900 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
      >
        Sign up
      </Link>
    </div>
  );
}
