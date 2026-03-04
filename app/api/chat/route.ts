import { smoothStream, streamText } from "ai";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { NextResponse } from "next/server";
import { EXPLAIN_PROMPT, SYSTEM_PROMPT } from "@/lib/constants";
import { getAiModel } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import type { ChatMode, ContextAttachmentInput } from "@/lib/types";

export const maxDuration = 60;

const inputSchema = z.object({
  chat_id: z.string().uuid(),
  user_text: z.string().max(10000).optional().default(""),
  context_attachments: z
    .array(
      z.object({
        document_id: z.string().uuid(),
        quote_text: z.string().min(1).max(10000),
        page_number: z.number().int().nullable().optional(),
        anchors_json: z.record(z.unknown()).nullable().optional(),
      }),
    )
    .default([]),
  mode: z.enum(["ask", "explain"]).default("ask"),
});

type HistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

function buildUserPrompt(
  userText: string,
  contextAttachments: ContextAttachmentInput[],
  mode: ChatMode,
) {
  const resolvedUserText = mode === "explain" ? EXPLAIN_PROMPT : userText.trim();

  const context =
    contextAttachments.length > 0
      ? contextAttachments
          .map((attachment, index) => {
            const page = attachment.page_number ? ` (p. ${attachment.page_number})` : "";
            return `Quote ${index + 1}${page}: "${attachment.quote_text}"`;
          })
          .join("\n")
      : "None";

  return `Attached context:\n${context}\n\nUser question: ${resolvedUserText}`;
}

export async function POST(request: Request) {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return NextResponse.json(
        {
          error: "OPENAI_API_KEY is missing. Set it in your environment before using chat.",
        },
        { status: 500 },
      );
    }

    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = inputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const { chat_id, user_text, context_attachments, mode } = parsed.data;

    const { data: chat, error: chatError } = await supabase
      .from("chats")
      .select("id")
      .eq("id", chat_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (chatError) {
      return NextResponse.json({ error: chatError.message }, { status: 500 });
    }

    if (!chat) {
      return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    }

    if (mode === "ask" && !user_text.trim()) {
      return NextResponse.json({ error: "user_text is required in ask mode" }, { status: 400 });
    }

    const userPrompt = buildUserPrompt(user_text, context_attachments, mode);

    const { data: historyRows, error: historyError } = await supabase
      .from("messages")
      .select("role, content")
      .eq("chat_id", chat_id)
      .order("created_at", { ascending: true })
      .limit(30);

    if (historyError) {
      return NextResponse.json({ error: historyError.message }, { status: 500 });
    }

    const historyMessages: HistoryMessage[] = (historyRows ?? []) as HistoryMessage[];

    const { data: insertedUserMessage, error: insertUserError } = await supabase
      .from("messages")
      .insert({
        chat_id,
        role: "user",
        content: mode === "explain" ? EXPLAIN_PROMPT : user_text.trim(),
      })
      .select("id")
      .single();

    if (insertUserError || !insertedUserMessage) {
      return NextResponse.json({ error: insertUserError?.message ?? "Could not save user message" }, { status: 500 });
    }

    if (context_attachments.length > 0) {
      const rows = context_attachments.map((attachment) => ({
        message_id: insertedUserMessage.id,
        document_id: attachment.document_id,
        page_number: attachment.page_number ?? null,
        quote_text: attachment.quote_text,
        anchors_json: attachment.anchors_json ?? null,
      }));

      const { error: contextError } = await supabase.from("message_context").insert(rows);

      if (contextError) {
        return NextResponse.json({ error: contextError.message }, { status: 500 });
      }
    }

    const result = streamText({
      model: openai(getAiModel()),
      system: SYSTEM_PROMPT,
      experimental_transform: smoothStream({
        chunking: "word",
        delayInMs: 8,
      }),
      messages: [
        ...historyMessages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        {
          role: "user",
          content: userPrompt,
        },
      ],
      onFinish: async ({ text }) => {
        await supabase.from("messages").insert({
          chat_id,
          role: "assistant",
          content: text,
        });
      },
    });

    return result.toTextStreamResponse({
      headers: {
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected chat error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
