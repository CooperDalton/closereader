"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { Document as PdfDocument, Page, pdfjs } from "react-pdf";
import { createPortal } from "react-dom";
import { createClient } from "@/lib/supabase/client";
import { EXPLAIN_PROMPT } from "@/lib/constants";
import { getPdfBucket } from "@/lib/env";
import type {
  ChatRecord,
  ClassRecord,
  ContextAttachmentInput,
  DocumentRecord,
  MessageRecord,
} from "@/lib/types";

if (typeof window !== "undefined") {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
}

type PendingAttachment = ContextAttachmentInput & {
  local_id: string;
};

type UiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  contextAttachments: PendingAttachment[];
};

type SelectionState = {
  quote_text: string;
  page_number: number | null;
  x: number;
  y: number;
};

type WorkspaceShellProps = {
  userId: string;
  userEmail: string | null;
};

const pdfBucket = getPdfBucket();

function toLocalAttachment(input: ContextAttachmentInput): PendingAttachment {
  return {
    ...input,
    local_id: typeof crypto !== "undefined" ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
  };
}

function inferPageNumber(node: Node | null): number | null {
  let current: Node | null = node;

  while (current) {
    if (current instanceof HTMLElement) {
      const pageNumberAttr = current.getAttribute("data-page-number");
      if (pageNumberAttr) {
        const parsed = Number.parseInt(pageNumberAttr, 10);
        return Number.isFinite(parsed) ? parsed : null;
      }
    }

    current = current.parentNode;
  }

  return null;
}

function mapMessages(rawMessages: MessageRecord[] | null): UiMessage[] {
  if (!rawMessages) {
    return [];
  }

  return rawMessages.map((message) => {
    const contextAttachments = (message.message_context ?? []).map((attachment) => ({
      document_id: attachment.document_id,
      quote_text: attachment.quote_text,
      page_number: attachment.page_number,
      anchors_json: attachment.anchors_json,
      local_id: attachment.id,
    }));

    return {
      id: message.id,
      role: message.role,
      content: message.content,
      created_at: message.created_at,
      contextAttachments,
    };
  });
}

