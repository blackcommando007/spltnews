"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { signInWithEmail, signUpWithEmail } from "@/lib/auth";

export function AuthFormCard({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const { user, profile, isConfigured, refreshAuth, signOut } = useAuth();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const isSignup = mode === "signup";

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!email.trim() || !password) {
      setErrorMessage("Please enter both your email address and password.");
      return;
    }
    if (isSignup && password.length < 6) {
      setErrorMessage("Password must be at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        const result = await signUpWithEmail({
          email,
          password,
          displayName,
        });
        if (result.confirmationRequired) {
          setSuccessMessage(
            "Account created! Check your inbox to confirm your email address, then log in."
          );
          setPassword("");
          return;
        }
        await refreshAuth();
        router.push("/");
      } else {
        await signInWithEmail({ email, password });
        await refreshAuth();
        router.push("/");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Authentication failed. Please check your details and try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (user) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-8">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">
              Signed In
            </span>
            {profile?.role === "admin" && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold tracking-wider text-amber-900 uppercase dark:bg-amber-950 dark:text-amber-300">
                Admin
              </span>
            )}
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            Welcome, {profile?.display_name || user.displayName}
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {user.email} · Your Briefing Clusters and TWTW scores sync to your
            account automatically.
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Link
            href="/"
            prefetch={false}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Go to Briefings
          </Link>
          <Link
            href="/games/clusters"
            prefetch={false}
            className="rounded-xl border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Play Clusters
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-xl border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            Log out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <Link
          href="/"
          prefetch={false}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          ← Back to Briefings
        </Link>
      </div>

      <section className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 sm:p-8">
        <div className="space-y-1.5">
          <span className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
            SPLTNEWS Account
          </span>
          <h1 className="text-2xl font-bold tracking-tight">
            {isSignup ? "Create your account" : "Welcome back"}
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {isSignup
              ? "Save your Briefing Clusters streaks and 10-week TWTW score history across devices."
              : "Sign in to sync your game streaks and weekly quiz scores."}
          </p>
        </div>

        {!isConfigured && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            Account sign-in will activate once Supabase environment keys are
            connected. You can continue reading briefings and playing games
            right away.
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
          >
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
          >
            {successMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {isSignup && (
            <div className="space-y-1.5">
              <label
                htmlFor="auth-display-name"
                className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                Display Name
              </label>
              <input
                id="auth-display-name"
                type="text"
                autoComplete="name"
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Tan"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-300"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="auth-email"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-300"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={isSignup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSignup ? "At least 6 characters" : "••••••••"}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-300"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !isConfigured}
            className="w-full rounded-xl bg-zinc-900 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {submitting
              ? isSignup
                ? "Creating account…"
                : "Signing in…"
              : isSignup
              ? "Sign up"
              : "Log in"}
          </button>
        </form>

        <p className="mt-5 border-t border-zinc-100 pt-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          {isSignup ? (
            <>
              Already have an account?{" "}
              <Link
                href="/login"
                prefetch={false}
                className="font-semibold text-zinc-900 underline underline-offset-2 dark:text-zinc-100"
              >
                Log in
              </Link>
            </>
          ) : (
            <>
              New to SPLTNEWS?{" "}
              <Link
                href="/signup"
                prefetch={false}
                className="font-semibold text-zinc-900 underline underline-offset-2 dark:text-zinc-100"
              >
                Sign up
              </Link>
            </>
          )}
        </p>
      </section>
    </div>
  );
}
