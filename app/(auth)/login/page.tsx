import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, string> = {
  no_profile: "Your account isn't linked to a clinic yet. Contact your practice administrator.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const error = typeof params.error === "string" ? NOTICES[params.error] : undefined;

  return (
    <main className="flex min-h-full flex-1 items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-10">
          <p className="text-2xl font-semibold tracking-tight">Samantha</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Document filing for your practice. Sign in to continue.
          </p>
        </div>
        <LoginForm next={next} notice={error} />
      </div>
    </main>
  );
}
