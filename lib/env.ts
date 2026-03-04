export function getRequiredEnv(
  name: "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SUPABASE_ANON_KEY" | "OPENAI_API_KEY",
) {
  const value =
    name === "NEXT_PUBLIC_SUPABASE_URL"
      ? process.env.NEXT_PUBLIC_SUPABASE_URL
      : name === "NEXT_PUBLIC_SUPABASE_ANON_KEY"
        ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
        : process.env.OPENAI_API_KEY;

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function getPdfBucket() {
  return process.env.NEXT_PUBLIC_SUPABASE_PDF_BUCKET ?? "pdfs";
}

export function getAiModel() {
  return process.env.AI_MODEL ?? "gpt-4o-mini";
}
