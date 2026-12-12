import { Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "./database-page.css";

type TableSnapshot = {
  name: string;
  columns: string[];
  primaryKey: string[];
  ints: string[];
  optional: string[];
  rows: Record<string, unknown>[];
};

function cellText(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  return String(value);
}

function rowKey(row: Record<string, unknown>, primaryKey: string[]) {
  return primaryKey.map((column) => cellText(row[column])).join("\u0001");
}

function blankRow(table: TableSnapshot) {
  const row: Record<string, string> = {};
  for (const column of table.columns) row[column] = table.ints.includes(column) ? "0" : "";
  return row;
}

function encodeCell(table: TableSnapshot, column: string, raw: string) {
  if (table.ints.includes(column)) {
    const text = raw.trim();
    if (!text) {
      if (table.optional.includes(column)) return null;
      throw new Error(`${column} needs a number`);
    }
    const number = Number(text);
    if (!Number.isInteger(number)) throw new Error(`${column} needs a whole number`);
    return number;
  }
  if (raw === "" && table.optional.includes(column)) return null;
  return raw;
}

function encodeRow(table: TableSnapshot, draft: Record<string, string>) {
  const values: Record<string, unknown> = {};
  for (const column of table.columns) values[column] = encodeCell(table, column, draft[column] ?? "");
  return values;
}

export default function DatabasePage({ onClose }: { onClose: () => void }) {
  const [tables, setTables] = useState<TableSnapshot[]>([]);
  const [selected, setSelected] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ key: string; column: string } | null>(null);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const anchor = useRef<number | null>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const shift = useRef(false);
  const editingRef = useRef(editing);
  const draftRef = useRef(draft);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  editingRef.current = editing;
  draftRef.current = draft;

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || editingRef.current || draftRef.current) return;
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    void fetch("/api/database", { credentials: "include", cache: "no-store" })
      .then((response) => {
        if (response.status === 401) throw new Error("Sign in to open the database.");
        if (!response.ok) throw new Error("Could not open the database.");
        return response.json() as Promise<{ tables?: TableSnapshot[] }>;
      })
      .then((data) => {
        if (cancel) return;
        const next = data.tables ?? [];
        setTables(next);
        setSelected((current) => current || next[0]?.name || "");
      })
      .catch((reason: Error) => {
        if (!cancel) setError(reason.message);
      });
    return () => {
      cancel = true;
    };
  }, []);

  const table = tables.find((item) => item.name === selected) ?? tables[0];
  const rows = table?.rows ?? [];

  useEffect(() => {
    const box = allRef.current;
    if (!box) return;
    box.indeterminate = picked.length > 0 && picked.length < rows.length;
  }, [picked.length, rows.length]);

  function chooseTable(name: string) {
    setSelected(name);
    setPicked([]);
    setEditing(null);
    setDraft(null);
    setArmed(false);
    setError("");
    anchor.current = null;
  }

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/database", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { tables?: TableSnapshot[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save that change.");
      setTables(data.tables ?? []);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save that change.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function togglePick(key: string, index: number, shift: boolean) {
    setArmed(false);
    setPicked((current) => {
      if (shift && anchor.current !== null && table) {
        const start = Math.min(anchor.current, index);
        const end = Math.max(anchor.current, index);
        const range = rows.slice(start, end + 1).map((row) => rowKey(row, table.primaryKey));
        return [...new Set([...current, ...range])];
      }
      anchor.current = index;
      return current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    });
  }

  async function commitCell(row: Record<string, unknown>, column: string, raw: string) {
    if (!table) return;
    const previous = cellText(row[column]);
    if (raw === previous) {
      setEditing(null);
      return;
    }
    let values: Record<string, unknown>;
    try {
      values = {};
      for (const name of table.columns) {
        values[name] = name === column ? encodeCell(table, name, raw) : row[name] ?? null;
      }
    } catch (reason) {
      setEditing(null);
      setError(reason instanceof Error ? reason.message : "Could not save that change.");
      return;
    }
    const key: Record<string, unknown> = {};
    for (const name of table.primaryKey) key[name] = row[name];
    const saved = await send({ op: "update", table: table.name, key, values });
    if (saved) setEditing(null);
  }

  async function commitDraft() {
    if (!table || !draft) return;
    try {
      const values = encodeRow(table, draft);
      const saved = await send({ op: "insert", table: table.name, values });
      if (saved) setDraft(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add that row.");
    }
  }

  async function removePicked() {
    if (!table || picked.length === 0) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    const keys = rows
      .filter((row) => picked.includes(rowKey(row, table.primaryKey)))
      .map((row) => {
        const key: Record<string, unknown> = {};
        for (const column of table.primaryKey) key[column] = row[column];
        return key;
      });
    const saved = await send({ op: "delete", table: table.name, keys });
    if (saved) {
      setPicked([]);
      setArmed(false);
      setEditing(null);
      anchor.current = null;
    }
  }

  const wide = new Set(["style_json", "value", "src", "raw", "raw_path", "thumb_path", "path"]);

  return (
    <div className="db-back">
      <div className="db-dialog" role="dialog" aria-modal="true" aria-label="Database">
        <header className="db-bar">
          <h1>Database</h1>
          <p>{table ? `${table.name} · ${rows.length} ${rows.length === 1 ? "row" : "rows"}` : "Database"}</p>
          {picked.length > 0 ? <p>{picked.length} selected</p> : null}
          <div className="db-actions">
            <button type="button" onClick={() => table && setDraft(blankRow(table))} disabled={!table || !!draft || busy}>
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
              Add row
            </button>
            <button type="button" className={armed ? "is-armed" : undefined} onClick={() => void removePicked()} disabled={picked.length === 0 || busy}>
              <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
              {armed ? `Delete ${picked.length}?` : "Delete"}
            </button>
          </div>
          <button type="button" className="db-close" aria-label="Close" onClick={onClose}>
            <X size={18} strokeWidth={1.75} />
          </button>
          {error ? <p className="db-error">{error}</p> : null}
        </header>
        <div className="db-body">
          <aside>
            {tables.map((item) => (
              <button key={item.name} type="button" className={item.name === table?.name ? "is-on" : undefined} onClick={() => chooseTable(item.name)}>
                <span>{item.name}</span>
                <span>{item.rows.length}</span>
              </button>
            ))}
          </aside>
          <div className="db-grid">
            {table ? (
              <table>
                <thead>
                  <tr>
                    <th className="check">
                      <input
                        ref={allRef}
                        type="checkbox"
                        aria-label="Select all rows"
                        checked={rows.length > 0 && picked.length === rows.length}
                        onChange={() => {
                          setArmed(false);
                          setPicked(picked.length === rows.length ? [] : rows.map((row) => rowKey(row, table.primaryKey)));
                        }}
                      />
                    </th>
                    {table.columns.map((column) => (
                      <th key={column}>{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {draft ? (
                    <tr className="is-draft">
                      <td className="check">
                        <button type="button" onClick={() => void commitDraft()} disabled={busy}>
                          Save
                        </button>
                      </td>
                      {table.columns.map((column) => (
                        <td key={column}>
                          <input
                            aria-label={column}
                            value={draft[column] ?? ""}
                            onChange={(event) => setDraft({ ...draft, [column]: event.target.value })}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") void commitDraft();
                              if (event.key === "Escape") {
                                event.stopPropagation();
                                setDraft(null);
                              }
                            }}
                          />
                        </td>
                      ))}
                    </tr>
                  ) : null}
                  {rows.map((row, index) => {
                    const key = rowKey(row, table.primaryKey);
                    const on = picked.includes(key);
                    return (
                      <tr key={key} className={on ? "is-on" : undefined}>
                        <td className="check">
                          <input
                            type="checkbox"
                            aria-label={`Select row ${index + 1}`}
                            checked={on}
                            onMouseDown={(event) => {
                              shift.current = event.shiftKey;
                            }}
                            onChange={() => togglePick(key, index, shift.current)}
                          />
                        </td>
                        {table.columns.map((column) => {
                          const text = cellText(row[column]);
                          const open = editing?.key === key && editing.column === column;
                          return (
                            <td key={column}>
                              {open ? (
                                wide.has(column) || text.length > 80 ? (
                                  <textarea
                                    aria-label={column}
                                    autoFocus
                                    defaultValue={text}
                                    rows={Math.min(8, Math.max(2, text.split("\n").length))}
                                    onBlur={(event) => void commitCell(row, column, event.target.value)}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter" && !event.shiftKey) {
                                        event.preventDefault();
                                        event.currentTarget.blur();
                                      }
                                      if (event.key === "Escape") {
                                        event.stopPropagation();
                                        setEditing(null);
                                      }
                                    }}
                                  />
                                ) : (
                                  <input
                                    aria-label={column}
                                    autoFocus
                                    defaultValue={text}
                                    onBlur={(event) => void commitCell(row, column, event.target.value)}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") event.currentTarget.blur();
                                      if (event.key === "Escape") {
                                        event.stopPropagation();
                                        setEditing(null);
                                      }
                                    }}
                                  />
                                )
                              ) : (
                                <button
                                  type="button"
                                  className="cell"
                                  onClick={() => {
                                    setEditing({ key, column });
                                    setPicked([key]);
                                    setArmed(false);
                                    anchor.current = index;
                                  }}
                                >
                                  {text || <span className="empty">empty</span>}
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
            {table && rows.length === 0 && !draft ? <p className="db-empty">No rows.</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
