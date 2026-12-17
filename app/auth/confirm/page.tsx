"use client";

import Link from "next/link";
import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function safeNextPath(value: string | null) {
  if (value && value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }
  return "/reset-password";
}

function ConfirmRecoveryForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const next = safeNextPath(searchParams.get("next"));

  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [hasError, setHasError] = useState(false);

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    setHasError(false);

    if (!tokenHash || type !== "recovery") {
      setMessage("This password reset link is invalid or has expired. Request a new link to continue.");
      setHasError(true);
      setPending(false);
      return;
    }

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: "recovery",
      });

      if (error) {
        setMessage("This password reset link is invalid or has expired. Request a new link to continue.");
        setHasError(true);
        return;
      }

      router.replace(next);
      router.refresh();
    } catch {
      setMessage("We couldn't verify your reset link. Request a new link and try again.");
      setHasError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={handleConfirm} noValidate>
      <p className="text-sm leading-relaxed text-muted">
        Confirm that you requested a password reset for your DocuMind account.
      </p>

      {message ? (
        <p
          className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${
            hasError
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-emerald-200 bg-emerald-50 text-emerald-700"
          }`}
          role={hasError ? "alert" : "status"}
        >
          {message}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending || !tokenHash || type !== "recovery"}
        className="primary-button w-full"
      >
        {pending ? "Confirming..." : "Confirm password reset"}
      </button>

      <p className="text-center text-sm text-muted">
        Need a new reset link?{" "}
        <Link
          href="/forgot-password"
          className="font-medium text-accent hover:text-teal-800"
        >
          Request one
        </Link>
      </p>
    </form>
  );
}

export default function ConfirmRecoveryPage() {
  return (
    <>
      <meta name="referrer" content="no-referrer" />
      <Suspense
        fallback={
          <p className="text-sm text-muted" role="status">
            Checking your reset link...
          </p>
        }
      >
        <ConfirmRecoveryForm />
      </Suspense>
    </>
  );
}
