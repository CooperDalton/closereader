import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPdfBucket } from "@/lib/env";

const pdfBucket = getPdfBucket();

function sanitizeFileName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const classId = formData.get("class_id");
    const title = formData.get("title");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "PDF file is required" }, { status: 400 });
    }

    if (typeof classId !== "string" || !classId) {
      return NextResponse.json({ error: "class_id is required" }, { status: 400 });
    }

    if (file.type !== "application/pdf") {
      return NextResponse.json({ error: "Only PDF uploads are allowed" }, { status: 400 });
    }

    const { data: classRecord, error: classError } = await supabase
      .from("classes")
      .select("id")
      .eq("id", classId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (classError) {
      return NextResponse.json({ error: classError.message }, { status: 500 });
    }

    if (!classRecord) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 });
    }

    const safeName = sanitizeFileName(file.name);
    const storagePath = `${user.id}/${classId}/${Date.now()}-${safeName}`;

    const { error: uploadError } = await supabase.storage.from(pdfBucket).upload(storagePath, file, {
      contentType: "application/pdf",
      upsert: false,
    });

    if (uploadError) {
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const resolvedTitle =
      typeof title === "string" && title.trim()
        ? title.trim()
        : file.name.replace(/\.pdf$/i, "").trim() || "Untitled PDF";

    const { data: document, error: insertError } = await supabase
      .from("documents")
      .insert({
        class_id: classId,
        user_id: user.id,
        title: resolvedTitle,
        storage_path: storagePath,
      })
      .select("*")
      .single();

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    return NextResponse.json({ document }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected upload error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
