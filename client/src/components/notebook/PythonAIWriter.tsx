import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Brain, Copy, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { apiUrl } from "@/lib/apiBase";
import type { Cell, CellType, Notebook } from "@/types";

type WriterMode = "notebook" | "new_cell" | "edit_cell" | "explain" | "fix";
type ProposalCell = { type: CellType; content: string };

interface Proposal {
  response_id: string;
  mode: WriterMode;
  summary: string;
  notebook_title?: string;
  target_cell_id?: string;
  cells: ProposalCell[];
  explanation?: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notebook: Notebook;
  activeCell: string | null;
  addCell: (type?: CellType, afterId?: string | null, position?: number) => string;
  updateCellContent: (id: string, content: string) => void;
}

const MODE_LABELS: Array<{ id: WriterMode; label: string }> = [
  { id: "notebook", label: "Notebook" },
  { id: "new_cell", label: "New cell" },
  { id: "edit_cell", label: "Rewrite" },
  { id: "explain", label: "Explain" },
  { id: "fix", label: "Fix error" },
];

function outputText(cell?: Cell): string {
  if (!cell) return "";
  return cell.outputs
    .flatMap((output) => [
      ...(output.traceback ?? []),
      ...(output.text ?? []),
      output.error ?? "",
      typeof output.data?.["text/plain"] === "string"
        ? output.data["text/plain"]
        : Array.isArray(output.data?.["text/plain"])
          ? output.data["text/plain"].join("")
          : "",
    ])
    .filter(Boolean)
    .join("\n")
    .slice(0, 8_000);
}

export function PythonAIWriter({
  open,
  onOpenChange,
  notebook,
  activeCell,
  addCell,
  updateCellContent,
}: Props) {
  const [, setLocation] = useLocation();
  const [mode, setMode] = useState<WriterMode>("new_cell");
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const active = useMemo(
    () => notebook.cells.find((cell) => cell.id === activeCell),
    [activeCell, notebook.cells],
  );



  useEffect(() => {
    setProposal(null);
    setError("");
  }, [mode]);

  const needsActiveCode = mode === "edit_cell" || mode === "explain" || mode === "fix";
  const canGenerate =
    !loading &&
    (!needsActiveCode || active?.type === "code") &&
    (instruction.trim().length > 0 || mode === "edit_cell" || mode === "explain" || mode === "fix");

  const generate = async () => {
    if (!canGenerate) return;
    setLoading(true);
    setError("");
    try {

      const response = await fetch(apiUrl("/python/writer"), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mode,
          instruction,
          notebook_title: notebook.title,
          context_cells: notebook.cells.map((cell) => ({
            type: cell.type,
            content: cell.content,
          })),
          active_cell_id: active?.id,
          active_code: active?.type === "code" ? active.content : "",
          error_output: mode === "fix" ? outputText(active) : "",
          previous_response_id: proposal?.response_id,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.error || data.detail || "AI Writer request failed");
      }
      setProposal(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "AI Writer request failed");
    } finally {
      setLoading(false);
    }
  };

  const applyProposal = async () => {
    if (!proposal) return;
    setApplying(true);
    setError("");
    try {
      if (proposal.mode === "notebook") {

        const response = await fetch("/api/notebooks", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: proposal.notebook_title || "AI Generated Python Notebook",
            cells: proposal.cells,
          }),
        });
        const created = await response.json();
        if (!response.ok || !created?.id) throw new Error(created?.error || "Could not create notebook");
        onOpenChange(false);
        setLocation(`/code/notebook/${created.id}`);
        return;
      }

      if (proposal.mode === "edit_cell" || proposal.mode === "fix") {
        if (!activeCell || !proposal.cells[0]) throw new Error("Select a code cell first");
        updateCellContent(activeCell, proposal.cells[0].content);
      } else if (proposal.mode === "new_cell") {
        let afterId = activeCell;
        for (const cell of proposal.cells) {
          const id = addCell(cell.type, afterId);
          updateCellContent(id, cell.content);
          afterId = id;
        }
      }
      setProposal(null);
      onOpenChange(false);
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not apply proposal");
    } finally {
      setApplying(false);
    }
  };

  const copyProposal = async () => {
    if (!proposal) return;
    const text =
      proposal.explanation ||
      proposal.cells.map((cell) => cell.content).join("\n\n");
    await navigator.clipboard.writeText(text);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-xl">
        <div className="border-b bg-gradient-to-r from-indigo-950 to-slate-950 px-5 py-4 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-cyan-300" />
              <div>
                <h2 className="font-semibold">Python AI Writer</h2>
                <p className="text-xs text-slate-300">
                  Uses your OpenAI API key
                </p>
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={() => onOpenChange(false)} className="text-white">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="space-y-5 p-5">
          <div className="flex flex-wrap gap-2">
            {MODE_LABELS.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={mode === item.id ? "default" : "outline"}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>

          {needsActiveCode && active?.type !== "code" && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Select a Python code cell to use this mode.
            </div>
          )}

          <div>
            <label className="mb-2 block text-sm font-medium">
              {mode === "explain"
                ? "What should the explanation focus on? (optional)"
                : mode === "fix"
                  ? "Additional guidance (optional)"
                  : "Describe what you want"}
            </label>
            <Textarea
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder={
                mode === "notebook"
                  ? "Create a beginner notebook teaching pandas data cleaning with examples."
                  : mode === "new_cell"
                    ? "Add a matplotlib visualization for the dataframe above."
                    : mode === "edit_cell"
                      ? "Make this code clearer and add concise comments."
                      : mode === "fix"
                        ? "Fix the error while preserving the current approach."
                        : "Explain this code step by step for a beginner."
              }
              className="min-h-28"
            />
          </div>

          <Button onClick={generate} disabled={!canGenerate} className="w-full">
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
            {proposal ? "Regenerate proposal" : "Generate proposal"}
          </Button>

          {error && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              {error}

            </div>
          )}

          {proposal && (
            <div className="space-y-3 rounded-xl border bg-slate-50 p-4 dark:bg-slate-900">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Preview</p>
                <p className="mt-1 text-sm">{proposal.summary}</p>
                {proposal.notebook_title && (
                  <p className="mt-1 text-sm font-medium">{proposal.notebook_title}</p>
                )}
              </div>

              {proposal.explanation && (
                <div className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm dark:bg-neutral-950">
                  {proposal.explanation}
                </div>
              )}

              {proposal.cells.map((cell, index) => (
                <div key={`${cell.type}-${index}`} className="overflow-hidden rounded-lg border bg-white dark:bg-neutral-950">
                  <div className="border-b px-3 py-1 text-xs font-medium uppercase text-slate-500">
                    {cell.type} cell
                  </div>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap p-3 text-xs">
                    {cell.content}
                  </pre>
                </div>
              ))}

              <div className="flex flex-wrap gap-2">
                {proposal.mode !== "explain" && (
                  <Button onClick={applyProposal} disabled={applying}>
                    {applying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {proposal.mode === "notebook"
                      ? "Create Notebook"
                      : proposal.mode === "new_cell"
                        ? "Insert Cell"
                        : "Replace Active Cell"}
                  </Button>
                )}
                <Button variant="outline" onClick={copyProposal}>
                  <Copy className="mr-2 h-4 w-4" /> Copy
                </Button>
                <Button variant="outline" onClick={generate} disabled={loading}>
                  <RefreshCw className="mr-2 h-4 w-4" /> Regenerate
                </Button>
                <Button variant="ghost" onClick={() => setProposal(null)}>
                  Discard
                </Button>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
