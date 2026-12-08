// Per-project-code timesheet notes. Pure functions shared by the editor (client)
// and the save/submit routes (server), so both apply the same rules.
//
// Rules:
//  - A project code flagged requires_own_note needs its own note at submit, but
//    only if the period has hours on that code.
//  - employee_note is the note for all OTHER work (any line that is not a
//    flagged project code, leave and holidays included); required whenever such
//    hours exist, which in practice is always.
//  - 2000 characters per note.

import { DayEntry, NoteCode } from "@/types";

export const NOTE_MAX = 2000;

export const codeNoteTitle = (shortCode: string) => `What did you work on for ${shortCode} this period?`;
export const OTHER_NOTE_TITLE = "What else did you work on this period?";

/** Hours per flagged code, and hours on everything else. */
export function noteHours(entries: DayEntry[], flaggedIds: Set<string>) {
  const byCode = new Map<string, number>();
  let other = 0;
  for (const e of entries) {
    for (const it of e.items) {
      const h = Number(it.hours) || 0;
      if (h <= 0) continue;
      if (it.project_code_id && flaggedIds.has(it.project_code_id)) {
        byCode.set(it.project_code_id, (byCode.get(it.project_code_id) ?? 0) + h);
      } else {
        other += h;
      }
    }
  }
  return { byCode, other };
}

/** Submit-time check: one message per missing required note. */
export function missingNotes(
  entries: DayEntry[],
  noteCodes: NoteCode[],
  employeeNote: string | null,
  codeNotes: Record<string, string>
): string[] {
  const { byCode, other } = noteHours(entries, new Set(noteCodes.map((c) => c.id)));
  const errors: string[] = [];
  for (const c of noteCodes) {
    if ((byCode.get(c.id) ?? 0) > 0 && !codeNotes[c.id]?.trim()) {
      errors.push(`Add a note for ${c.short_code}: "${codeNoteTitle(c.short_code)}"`);
    }
  }
  if (other > 0 && !employeeNote?.trim()) {
    errors.push(`Add a note for your other work: "${OTHER_NOTE_TITLE}"`);
  }
  return errors;
}

/**
 * Normalise code_notes from a save request: keep only flagged codes and string
 * values, trimmed, dropping empties. Returns an error message if any note is
 * over the limit.
 */
export function cleanCodeNotes(
  input: unknown,
  flaggedIds: Set<string>
): { notes: Record<string, string>; error?: string } {
  const notes: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return { notes };
  for (const [id, v] of Object.entries(input as Record<string, unknown>)) {
    if (!flaggedIds.has(id) || typeof v !== "string") continue;
    if (v.length > NOTE_MAX) return { notes, error: `Each note must be ${NOTE_MAX} characters or fewer.` };
    const t = v.trim();
    if (t) notes[id] = t;
  }
  return { notes };
}
