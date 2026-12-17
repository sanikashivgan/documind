// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createAuthCallbackHandler(deps: { supabase: any }) {
  return async (request: Request): Promise<Response> => {
    const requestUrl = new URL(request.url);
    const code = requestUrl.searchParams.get("code");
    const tokenHash = requestUrl.searchParams.get("token_hash");
    const type = requestUrl.searchParams.get("type");
    const requestedNext = requestUrl.searchParams.get("next") ?? (type === "recovery" ? "/reset-password" : "/dashboard");
    const next =
      requestedNext.startsWith("/") && !requestedNext.startsWith("//")
        ? requestedNext
        : "/dashboard";

    let error: { message?: string } | null = null;

    if (code) {
      const result = await deps.supabase.auth.exchangeCodeForSession(code);
      error = result.error ?? null;
    } else if (tokenHash && type === "recovery") {
      const result = await deps.supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: "recovery",
      });
      error = result.error ?? null;
    } else {
      return Response.redirect(
        new URL("/reset-password?error=recovery", requestUrl.origin),
      );
    }

    if (!error) {
      return Response.redirect(new URL(next, requestUrl.origin));
    }

    if (next === "/reset-password") {
      return Response.redirect(
        new URL("/reset-password?error=recovery", requestUrl.origin),
      );
    }

    return Response.redirect(
      new URL("/login?error=confirmation", requestUrl.origin),
    );
  };
}
