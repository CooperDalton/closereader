export type ClassRecord = {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
};

export type DocumentRecord = {
  id: string;
  class_id: string;
  user_id: string;
  title: string;
  storage_path: string;
  created_at: string;
};

export type ChatRecord = {
  id: string;
  class_id: string;
  document_id: string | null;
  user_id: string;
  created_at: string;
};

export type MessageContextRecord = {
  id: string;
  message_id: string;
  document_id: string;
  page_number: number | null;
  quote_text: string;
  anchors_json: Record<string, unknown> | null;
  created_at: string;
};

export type MessageRecord = {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  message_context?: MessageContextRecord[];
};

export type ContextAttachmentInput = {
  quote_text: string;
  page_number?: number | null;
  document_id: string;
  anchors_json?: Record<string, unknown> | null;
};

export type ChatMode = "ask" | "explain";
