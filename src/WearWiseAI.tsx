import { ChangeEvent, FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";

type PendingAction = {
  id: string;
  type: string;
  title: string;
  summary: string;
  details: Record<string, string>;
  expires_at: string;
  status: "pending" | "working" | "completed" | "cancelled" | "expired" | "failed";
};
type ChatImage = { name: string; data_url: string };
type Message = { id: string; role: "user" | "assistant"; content: string; images?: ChatImage[]; actions?: PendingAction[] };
const MAX_IMAGES_PER_CONVERSATION = 4;

const suggestions = [
  "Show me my delivery areas and fees",
  "Summarize affiliate clicks and commissions",
  "Which products are low in stock?",
  "Show my pending orders and design requests",
];
const welcome: Message = {
  id: "wearwise-ai-welcome",
  role: "assistant",
  content: "Hi, I'm WearWise AI. I can manage your products, orders, delivery settings, discounts, and affiliate marketing, and report on your sales and stock. I’ll show you a review card before applying changes.",
};

export default function WearWiseAI({ onActionCompleted }: { onActionCompleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [messages, setMessages] = useState<Message[]>([welcome]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedImages, setSelectedImages] = useState<ChatImage[]>([]);
  const [imageBusy, setImageBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || minimized) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    inputRef.current?.focus();
  }, [messages, open, minimized, busy]);

  async function sendMessage(event?: FormEvent<HTMLFormElement>, override?: string) {
    event?.preventDefault();
    const content = (override ?? input).trim();
    if ((!content && !selectedImages.length) || busy || imageBusy) return;
    const userMessage: Message = { id: crypto.randomUUID(), role: "user", content: content || "Please inspect these product photos and ask me for any missing listing details.", images: selectedImages };
    const next: Message[] = [...messages, userMessage].slice(-80);
    setMessages(next);
    setInput("");
    setSelectedImages([]);
    setError("");
    setBusy(true);
    const { data, error: invokeError } = await supabase.functions.invoke("wearwise-ai", {
      body: {
        mode: "chat",
        messages: next.filter((message) => message.id !== welcome.id).slice(-16).map(({ role, content: text, images }) => ({ role, content: text, images: images ?? [] })),
      },
    });
    if (invokeError || !data) {
      setError(invokeError ? await readFunctionError(invokeError, "WearWise AI could not reply. Try again.") : "WearWise AI could not reply. Try again.");
      setBusy(false);
      return;
    }
    if (data.error) {
      setError(String(data.error));
      setBusy(false);
      return;
    }
    const actionCards = (Array.isArray(data.actions) ? data.actions : []).map((action: Omit<PendingAction, "status">) => ({ ...action, status: "pending" as const }));
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant" as const, content: String(data.answer ?? "I'm ready to help."), actions: actionCards }].slice(-80));
    setBusy(false);
  }

  async function handleAction(action: PendingAction, mode: "confirm" | "cancel") {
    if (action.status !== "pending" || busy) return;
    updateAction(action.id, "working");
    setBusy(true);
    const { data, error: invokeError } = await supabase.functions.invoke("wearwise-ai", { body: { mode, action_id: action.id } });
    if (invokeError || !data) {
      updateAction(action.id, "failed");
      setError(invokeError ? await readFunctionError(invokeError, "The action could not be completed.") : "The action could not be completed.");
    } else {
      const status = data.status === "completed" ? "completed" : data.status === "cancelled" ? "cancelled" : data.status === "expired" ? "expired" : "failed";
      updateAction(action.id, status);
      const text = data.message ?? data.error ?? (mode === "cancel" ? "Cancelled. Nothing was changed." : "The action could not be completed.");
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant" as const, content: String(text) }].slice(-80));
      if (status === "completed") {
        onActionCompleted();
        window.dispatchEvent(new CustomEvent("wearwise-ai-action-completed", { detail: { type: action.type } }));
      }
    }
    setBusy(false);
  }

  function updateAction(id: string, status: PendingAction["status"]) {
    setMessages((current) => current.map((message) => ({ ...message, actions: message.actions?.map((action) => action.id === id ? { ...action, status } : action) })));
  }

  async function startNewConversation() {
    if (busy) return;
    const pending = messages.flatMap((message) => message.actions ?? []).filter((action) => action.status === "pending");
    if (pending.length) {
      setBusy(true);
      await Promise.all(pending.map((action) => supabase.functions.invoke("wearwise-ai", { body: { mode: "cancel", action_id: action.id } })));
      setBusy(false);
    }
    setMessages([welcome]);
    setInput("");
    setSelectedImages([]);
    setError("");
  }

  async function addImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    const alreadySent = messages.reduce((total, message) => total + (message.images?.length ?? 0), 0);
    const remaining = MAX_IMAGES_PER_CONVERSATION - alreadySent - selectedImages.length;
    if (files.length > remaining) {
      setError(`Attach up to ${MAX_IMAGES_PER_CONVERSATION} photos per conversation.`);
      return;
    }
    setImageBusy(true);
    setError("");
    try {
      const prepared: ChatImage[] = [];
      for (const file of files) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
          throw new Error("Choose JPEG, PNG, or WebP photos under 15 MB each.");
        }
        prepared.push(await compressProductPhoto(file));
      }
      setSelectedImages((current) => [...current, ...prepared]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare that photo.");
    } finally {
      setImageBusy(false);
    }
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(undefined);
    }
  }

  return <>
    <button className={`wwai-launcher${open ? " is-open" : ""}`} type="button" aria-label={open ? "Close WearWise AI" : "Open WearWise AI"} aria-expanded={open} onClick={() => { setOpen((value) => !value); setMinimized(false); }}>
      <SparkleIcon />
      <span>WearWise AI</span>
    </button>
    {open && <section className={`wwai-panel${minimized ? " is-minimized" : ""}${expanded ? " is-expanded" : ""}`} aria-label="WearWise AI assistant" aria-live="polite">
      <header className="wwai-header">
        <div className="wwai-brand-icon"><SparkleIcon /></div>
        <div className="wwai-brand-copy"><strong>WearWise AI</strong><span>Admin assistant</span></div>
        <button type="button" className="wwai-header-action" onClick={() => void startNewConversation()} title="Start a new conversation" aria-label="Start a new conversation">＋</button>
        <button type="button" className="wwai-header-action" onClick={() => setExpanded((value) => !value)} title={expanded ? "Return to normal size" : "Expand chat"} aria-label={expanded ? "Return to normal size" : "Expand chat"}>{expanded ? "↙" : "↗"}</button>
        <button type="button" className="wwai-header-action" onClick={() => setMinimized((value) => !value)} title={minimized ? "Restore chat" : "Minimise chat"} aria-label={minimized ? "Restore chat" : "Minimise chat"}>{minimized ? "□" : "−"}</button>
        <button type="button" className="wwai-header-action" onClick={() => setOpen(false)} title="Close chat" aria-label="Close chat">×</button>
      </header>
      {!minimized && <>
        <div className="wwai-messages" ref={scrollRef}>
          {messages.map((message) => <article className={`wwai-message ${message.role}`} key={message.id}>
            {message.role === "assistant" && <div className="wwai-avatar"><SparkleIcon /></div>}
            <div className="wwai-message-content">{message.images?.length ? <div className="wwai-message-images">{message.images.map((image, index) => <img key={`${image.name}-${index}`} src={image.data_url} alt={image.name} />)}</div> : null}<FormattedAssistantText text={message.content} />{message.actions?.map((action) => <ActionCard key={action.id} action={action} busy={busy} onConfirm={() => void handleAction(action, "confirm")} onCancel={() => void handleAction(action, "cancel")} />)}</div>
          </article>)}
          {busy && <div className="wwai-typing"><div className="wwai-avatar"><SparkleIcon /></div><span>Working on that</span><i/><i/><i/></div>}
          {error && <div className="wwai-error" role="alert">{error}</div>}
          {messages.length === 1 && <div className="wwai-suggestions"><span>Try asking</span>{suggestions.map((prompt) => <button type="button" key={prompt} disabled={busy} onClick={() => void sendMessage(undefined, prompt)}>{prompt}</button>)}</div>}
        </div>
        <form className="wwai-composer" onSubmit={(event) => void sendMessage(event)}>
          {selectedImages.length > 0 && <div className="wwai-image-attachments">{selectedImages.map((image, index) => <div className="wwai-image-attachment" key={`${image.name}-${index}`}><img src={image.data_url} alt={image.name} /><button type="button" aria-label={`Remove ${image.name}`} onClick={() => setSelectedImages((current) => current.filter((_, i) => i !== index))}>×</button></div>)}</div>}
          <input ref={imageInputRef} className="wwai-hidden-file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => void addImages(event)} />
          <button className="wwai-attach-button" type="button" title="Attach product photos" aria-label="Attach product photos" onClick={() => imageInputRef.current?.click()} disabled={busy || imageBusy || messages.reduce((total, message) => total + (message.images?.length ?? 0), 0) + selectedImages.length >= MAX_IMAGES_PER_CONVERSATION}>＋</button>
          <textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onInputKeyDown} placeholder="Ask about your store or add product photos…" rows={1} maxLength={2500} aria-label="Message WearWise AI" disabled={busy || imageBusy}/>
          <button type="submit" aria-label="Send message" disabled={busy || imageBusy || (!input.trim() && !selectedImages.length)}><SendIcon /></button>
          <small>WearWise AI can make changes after you confirm them.</small>
        </form>
      </>}
    </section>}
  </>;
}

