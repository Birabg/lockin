"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addBook, deleteBook } from "@/app/actions/study";
import { toast } from "@/components/toaster";
import { Icon } from "@/components/icon";
import { btnGhost, btnPrimary, inputCls } from "@/components/ui";
import { maskKey, saveAiKey, useAiKey } from "@/lib/study/ai-key";
import { uploadBlob } from "@/lib/upload";

const TYPES: Record<string, string> = { pdf: "application/pdf", epub: "application/epub+zip" };
const MAX_MB = 50;

/** Some systems hand over a book with no MIME type, so it's taken from the name when missing. */
function bookType(file: File) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return Object.values(TYPES).includes(file.type) ? file.type : (TYPES[ext] ?? null);
}

export function UploadBook({ disabled = false }: { disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [step, setStep] = useState<"upload" | "read" | null>(null);
  const [, start] = useTransition();

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const type = bookType(file);
    if (!type) return toast("Pick a PDF or EPUB file", "error");
    if (file.size > MAX_MB * 1024 * 1024) return toast(`That file is over ${MAX_MB} MB`, "error");
    start(async () => {
      try {
        setStep("upload");
        // storage names the file by its type, so a file without one gets it here
        const key = await uploadBlob("book", file.type === type ? file : new Blob([file], { type }));
        setStep("read");
        const result = await addBook(key, file.name);
        if ("error" in result) return toast(result.error, "error");
        router.push(`/dashboard/library/${result.id}`);
      } catch (err) {
        toast(err instanceof Error ? err.message : "Couldn’t add that book", "error");
      } finally {
        setStep(null);
      }
    });
  }

  return (
    <>
      <input ref={input} type="file" accept=".pdf,.epub,application/pdf,application/epub+zip" onChange={onFile} hidden />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled || step !== null}
        className={`${btnGhost} h-11`}
        aria-live="polite"
      >
        <Icon name="upload" size={18} />
        {step === "upload" ? "Uploading…" : step === "read" ? "Reading chapters…" : "Add a book"}
      </button>
    </>
  );
}

export function DeleteBook({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Remove “${title}” from your library? Its flashcards go with it.`)) return;
        start(async () => {
          await deleteBook(id);
          router.push("/dashboard/library");
        });
      }}
      className={`${btnGhost} h-10 text-sm`}
    >
      {pending ? "Removing…" : "Remove book"}
    </button>
  );
}

/** Where someone saves their own Anthropic key, and sees what's left of the free allowance. */
export function AiKeyPanel({ hosted, freeLeft, freeTotal }: { hosted: boolean; freeLeft: number; freeTotal: number }) {
  const saved = useAiKey();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    const key = draft.trim();
    if (!/^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(key)) return toast("That doesn’t look like an Anthropic API key", "error");
    saveAiKey(key);
    setDraft("");
    setEditing(false);
    toast("Key saved in this browser");
  }

  return (
    <div className="panel space-y-3 p-4 text-sm">
      <p>
        {saved ? (
          <>Flashcards use your own Anthropic key, so there’s no monthly limit.</>
        ) : hosted ? (
          <>
            <strong>
              {freeLeft} of {freeTotal}
            </strong>{" "}
            free chapters left this month. Add your own Anthropic key to make as many as you like.
          </>
        ) : (
          <>Add your own Anthropic key to make flashcards.</>
        )}
      </p>

      {saved && !editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full bg-inset px-3 py-1.5 font-mono text-[13px]">
            <Icon name="key" size={14} /> {maskKey(saved)}
          </span>
          <button type="button" onClick={() => setEditing(true)} className={`${btnGhost} h-9 px-4 text-[13px]`}>
            Change
          </button>
          <button type="button" onClick={() => saveAiKey(null)} className={`${btnGhost} h-9 px-4 text-[13px]`}>
            Remove
          </button>
        </div>
      ) : (
        <form onSubmit={onSave} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="sk-ant-…"
            aria-label="Anthropic API key"
            autoComplete="off"
            spellCheck={false}
            className={`${inputCls} sm:flex-1`}
          />
          <button type="submit" className={`${btnPrimary} h-12`}>
            Save key
          </button>
        </form>
      )}
      <p className="text-[12.5px] text-subtle">
        Your key stays in this browser. It’s sent along with each flashcard request and isn’t stored on Lockin’s servers. Get one from the
        Anthropic Console.
      </p>
    </div>
  );
}
