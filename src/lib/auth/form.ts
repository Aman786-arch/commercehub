type Credentials = {
  email: FormDataEntryValue | null;
  password: FormDataEntryValue | null;
  name?: FormDataEntryValue | null;
};

type Dependencies = {
  request: typeof fetch;
  reset: () => void;
  router: { replace: (href: string) => void; refresh: () => void };
  complete?: (kind: "login" | "register") => Promise<void>;
};

/** The server owns session policy; registration deliberately never signs in. */
export async function submitCustomerAuth(
  mode: "login" | "register",
  credentials: Credentials,
  { request, reset, router, complete }: Dependencies,
): Promise<string | null> {
  try {
    const response = await request(`/api/auth/${mode === "register" ? "sign-up" : "sign-in"}/email`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    const result = await response.json();
    if (!response.ok) return result.error ?? "Unable to complete this request.";
    reset();
    if (complete) await complete(mode);
    else { router.replace(mode === "register" ? "/login" : "/"); router.refresh(); }
    return null;
  } catch {
    return "Unable to connect. Please try again shortly.";
  }
}