async function compressProductPhoto(file: File): Promise<ChatImage> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / bitmap.width, 1280 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser couldn't prepare the photo.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let blob: Blob | null = null;
  for (const quality of [0.78, 0.66, 0.54]) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= 650 * 1024) break;
  }
  if (!blob || blob.size > 650 * 1024) throw new Error("That photo is still too large after compression. Try a smaller image.");
  const data_url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that photo."));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not prepare that photo."));
    reader.readAsDataURL(blob!);
  });
  return { name: file.name.slice(0, 120), data_url };
}

function FormattedAssistantText({ text }: { text: string }) {
  const normalized = text
    .replace(/\\([*_])/g, "$1")
    .replace(/\s+\*\s+(?=(?:\*\*|__))/g, "\n* ");
  const blocks: Array<{ type: "paragraph"; text: string } | { type: "list"; items: string[] }> = [];
  let paragraph: string[] = [];
  let items: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = () => {
    if (items.length) blocks.push({ type: "list", items });
    items = [];
  };

  for (const line of normalized.split(/\r?\n/)) {
    const bullet = line.match(/^\s*[*+-]\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      items.push(bullet[1]);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();

  return <div className="wwai-formatted-text">{blocks.map((block, blockIndex) => block.type === "list"
    ? <ul key={blockIndex}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{formatInline(item)}</li>)}</ul>
    : <p key={blockIndex}>{formatInline(block.text)}</p>)}</div>;
}

