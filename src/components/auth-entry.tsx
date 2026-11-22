import { connection } from "next/server";
import { redirect } from "next/navigation";
import { currentCustomer } from "@/lib/auth/session";
import { AuthForm } from "./auth-form";

export async function AuthEntry({ mode }: { mode: "login" | "register" }) {
  await connection();
  let user;
  try { user = await currentCustomer(); } catch {
    return <p role="alert" className="auth-error">Authentication is temporarily unavailable. Please try again shortly.</p>;
  }
  if (user) redirect("/");
  return <AuthForm mode={mode} />;
}