export function WorkspaceShell({ userId, userEmail }: WorkspaceShellProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const initializedFromQueryRef = useRef(false);

  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);

  const [newClassName, setNewClassName] = useState("");
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);

  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);

  const [navLoading, setNavLoading] = useState(true);
  const [chatLoading, setChatLoading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [chatPanelWidth, setChatPanelWidth] = useState(420);
  const [uploadModeClassId, setUploadModeClassId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const selectedDocument = useMemo(
    () => documents.find((document) => document.id === selectedDocumentId) ?? null,
    [documents, selectedDocumentId],
  );

  const refreshNavigationData = useCallback(async () => {
    setNavLoading(true);

    const [{ data: classRows, error: classError }, { data: documentRows, error: documentError }] =
      await Promise.all([
        supabase.from("classes").select("*").order("created_at", { ascending: false }),
        supabase.from("documents").select("*").order("created_at", { ascending: false }),
      ]);

    if (classError) {
      alert(classError.message);
      setNavLoading(false);
      return;
    }

    if (documentError) {
      alert(documentError.message);
      setNavLoading(false);
      return;
    }

    setClasses((classRows ?? []) as ClassRecord[]);
    setDocuments((documentRows ?? []) as DocumentRecord[]);
    setNavLoading(false);
  }, [supabase]);

  const ensureDocumentChat = useCallback(async (classId: string, documentId: string) => {
    const { data: existingChat, error: existingChatError } = await supabase
      .from("chats")
      .select("*")
      .eq("class_id", classId)
      .eq("document_id", documentId)
      .maybeSingle();

    if (existingChatError) {
      throw existingChatError;
    }

    if (existingChat) {
      return (existingChat as ChatRecord).id;
    }

    const { data: createdChat, error: createError } = await supabase
      .from("chats")
      .insert({
        class_id: classId,
        document_id: documentId,
        user_id: userId,
      })
      .select("*")
      .single();

    if (createError || !createdChat) {
      throw createError ?? new Error("Failed to create chat");
    }

    return (createdChat as ChatRecord).id;
  }, [supabase, userId]);

  const loadMessages = useCallback(async (chatId: string) => {
    const { data, error } = await supabase
      .from("messages")
      .select("id, chat_id, role, content, created_at, message_context(*)")
      .eq("chat_id", chatId)
      .order("created_at", { ascending: true });

    if (error) {
      throw error;
    }

    return mapMessages((data ?? []) as MessageRecord[]);
  }, [supabase]);

  useEffect(() => {
    void refreshNavigationData();
  }, [refreshNavigationData]);

  useEffect(() => {
    if (classes.length === 0) {
      setSelectedClassId(null);
      return;
    }

    setSelectedClassId((previous) => {
      if (previous && classes.some((classItem) => classItem.id === previous)) {
        return previous;
      }

      return classes[0].id;
    });
  }, [classes]);

  useEffect(() => {
    if (initializedFromQueryRef.current || navLoading) {
      return;
    }

    const requestedClassId = searchParams.get("classId");
    const requestedDocumentId = searchParams.get("documentId");
    const newChat = searchParams.get("newChat") === "1";

    if (requestedClassId && classes.some((classItem) => classItem.id === requestedClassId)) {
      setSelectedClassId(requestedClassId);

      if (newChat) {
        setUploadModeClassId(requestedClassId);
        setSelectedDocumentId(null);
      } else if (
        requestedDocumentId &&
        documents.some((document) => document.id === requestedDocumentId && document.class_id === requestedClassId)
      ) {
        setUploadModeClassId(null);
        setSelectedDocumentId(requestedDocumentId);
      }
    }

    initializedFromQueryRef.current = true;
  }, [classes, documents, navLoading, searchParams]);

  useEffect(() => {
    if (!selectedClassId) {
      setSelectedDocumentId(null);
      return;
    }

    const classDocuments = documents.filter((document) => document.class_id === selectedClassId);

    setSelectedDocumentId((previous) => {
      if (uploadModeClassId === selectedClassId) {
        return null;
      }

      if (previous && classDocuments.some((document) => document.id === previous)) {
        return previous;
      }

      return classDocuments[0]?.id ?? null;
    });
  }, [documents, selectedClassId, uploadModeClassId]);

  useEffect(() => {
    if (!selectedClassId || !selectedDocumentId) {
      setActiveChatId(null);
      setMessages([]);
      return;
    }

    let cancelled = false;

    const run = async () => {
      setChatLoading(true);

      try {
        const chatId = await ensureDocumentChat(selectedClassId, selectedDocumentId);
        if (cancelled) {
          return;
        }

        setActiveChatId(chatId);
        const initialMessages = await loadMessages(chatId);

        if (!cancelled) {
          setMessages(initialMessages);
        }
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to load chat";
          alert(message);
        }
      } finally {
        if (!cancelled) {
          setChatLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [ensureDocumentChat, loadMessages, selectedClassId, selectedDocumentId]);

  async function handleCreateClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = newClassName.trim();
    if (!name) {
      return;
    }

    const { error } = await supabase.from("classes").insert({
      name,
      user_id: userId,
    });

    if (error) {
      alert(error.message);
      return;
    }

    setNewClassName("");
    await refreshNavigationData();
  }

  async function handleRenameClass(classId: string, name: string) {
    const trimmedName = name.trim();
    if (!trimmedName) {
      return false;
    }

    const { error } = await supabase.from("classes").update({ name: trimmedName }).eq("id", classId);

    if (error) {
      alert(error.message);
      return false;
    }

    await refreshNavigationData();
    return true;
  }

  async function handleDeleteClass(classId: string) {
    const { error } = await supabase.from("classes").delete().eq("id", classId);

    if (error) {
      alert(error.message);
      return false;
    }

    await refreshNavigationData();
    return true;
  }

  async function handleRenameDocument(documentId: string, title: string) {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      return false;
    }

    const { error } = await supabase.from("documents").update({ title: trimmedTitle }).eq("id", documentId);

    if (error) {
      alert(error.message);
      return false;
    }

    await refreshNavigationData();
    return true;
  }

  async function handleUploadDocument(classId: string, file: File) {
    if (!classId) {
      alert("Create or select a class before uploading.");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("class_id", classId);
    formData.append("title", file.name.replace(/\.pdf$/i, ""));

    setUploading(true);

    try {
      const response = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });

      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "Upload failed");
      }

      await refreshNavigationData();
      if (payload.document?.id) {
        setUploadModeClassId(null);
        setSelectedClassId(classId);
        setSelectedDocumentId(payload.document.id);
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function sendChatMessage(
    rawText: string,
    contextAttachments: PendingAttachment[],
    mode: "ask" | "explain",
  ) {
    if (!activeChatId) {
      alert("Select a document before sending a message.");
      return;
    }

    const userText = rawText.trim();
    if (!userText && mode === "ask") {
      return;
    }

    const outgoingAttachments = contextAttachments.map((attachment) => ({
      document_id: attachment.document_id,
      quote_text: attachment.quote_text,
      page_number: attachment.page_number ?? null,
      anchors_json: attachment.anchors_json ?? null,
    }));

    const optimisticUserMessage: UiMessage = {
      id: `local-user-${Date.now()}`,
      role: "user",
      content: userText,
      created_at: new Date().toISOString(),
      contextAttachments,
    };

    const assistantMessageId = `local-assistant-${Date.now()}`;
    const optimisticAssistantMessage: UiMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      created_at: new Date().toISOString(),
      contextAttachments: [],
    };

    setMessages((previous) => [...previous, optimisticUserMessage, optimisticAssistantMessage]);
    setStreaming(true);
    setPendingAttachments([]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: activeChatId,
          user_text: userText,
          context_attachments: outgoingAttachments,
          mode,
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error ?? "Failed to stream chat response");
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("No response stream available");
      }

      const decoder = new TextDecoder();
      let assistantText = "";

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        assistantText += decoder.decode(value, { stream: true });

        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantMessageId
              ? {
                  ...message,
                  content: assistantText,
                }
              : message,
          ),
        );
      }

      const syncedMessages = await loadMessages(activeChatId);
      setMessages(syncedMessages);
    } catch (error) {
      const fallbackMessage = error instanceof Error ? error.message : "Unexpected error";

      setMessages((previous) =>
        previous.map((message) =>
          message.id === assistantMessageId
            ? {
                ...message,
                content: `Error: ${fallbackMessage}`,
              }
            : message,
        ),
      );
    } finally {
      setStreaming(false);
    }
  }

  const handleAttachFromSelection = (attachment: ContextAttachmentInput) => {
    setPendingAttachments((previous) => [...previous, toLocalAttachment(attachment)]);
  };

  const handleExplainFromSelection = (attachment: ContextAttachmentInput) => {
    void sendChatMessage(EXPLAIN_PROMPT, [toLocalAttachment(attachment)], "explain");
  };

  const handleRemovePendingAttachment = (localId: string) => {
    setPendingAttachments((previous) => previous.filter((attachment) => attachment.local_id !== localId));
  };

  const handleSendAsk = (value: string) => {
    void sendChatMessage(value, pendingAttachments, "ask");
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  };

  return (
    <main className="h-screen overflow-hidden bg-[#f4f0e8] text-stone-900">
      <div
        className="grid h-full grid-rows-[260px_minmax(0,1fr)_minmax(320px,48vh)] lg:grid-rows-1 lg:[grid-template-columns:var(--left-nav-width)_minmax(0,1fr)_var(--chat-panel-width)]"
        style={
          {
            "--left-nav-width": sidebarCollapsed ? "56px" : "280px",
            "--chat-panel-width": `${chatPanelWidth}px`,
          } as React.CSSProperties
        }
      >
        <LeftNav
          classes={classes}
          documents={documents}
          userEmail={userEmail}
          navLoading={navLoading}
          newClassName={newClassName}
          onNewClassNameChange={setNewClassName}
          selectedClassId={selectedClassId}
          selectedDocumentId={selectedDocumentId}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed((previous) => !previous)}
          onCreateClass={handleCreateClass}
          onSelectClass={(classId) => {
            setUploadModeClassId(null);
            setSelectedClassId(classId);
          }}
          onSelectDocument={(classId, documentId) => {
            setUploadModeClassId(null);
            setSelectedClassId(classId);
            setSelectedDocumentId(documentId);
          }}
          onRenameClass={handleRenameClass}
          onDeleteClass={handleDeleteClass}
          onRenameDocument={handleRenameDocument}
          onOpenNewChat={(classId) => {
            setSelectedClassId(classId);
            setUploadModeClassId(classId);
            setSelectedDocumentId(null);
            const url = new URL(window.location.href);
            url.searchParams.set("classId", classId);
            url.searchParams.set("newChat", "1");
            url.searchParams.delete("documentId");
            router.push(`${url.pathname}?${url.searchParams.toString()}`);
          }}
          onSignOut={handleSignOut}
        />

        <section className="border-x border-stone-300/70 bg-[#f8f6f1]">
          <div className="h-full">
            <PdfPane
              key={selectedDocument?.id ?? "empty-doc"}
              document={selectedDocument}
              activeClassId={selectedClassId}
              uploading={uploading}
              onUploadDocument={handleUploadDocument}
              onAsk={handleAttachFromSelection}
              onExplain={handleExplainFromSelection}
            />
          </div>
        </section>

        <ChatSidebar
          messages={messages}
          pendingAttachments={pendingAttachments}
          loading={chatLoading}
          streaming={streaming}
          onRemoveAttachment={handleRemovePendingAttachment}
          onSend={handleSendAsk}
          width={chatPanelWidth}
          onResize={setChatPanelWidth}
        />
      </div>
    </main>
  );
}

