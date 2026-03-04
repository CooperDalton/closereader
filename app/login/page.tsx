"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const [loading, setLoading] = useState(false);

  const handleGoogleLogin = async () => {
    setLoading(true);
    const supabase = createClient();

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=/workspace`,
      },
    });

    if (error) {
      setLoading(false);
      alert(error.message);
    }
  };

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,#f5efe6_0%,#f8f7f4_45%,#f1efe9_100%)] p-6 text-stone-900">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] max-w-4xl items-center justify-center">
        <section className="w-full max-w-xl rounded-3xl border border-stone-300/60 bg-white/90 p-10 shadow-[0_25px_80px_-30px_rgba(53,40,24,0.35)] backdrop-blur">
          <p className="mb-2 text-sm font-semibold tracking-[0.22em] text-stone-500 uppercase">CloseReader</p>
          <h1 className="font-[var(--font-reading)] text-4xl leading-tight font-semibold text-stone-900">
            Read Dense PDFs With Inline AI Help
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-stone-700">
            Highlight difficult passages, ask custom questions, or get instant plain-English explanations inside one workspace.
          </p>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="mt-10 inline-flex h-12 items-center justify-center rounded-xl bg-stone-900 px-5 text-sm font-semibold text-white transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Redirecting..." : "Continue With Google"}
          </button>
        </section>
      </div>
    </main>
  );
}
