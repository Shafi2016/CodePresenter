import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface Cell {
  id: string;
  type: "markdown" | "code";
  content: string;
  execution_count?: number | null;
  outputs?: any[];
}

interface Notebook {
  id: number;
  path: string;
  title: string;
  cells: Cell[];
  created_at: string;
  updated_at: string;
}

export class NotebookStore {
  private notebooks = new Map<number, Notebook>();
  private nextId = 1;

  constructor(private directory = resolve("notebooks")) {
    mkdirSync(directory, { recursive: true });
    for (const path of readdirSync(directory)) {
      const match = /^lesson-(\d+)\.ipynb$/.exec(path);
      if (!match) continue;
      const id = Number(match[1]);
      this.nextId = Math.max(id + 1, this.nextId);
      try {
        const doc = JSON.parse(readFileSync(join(directory, path), "utf8"));
        const { title, created_at, updated_at } = doc.metadata.codepresenter;
        const cells = doc.cells.map((cell: any, index: number) => ({
          id: cell.metadata?.codepresenter_id ?? String(index),
          type: cell.cell_type,
          content: Array.isArray(cell.source) ? cell.source.join("") : cell.source,
          execution_state: "idle",
          execution_count: cell.execution_count ?? null,
          outputs: cell.outputs ?? [],
        }));
        this.notebooks.set(id, { id, path, title, created_at, updated_at, cells });
      } catch {
        console.warn("Skipped unreadable notebook", path);
      }
    }
  }

  private save(book: Notebook) {
    const { title, created_at, updated_at } = book;
    const doc = {
      nbformat: 4, nbformat_minor: 4,
      metadata: {
        kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
        codepresenter: { title, created_at, updated_at },
      },
      cells: book.cells.map(cell => ({
        cell_type: cell.type,
        source: cell.content,
        metadata: { codepresenter_id: cell.id },
        ...(cell.type === "code" ? {
          execution_count: cell.execution_count ?? null,
          outputs: (cell.outputs ?? []).map(({ id, ...output }) => output),
        } : {}),
      })),
    };
    const path = join(this.directory, book.path);
    writeFileSync(path + ".tmp", JSON.stringify(doc, null, 2));
    renameSync(path + ".tmp", path);
    this.notebooks.set(book.id, book);
    return { ...book, content: book.cells };
  }

  async getAllNotebooks() {
    return Array.from(this.notebooks.values(), book => ({
      id: book.id, title: book.title, lastModified: book.updated_at, path: book.path,
    }));
  }

  async getRecentNotebooks(limit: number) {
    const items = await this.getAllNotebooks();
    return items.sort((a, b) => b.lastModified.localeCompare(a.lastModified)).slice(0, limit);
  }

  async getNotebook(id: number) {
    const book = this.notebooks.get(id);
    return book && { ...book, content: book.cells };
  }

  async createNotebook(input: Partial<Notebook> & { content?: Cell[] }) {
    const id = this.nextId++;
    const now = new Date().toISOString();
    return this.save({
      id, title: input.title || "Untitled Notebook", cells: input.cells ?? input.content ?? [],
      path: "lesson-" + id + ".ipynb", created_at: now, updated_at: now,
    });
  }

  async updateNotebook(id: number, input: Partial<Notebook> & { content?: Cell[] }) {
    const book = this.notebooks.get(id);
    if (!book) return undefined;
    return this.save({
      ...book, title: input.title || book.title, cells: input.cells ?? input.content ?? book.cells,
      updated_at: new Date().toISOString(),
    });
  }

  async deleteNotebook(id: number) {
    const book = this.notebooks.get(id);
    if (!book) return false;
    const file = join(this.directory, book.path);
    if (existsSync(file)) unlinkSync(file);
    return this.notebooks.delete(id);
  }
}

export const storage = new NotebookStore();