type LeftNavProps = {
  classes: ClassRecord[];
  documents: DocumentRecord[];
  userEmail: string | null;
  navLoading: boolean;
  newClassName: string;
  selectedClassId: string | null;
  selectedDocumentId: string | null;
  collapsed: boolean;
  onNewClassNameChange: (value: string) => void;
  onToggleCollapsed: () => void;
  onCreateClass: (event: React.FormEvent<HTMLFormElement>) => void;
  onSelectClass: (classId: string) => void;
  onSelectDocument: (classId: string, documentId: string) => void;
  onRenameClass: (classId: string, name: string) => Promise<boolean>;
  onDeleteClass: (classId: string) => Promise<boolean>;
  onRenameDocument: (documentId: string, title: string) => Promise<boolean>;
  onOpenNewChat: (classId: string) => void;
  onSignOut: () => void;
};

function LeftNav({
  classes,
  documents,
  userEmail,
  navLoading,
  newClassName,
  selectedClassId,
  selectedDocumentId,
  collapsed,
  onNewClassNameChange,
  onToggleCollapsed,
  onCreateClass,
  onSelectClass,
  onSelectDocument,
  onRenameClass,
  onDeleteClass,
  onRenameDocument,
  onOpenNewChat,
  onSignOut,
}: LeftNavProps) {
  const [openClassMenuId, setOpenClassMenuId] = useState<string | null>(null);
  const [classMenuPosition, setClassMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [editedClassName, setEditedClassName] = useState("");
  const [classRenameBusy, setClassRenameBusy] = useState(false);
  const [classDeleteBusyId, setClassDeleteBusyId] = useState<string | null>(null);
  const [editingDocumentId, setEditingDocumentId] = useState<string | null>(null);
  const [editedDocumentTitle, setEditedDocumentTitle] = useState("");
  const [documentRenameBusy, setDocumentRenameBusy] = useState(false);

  const documentsByClass = useMemo(() => {
    return documents.reduce<Record<string, DocumentRecord[]>>((accumulator, documentItem) => {
      if (!accumulator[documentItem.class_id]) {
        accumulator[documentItem.class_id] = [];
      }
      accumulator[documentItem.class_id].push(documentItem);
      return accumulator;
    }, {});
  }, [documents]);

  const handleClassRenameStart = (classItem: ClassRecord) => {
    setEditingClassId(classItem.id);
    setEditedClassName(classItem.name);
    setOpenClassMenuId(null);
    setClassMenuPosition(null);
  };

  const handleClassRenameCancel = () => {
    if (classRenameBusy) {
      return;
    }

    setEditingClassId(null);
    setEditedClassName("");
  };

  const handleClassRenameSave = async () => {
    if (!editingClassId) {
      return;
    }

    setClassRenameBusy(true);
    const success = await onRenameClass(editingClassId, editedClassName);
    setClassRenameBusy(false);

    if (success) {
      setEditingClassId(null);
      setEditedClassName("");
    }
  };

  const handleClassDelete = async (classId: string) => {
    setClassDeleteBusyId(classId);
    setOpenClassMenuId(null);
    setClassMenuPosition(null);
    const success = await onDeleteClass(classId);
    setClassDeleteBusyId(null);

    if (success) {
      if (editingClassId === classId) {
        setEditingClassId(null);
        setEditedClassName("");
      }
    }
  };

  const handleDocumentRenameStart = (documentItem: DocumentRecord) => {
    setEditingDocumentId(documentItem.id);
    setEditedDocumentTitle(documentItem.title);
  };

  const handleDocumentRenameCancel = () => {
    if (documentRenameBusy) {
      return;
    }

    setEditingDocumentId(null);
    setEditedDocumentTitle("");
  };

  const handleDocumentRenameSave = async () => {
    if (!editingDocumentId) {
      return;
    }

    setDocumentRenameBusy(true);
    const success = await onRenameDocument(editingDocumentId, editedDocumentTitle);
    setDocumentRenameBusy(false);

    if (success) {
      setEditingDocumentId(null);
      setEditedDocumentTitle("");
    }
  };

  const handleToggleSidebar = () => {
    setOpenClassMenuId(null);
    setClassMenuPosition(null);
    onToggleCollapsed();
  };

  useEffect(() => {
    if (!openClassMenuId) {
      return;
    }

    const closeMenu = () => {
      setOpenClassMenuId(null);
      setClassMenuPosition(null);
    };

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      if (target.closest("[data-class-menu]") || target.closest("[data-class-menu-trigger]")) {
        return;
      }

      closeMenu();
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };

    window.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleEscape);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);

    return () => {
      window.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleEscape);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("resize", closeMenu);
    };
  }, [openClassMenuId]);

  return (
    <>
      <aside className={clsx("flex h-full flex-col border-r border-stone-300/70 bg-[#efe8dd]", collapsed ? "p-2" : "p-4")}>
        <button
          type="button"
          onClick={handleToggleSidebar}
          className="flex h-10 w-10 items-center justify-center self-start rounded-lg border border-stone-300 bg-white text-stone-700 hover:border-stone-400"
          title={collapsed ? "Open sidebar" : "Close sidebar"}
        >
          {collapsed ? ">" : "<"}
        </button>
      {!collapsed && (
        <>
          <h1 className="mt-2 font-[var(--font-reading)] text-2xl font-semibold tracking-tight text-stone-900">CloseReader</h1>

          <form onSubmit={onCreateClass} className="mt-5 flex gap-2">
            <input
              type="text"
              value={newClassName}
              onChange={(event) => onNewClassNameChange(event.target.value)}
              placeholder="New class name"
              className="h-10 flex-1 rounded-lg border border-stone-300 bg-white px-3 text-sm outline-none ring-offset-1 focus:ring-2 focus:ring-amber-500"
            />
            <button
              type="submit"
              className="h-10 rounded-lg bg-stone-900 px-3 text-xs font-semibold tracking-wide text-white uppercase hover:bg-stone-800"
            >
              Add
            </button>
          </form>

          <section className="mt-6 min-h-0 flex-1">
            <h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-stone-500 uppercase">Classes</h2>

            {navLoading ? (
              <p className="text-sm text-stone-500">Loading...</p>
            ) : classes.length === 0 ? (
              <p className="text-sm text-stone-500">Create your first class to begin.</p>
            ) : (
              <ul className="max-h-full space-y-2 overflow-y-auto pr-1">
                {classes.map((classItem) => {
                  const isSelected = classItem.id === selectedClassId;
                  const isEditingClass = editingClassId === classItem.id;
                  const classDocuments = documentsByClass[classItem.id] ?? [];

                  return (
                    <li key={classItem.id} className="group">
                      <div
                        className={clsx(
                          "flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors",
                          isSelected ? "bg-white/70" : "hover:bg-white/50",
                        )}
                      >
                        {isEditingClass ? (
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              void handleClassRenameSave();
                            }}
                            className="flex min-w-0 flex-1 items-center gap-1"
                          >
                            <input
                              autoFocus
                              value={editedClassName}
                              onChange={(event) => setEditedClassName(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  handleClassRenameCancel();
                                }
                              }}
                              className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-sm outline-none ring-offset-1 focus:ring-2 focus:ring-amber-500"
                            />
                            <button
                              type="submit"
                              disabled={classRenameBusy || !editedClassName.trim()}
                              className="rounded px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-200/70 disabled:opacity-60"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={handleClassRenameCancel}
                              disabled={classRenameBusy}
                              className="rounded px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-200/70 disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onSelectClass(classItem.id)}
                              className="flex min-w-0 flex-1 items-center text-left"
                            >
                              <span className="truncate text-base font-medium">{classItem.name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenNewChat(classItem.id)}
                              className="rounded-md px-2 py-1 text-sm font-semibold text-stone-600 opacity-0 transition hover:bg-stone-200/70 hover:text-stone-900 group-hover:opacity-100"
                              title="Open new chat"
                            >
                              <svg
                                aria-hidden
                                viewBox="0 0 24 24"
                                fill="none"
                                className="h-4 w-4"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z" />
                                <path d="M14 2v7h7" />
                                <path d="M9 15.5l5.5-5.5 2 2-5.5 5.5L8.5 18z" />
                                <path d="M13.5 9.5l2 2" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                setOpenClassMenuId((previous) => {
                                  if (previous === classItem.id) {
                                    setClassMenuPosition(null);
                                    return null;
                                  }

                                  const menuWidth = 160;
                                  const menuHeight = 104;
                                  const viewportPadding = 12;
                                  const rect = event.currentTarget.getBoundingClientRect();

                                  const left = Math.min(
                                    window.innerWidth - viewportPadding - menuWidth,
                                    Math.max(viewportPadding, rect.right - menuWidth),
                                  );

                                  const preferredTop = rect.bottom + 6;
                                  const top =
                                    preferredTop + menuHeight > window.innerHeight - viewportPadding
                                      ? Math.max(viewportPadding, rect.top - menuHeight - 6)
                                      : preferredTop;

                                  setClassMenuPosition({ top, left });
                                  return classItem.id;
                                });
                              }}
                              data-class-menu-trigger
                              className="rounded-md px-2 py-1 text-sm text-stone-600 opacity-0 transition hover:bg-stone-200/70 hover:text-stone-900 group-hover:opacity-100"
                              title="Class options"
                            >
                              ...
                            </button>
                          </>
                        )}
                      </div>

                      {isSelected && (
                        <div className="mt-1 pl-4">
                          {classDocuments.length === 0 ? (
                            <p className="py-1 text-xs text-stone-500">No documents yet. Use the add-document icon to start one.</p>
                          ) : (
                            <ul className="space-y-1">
                              {classDocuments.map((document) => {
                                const isDocumentSelected =
                                  document.id === selectedDocumentId && document.class_id === selectedClassId;
                                const isEditingDocument = editingDocumentId === document.id;

                                return (
                                  <li key={document.id} className="group/document relative">
                                    {isEditingDocument ? (
                                      <form
                                        onSubmit={(event) => {
                                          event.preventDefault();
                                          void handleDocumentRenameSave();
                                        }}
                                        className="flex items-center gap-1 rounded-lg bg-white/90 px-2 py-1.5"
                                      >
                                        <input
                                          autoFocus
                                          value={editedDocumentTitle}
                                          onChange={(event) => setEditedDocumentTitle(event.target.value)}
                                          onKeyDown={(event) => {
                                            if (event.key === "Escape") {
                                              event.preventDefault();
                                              handleDocumentRenameCancel();
                                            }
                                          }}
                                          className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-sm outline-none ring-offset-1 focus:ring-2 focus:ring-amber-500"
                                        />
                                        <button
                                          type="submit"
                                          disabled={documentRenameBusy || !editedDocumentTitle.trim()}
                                          className="rounded px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-200/70 disabled:opacity-60"
                                        >
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          onClick={handleDocumentRenameCancel}
                                          disabled={documentRenameBusy}
                                          className="rounded px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-200/70 disabled:opacity-60"
                                        >
                                          Cancel
                                        </button>
                                      </form>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => onSelectDocument(classItem.id, document.id)}
                                          className={clsx(
                                            "w-full rounded-lg px-3 py-2 pr-16 text-left text-base",
                                            isDocumentSelected
                                              ? "bg-white/80 text-stone-900"
                                              : "text-stone-700 hover:bg-white/60",
                                          )}
                                        >
                                          <span className="block truncate">{document.title}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            handleDocumentRenameStart(document);
                                          }}
                                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-[11px] font-semibold text-stone-600 opacity-0 transition hover:bg-stone-200/70 hover:text-stone-900 group-hover/document:opacity-100"
                                        >
                                          Rename
                                        </button>
                                      </>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div className="mt-4 border-t border-stone-300/70 pt-3">
            <p className="truncate text-xs text-stone-500">{userEmail ?? "Signed in"}</p>
            <button
              type="button"
              onClick={onSignOut}
              className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:border-stone-400"
            >
              Sign Out
            </button>
          </div>
        </>
      )}
      </aside>
      {openClassMenuId &&
        classMenuPosition &&
        createPortal(
          <div
            data-class-menu
            className="fixed z-[100] w-40 rounded-xl border border-stone-300 bg-white p-1 shadow-[0_12px_30px_-20px_rgba(0,0,0,0.55)]"
            style={{
              top: classMenuPosition.top,
              left: classMenuPosition.left,
            }}
          >
            <button
              type="button"
              onClick={() => {
                const classItem = classes.find((item) => item.id === openClassMenuId);
                if (classItem) {
                  handleClassRenameStart(classItem);
                }
              }}
              className="w-full rounded-md px-3 py-2 text-left text-sm text-stone-800 hover:bg-stone-100"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => {
                void handleClassDelete(openClassMenuId);
              }}
              disabled={classDeleteBusyId === openClassMenuId}
              className="mt-1 w-full rounded-md px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              Delete
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

type PdfPaneProps = {
  document: DocumentRecord | null;
  activeClassId: string | null;
  uploading: boolean;
  onUploadDocument: (classId: string, file: File) => Promise<void>;
  onAsk: (attachment: ContextAttachmentInput) => void;
  onExplain: (attachment: ContextAttachmentInput) => void;
};

function PdfPane({
  document,
  activeClassId,
  uploading,
  onUploadDocument,
  onAsk,
  onExplain,
}: PdfPaneProps) {
  const supabase = useMemo(() => createClient(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [selectionState, setSelectionState] = useState<SelectionState | null>(null);
  const [viewerWidth, setViewerWidth] = useState(760);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!document) {
      return;
    }

    let cancelled = false;

    const run = async () => {
      setLoadingPdf(true);

      const { data, error } = await supabase
        .storage
        .from(pdfBucket)
        .createSignedUrl(document.storage_path, 60 * 30);

      if (cancelled) {
        return;
      }

      if (error || !data) {
        alert(error?.message ?? "Unable to load PDF URL");
        setPdfUrl(null);
        setLoadingPdf(false);
        return;
      }

      setPdfUrl(data.signedUrl);
      setLoadingPdf(false);
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [document, supabase]);

  useEffect(() => {
    const closePopover = () => setSelectionState(null);

    window.addEventListener("scroll", closePopover, { passive: true });
    window.addEventListener("resize", closePopover);

    return () => {
      window.removeEventListener("scroll", closePopover);
      window.removeEventListener("resize", closePopover);
    };
  }, []);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      setViewerWidth(entry.contentRect.width);
    });

    observer.observe(containerRef.current);

    return () => observer.disconnect();
  }, []);

  const handleMouseUp = () => {
    if (!document || !containerRef.current) {
      return;
    }

    const selection = window.getSelection();

    if (!selection || selection.isCollapsed || !selection.anchorNode) {
      setSelectionState(null);
      return;
    }

    if (!containerRef.current.contains(selection.anchorNode)) {
      setSelectionState(null);
      return;
    }

    const quoteText = selection.toString().replace(/\s+/g, " ").trim();

    if (!quoteText) {
      setSelectionState(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();

    if (rect.width === 0 && rect.height === 0) {
      setSelectionState(null);
      return;
    }

    const pageNumber = inferPageNumber(range.commonAncestorContainer);

    setSelectionState({
      quote_text: quoteText,
      page_number: pageNumber,
      x: rect.left + rect.width / 2,
      y: rect.top - 12,
    });
  };

  const resolveSelectionToAttachment = () => {
    if (!selectionState || !document) {
      return null;
    }

    return {
      document_id: document.id,
      quote_text: selectionState.quote_text,
      page_number: selectionState.page_number,
      anchors_json: null,
    } as ContextAttachmentInput;
  };

  const handlePopoverAsk = () => {
    const attachment = resolveSelectionToAttachment();
    if (!attachment) {
      return;
    }

    onAsk(attachment);
    window.getSelection()?.removeAllRanges();
    setSelectionState(null);
  };

  const handlePopoverExplain = () => {
    const attachment = resolveSelectionToAttachment();
    if (!attachment) {
      return;
    }

    onExplain(attachment);
    window.getSelection()?.removeAllRanges();
    setSelectionState(null);
  };

  if (!document) {
    return (
      <div className="flex h-full items-center justify-center border border-dashed border-stone-300 bg-[#fdfcf8] text-center">
        {activeClassId ? (
          <div className="w-full max-w-xl px-8">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file && activeClassId) {
                  void onUploadDocument(activeClassId, file);
                }
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex h-56 w-full items-center justify-center rounded-2xl border-2 border-dashed border-stone-400 bg-white text-lg font-semibold text-stone-700 transition hover:border-stone-700 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? "Uploading PDF..." : "Upload PDF to Start This Chat"}
            </button>
          </div>
        ) : (
          <div>
            <p className="font-[var(--font-reading)] text-2xl font-medium text-stone-700">No Class Selected</p>
            <p className="mt-2 text-sm text-stone-500">Select a class from the left sidebar.</p>
          </div>
        )}
      </div>
    );
  }

  const pageWidth = Math.max(280, viewerWidth - 24);

  return (
    <div className="relative flex h-full flex-col bg-[#f8f6f1]">
      <header className="flex items-center justify-end gap-2 border-b border-stone-300 px-3 py-2">
        <button
          type="button"
          onClick={() => setZoom((previous) => Math.max(0.6, Number.parseFloat((previous - 0.1).toFixed(2))))}
          className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm font-semibold text-stone-800 hover:border-stone-400 disabled:opacity-60"
          disabled={zoom <= 0.6}
        >
          -
        </button>
        <span className="min-w-12 text-center text-xs font-semibold text-stone-600">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          onClick={() => setZoom((previous) => Math.min(2.5, Number.parseFloat((previous + 0.1).toFixed(2))))}
          className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm font-semibold text-stone-800 hover:border-stone-400 disabled:opacity-60"
          disabled={zoom >= 2.5}
        >
          +
        </button>
      </header>

      <div
        ref={containerRef}
        onMouseUp={handleMouseUp}
        className="min-h-0 flex-1 overflow-auto bg-[#fbfaf7] p-3"
      >
        {loadingPdf && <p className="text-sm text-stone-500">Loading PDF...</p>}
        {!loadingPdf && pdfUrl && (
          <PdfDocument
            file={pdfUrl}
            loading={<p className="text-sm text-stone-500">Rendering PDF...</p>}
            onLoadSuccess={({ numPages }) => setPageCount(numPages)}
            onLoadError={(error) => {
              alert(error.message);
            }}
          >
            <div className="space-y-4">
              {Array.from({ length: pageCount }, (_, index) => (
                <div key={index} className="flex justify-center">
                  <Page
                    pageNumber={index + 1}
                    width={pageWidth}
                    scale={zoom}
                    renderAnnotationLayer
                    renderTextLayer
                    className="shadow-[0_12px_38px_-20px_rgba(35,30,21,0.45)]"
                  />
                </div>
              ))}
            </div>
          </PdfDocument>
        )}
      </div>

      {selectionState && (
        <SelectionPopover
          x={selectionState.x}
          y={selectionState.y}
          onAsk={handlePopoverAsk}
          onExplain={handlePopoverExplain}
        />
      )}
    </div>
  );
}

type SelectionPopoverProps = {
  x: number;
  y: number;
  onAsk: () => void;
  onExplain: () => void;
};

function SelectionPopover({ x, y, onAsk, onExplain }: SelectionPopoverProps) {
  return (
    <div
      className="fixed z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-stone-300 bg-white px-2 py-2 shadow-[0_20px_45px_-30px_rgba(36,24,13,0.75)]"
      style={{ left: x, top: y }}
    >
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onExplain}
        className="rounded-md bg-stone-900 px-3 py-1.5 text-xs font-semibold tracking-wide text-white uppercase"
      >
        Explain
      </button>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onAsk}
        className="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-semibold tracking-wide text-stone-800 uppercase"
      >
        Ask
      </button>
    </div>
  );
}

type ChatSidebarProps = {
  messages: UiMessage[];
  pendingAttachments: PendingAttachment[];
  loading: boolean;
  streaming: boolean;
  width: number;
  onRemoveAttachment: (localId: string) => void;
  onSend: (message: string) => void;
  onResize: (nextWidth: number) => void;
};

function ChatSidebar({
  messages,
  pendingAttachments,
  loading,
  streaming,
  width,
  onRemoveAttachment,
  onSend,
  onResize,
}: ChatSidebarProps) {
  const [draft, setDraft] = useState("");
  const [expandedAttachments, setExpandedAttachments] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const resizeStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (!resizeStateRef.current) {
        return;
      }

      const delta = event.clientX - resizeStateRef.current.startX;
      const maxWidth = Math.max(360, window.innerWidth - 340);
      const nextWidth = Math.min(maxWidth, Math.max(320, resizeStateRef.current.startWidth - delta));
      onResize(nextWidth);
    };

    const handleMouseUp = () => {
      if (!resizeStateRef.current) {
        return;
      }

      resizeStateRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [onResize]);

  const toggleAttachmentExpand = (id: string) => {
    setExpandedAttachments((previous) => ({
      ...previous,
      [id]: !previous[id],
    }));
  };

  const handleSend = () => {
    if (streaming || (!draft.trim() && pendingAttachments.length === 0)) {
      return;
    }

    onSend(draft);
    setDraft("");
    setExpandedAttachments({});
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();
    handleSend();
  };

  return (
    <aside className="relative flex h-full flex-col bg-[#f7f5f0]">
      <button
        type="button"
        aria-label="Resize chat panel"
        onMouseDown={(event) => {
          resizeStateRef.current = {
            startX: event.clientX,
            startWidth: width,
          };
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }}
        className="group absolute bottom-0 left-0 top-0 hidden w-3 -translate-x-1/2 cursor-col-resize lg:block"
      >
        <span className="mx-auto block h-full w-px bg-stone-300 transition-colors group-hover:bg-amber-700" />
      </button>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <p className="text-sm text-stone-500">Loading conversation...</p>
        ) : messages.length === 0 ? (
          <p className="rounded-lg border border-dashed border-stone-300 bg-white/60 p-3 text-sm text-stone-500">
            No messages yet. Highlight text in the PDF and click Ask or Explain.
          </p>
        ) : (
          <ul className="space-y-3">
            {messages.map((message) => {
              const isUser = message.role === "user";

              return (
                <li key={message.id} className={clsx("flex", isUser ? "justify-end" : "justify-start")}>
                  <div
                    className={clsx(
                      "max-w-[85%] rounded-2xl px-3 py-2",
                      isUser ? "bg-stone-900 text-stone-50" : "bg-white text-stone-900",
                    )}
                  >
                    {message.contextAttachments.length > 0 && (
                      <div
                        className={clsx(
                          "mb-2 rounded-lg border px-2 py-2 text-xs",
                          isUser ? "border-stone-500/50 bg-stone-800" : "border-stone-200 bg-stone-50",
                        )}
                      >
                        <p className="mb-1 font-semibold">Attached context</p>
                        {message.contextAttachments.map((attachment) => {
                          const expanded = expandedAttachments[attachment.local_id] ?? false;

                          return (
                            <article key={attachment.local_id} className="mb-2 last:mb-0">
                              <button
                                type="button"
                                onClick={() => toggleAttachmentExpand(attachment.local_id)}
                                className="text-left underline-offset-2 hover:underline"
                              >
                                {attachment.page_number ? `Page ${attachment.page_number}` : "No page"}
                              </button>
                              <p className={clsx("mt-1", !expanded && "line-clamp-2")}>
                                {attachment.quote_text}
                              </p>
                            </article>
                          );
                        })}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-stone-300/70 p-4">
        {pendingAttachments.length > 0 && (
          <div className="mb-3 space-y-2">
            <p className="text-xs font-semibold tracking-[0.1em] text-stone-600 uppercase">Attached context</p>
            {pendingAttachments.map((attachment) => {
              const expanded = expandedAttachments[attachment.local_id] ?? false;

              return (
                <article key={attachment.local_id} className="rounded-md border border-amber-700/25 bg-white px-2 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleAttachmentExpand(attachment.local_id)}
                      className="font-semibold text-amber-900 underline-offset-2 hover:underline"
                    >
                      {attachment.page_number ? `Page ${attachment.page_number}` : "Attached quote"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(attachment.local_id)}
                      className="rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase"
                    >
                      X
                    </button>
                  </div>
                  <p className={clsx("mt-1 text-stone-700", !expanded && "line-clamp-2")}>
                    {attachment.quote_text}
                  </p>
                </article>
              );
            })}
          </div>
        )}

        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder="Ask about the selected passage..."
          rows={4}
          className="w-full resize-none rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none ring-offset-1 focus:ring-2 focus:ring-amber-500"
        />

        {streaming && <p className="mt-2 text-xs text-stone-500">Streaming response...</p>}
      </div>
    </aside>
  );
}
