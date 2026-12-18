import { notionReviewCard, notionSendReview, type NotionProject } from "../../lib/tauri/projects";
import type { Stage } from "../../lib/projects/state";
import { statusFor } from "../../lib/projects/views";
import { useProjects } from "../../store/projects";
import { useToasts } from "../../store/toast";
import { useStatuses } from "../NotionStatus";
import { STEPS } from "./model";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Change a card's status in Notion: shown at once, put back if Notion says no. Rust refuses when the card changed meanwhile. */
async function setStatus(p: Pick<NotionProject, "id" | "name">, from: string, to: string): Promise<boolean> {
  const st = useProjects.getState();
  st.noteProgress(p.id, to);
  try {
    const r = await notionSendReview(p.id, null, from, to);
    if (r.progressError) throw new Error(r.progressError);
    st.noteProgress(p.id, to); // again, now it's in Notion: a sync that began meanwhile read the old status
    return true;
  } catch (e) {
    st.noteProgress(p.id, from);
    useToasts.getState().push(`${p.name} wasn't moved: ${message(e)}`, "error", 6000);
    void st.sync({ quiet: true }); // Notion may know better than the list on screen
    return false;
  }
}

/** A card dropped on another stage of the board: its Notion status changes, with a way back. */
export async function moveToStage(p: NotionProject, stage: Stage): Promise<void> {
  const toasts = useToasts.getState();
  let to = statusFor(stage, useStatuses.getState().list);
  if (!to) {
    try {
      useStatuses.getState().remember((await notionReviewCard(p.id)).statuses);
    } catch (e) {
      toasts.push(`${p.name} wasn't moved: ${message(e)}`, "error", 6000);
      return;
    }
    to = statusFor(stage, useStatuses.getState().list);
  }
  if (!to) {
    toasts.push(`Your Notion database has no status for "${STEPS.find((s) => s.id === stage)?.title}"`, "error", 6000);
    return;
  }
  await changeStatus(p, to);
}

/** Set a card's status from FDM, with a way back. */
export async function changeStatus(p: NotionProject, next: string): Promise<void> {
  const toasts = useToasts.getState();
  const from = p.progress;
  if (!(await setStatus(p, from, next))) return;
  const id = toasts.push(
    <span className="flex items-center gap-3">
      <span>{p.name} is now {next.trim()} in Notion</span>
      <button
        className="font-semibold text-[var(--acc)]"
        onClick={() => {
          useToasts.getState().dismiss(id);
          void setStatus(p, next, from).then((ok) => ok && useToasts.getState().push(`${p.name} is back to ${from.trim()}`, "success"));
        }}
      >
        Undo
      </button>
    </span>,
    "success",
    8000,
  );
}
