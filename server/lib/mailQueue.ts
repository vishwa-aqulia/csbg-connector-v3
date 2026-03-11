import logger from "./logger";
import { sendOfficeNotification, sendUrgentNotification } from "./mailer";
import type { BookingNotificationData, UrgentNotificationData } from "./mailer";

export type EmailTask =
  | { type: "booking"; data: BookingNotificationData; retries?: number }
  | { type: "urgent"; data: UrgentNotificationData; retries?: number };

const MAX_RETRIES = 3;
const POLL_INTERVAL_MS = 5000;

// In-memory queue
const queue: EmailTask[] = [];

let workerStarted = false;

/**
 * Add an email task to the queue for background processing.
 */
export function enqueueEmail(task: EmailTask): void {
  queue.push({ ...task, retries: 0 });
  logger.debug({ event: "email_queued", type: task.type }, "Email task queued");

  // Auto-start the worker on first use
  if (!workerStarted) {
    startWorker();
  }
}

/**
 * Background worker — processes the queue every POLL_INTERVAL_MS milliseconds.
 * Retries failed tasks up to MAX_RETRIES times then discards them.
 */
function startWorker(): void {
  workerStarted = true;
  logger.info({ event: "mail_queue_started" }, "Mail queue worker started");

  setInterval(async () => {
    if (queue.length === 0) return;

    const task = queue.shift()!;
    const attempt = (task.retries ?? 0) + 1;

    try {
      if (task.type === "booking") {
        await sendOfficeNotification(task.data as BookingNotificationData);
      } else if (task.type === "urgent") {
        await sendUrgentNotification(task.data as UrgentNotificationData);
      }
      logger.info({ event: "email_processed", type: task.type, attempt }, "Email task completed");
    } catch (err: any) {
      logger.warn({ event: "email_retry", type: task.type, attempt, err: err.message }, "Email task failed, will retry");

      if (attempt < MAX_RETRIES) {
        // Re-queue with incremented retry count
        queue.push({ ...task, retries: attempt });
      } else {
        logger.error({ event: "email_dropped", type: task.type, attempt }, "Email task exceeded max retries and was dropped");
      }
    }
  }, POLL_INTERVAL_MS);
}
