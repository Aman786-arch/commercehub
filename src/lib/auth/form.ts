type Credentials = {
  email: FormDataEntryValue | null;
  password: FormDataEntryValue | null;
  name?: FormDataEntryValue | null;
};

type Dependencies = {
  request: typeof fetch;
  reset: () => void;
  router: { replace: (href: string) => void; refresh: () => void };
};

/** Both successful forms return to the storefront; the server owns session policy. */
export async function submitCustomerAuth(
  mode: "login" | "register",
  credentials: Credentials,
  { request, reset, router }: Dependencies,
): Promise<string | null> {
  try {
    const response = await request(`/api/auth/${mode === "register" ? "sign-up" : "sign-in"}/email`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    const result = await response.json();
    if (!response.ok) return result.error ?? "Unable to complete this request.";
    reset();
    router.replace("/");
    router.refresh();
    return null;
  } catch {
    return "Unable to connect. Please try again shortly.";
  }
}