function formatInline(text: string) {
  return text.split(/(\*\*.+?\*\*|__.+?__)/g).map((part, index) => {
    if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"))) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

async function readFunctionError(error: unknown, fallback: string) {
  const issue = error as { context?: unknown; message?: unknown } | null;
  if (issue?.context instanceof Response) {
    const body = await issue.context.clone().json().catch(() => null);
    if (typeof body?.error === "string") return body.error;
    if (typeof body?.message === "string") return body.message;
  }
  return typeof issue?.message === "string" ? issue.message : fallback;
}

function ActionCard({ action, busy, onConfirm, onCancel }: { action: PendingAction; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const destructive = action.type.startsWith("delete_") || action.title.toLowerCase().startsWith("delete");
  const pending = action.status === "pending";
  return <section className={`wwai-action-card${destructive ? " is-danger" : ""}`} aria-label={`Proposed action: ${action.title}`}>
    <div className="wwai-action-eyebrow"><span>{destructive ? "DELETE ACTION" : "REVIEW REQUIRED"}</span><span>{pending ? `Expires ${new Date(action.expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : action.status}</span></div>
    <strong>{action.title}</strong>
    <p>{action.summary}</p>
    {Object.entries(action.details ?? {}).map(([key, value]) => <small key={key}><b>{key.replaceAll("_", " ")}:</b> {value}</small>)}
    {pending ? <div className="wwai-action-buttons"><button type="button" className={destructive ? "danger" : "confirm"} onClick={onConfirm} disabled={busy}>{busy ? "Working…" : destructive ? "Confirm delete" : "Confirm and apply"}</button><button type="button" className="cancel" onClick={onCancel} disabled={busy}>Cancel</button></div> : <span className={`wwai-action-status ${action.status}`}>{action.status === "completed" ? "Applied" : action.status === "cancelled" ? "Cancelled" : action.status}</span>}
  </section>;
}

function SparkleIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/></svg>;
}
function SendIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m21 3-7.4 18-3.4-7.2L3 10.4 21 3Z"/><path d="M10.2 13.8 15 9"/></svg>;
}
