import type { ReactNode } from "react";
import { uploadReviewTarget } from "../../lib/review-upload";
import { usePreview } from "../../store/preview";

/** "Upload complete" - with a Review button when it's a video FDM can play from where it landed. */
export function uploadDoneToast(accountId: string, dest: string, name: string, size: number): { message: ReactNode; ttl?: number } {
  const review = uploadReviewTarget(accountId, dest, name, size);
  if (!review) return { message: `Upload complete · ${name}` };
  return {
    message: (
      <span>
        Upload complete · {name}{" "}
        <button className="toast-action" onClick={() => usePreview.getState().open(accountId, review, [review], "review")}>
          Review
        </button>
      </span>
    ),
    // Long enough to reach the button.
    ttl: 9000,
  };
}
